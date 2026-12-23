package httpapi_test

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/domyshev-labs/health-hub/api/internal/assistant"
	"github.com/domyshev-labs/health-hub/api/internal/auth"
	"github.com/domyshev-labs/health-hub/api/internal/health"
	"github.com/domyshev-labs/health-hub/api/internal/httpapi"
	"github.com/domyshev-labs/health-hub/api/internal/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestJournalWithPostgreSQL(t *testing.T) {
	databaseURL := os.Getenv("HEALTH_HUB_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("HEALTH_HUB_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	_, file, _, _ := runtime.Caller(0)
	if err := postgres.ApplyMigrations(ctx, admin, filepath.Join(filepath.Dir(file), "../../../migrations")); err != nil {
		t.Fatal(err)
	}
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	config.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
		_, err := conn.Exec(ctx, "SET ROLE health_hub_api")
		return err
	}
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store := postgres.New(pool)
	ownerID, ownerCookie := journalSession(t, store, "owner")
	_, otherCookie := journalSession(t, store, "other")
	var foreignMealID string
	model := journalAssistantModel(func(ctx context.Context, prompt string, run func(context.Context, string, json.RawMessage) assistant.ToolResult) (string, error) {
		if !strings.Contains(prompt, "Active page: /meals") || !strings.Contains(prompt, "Europe/Madrid") {
			return "", fmt.Errorf("missing Balance page or time zone context")
		}
		foreignArguments := fmt.Sprintf(`{"resource":"meal","id":%q}`, foreignMealID)
		if result := run(ctx, "read_balance", json.RawMessage(foreignArguments)); !strings.Contains(result.Text, "Record not found") {
			return "", fmt.Errorf("foreign meal was accessible")
		}
		if result := run(ctx, "write_weigh_in", json.RawMessage(`{}`)); !strings.Contains(result.Text, "Unknown Balance tool") {
			return "", fmt.Errorf("tool outside the meal journal was executable")
		}
		input := json.RawMessage(`{"meal":{"eatenAt":"2026-12-15T12:00:00+01:00","name":"Assistant lunch","items":[{"quantity":{"amount":1,"unit":"piece"},"food":{"name":"Apple"}}]}}`)
		result := run(ctx, "save_meal", input)
		var saved struct {
			Saved bool
			ID    string
		}
		if err := json.Unmarshal([]byte(result.Text), &saved); err != nil || !saved.Saved || saved.ID == "" {
			return "", fmt.Errorf("assistant meal was not saved: %s", result.Text)
		}
		if repeated := run(ctx, "save_meal", input); repeated.Text != result.Text {
			return "", fmt.Errorf("repeated tool call created a second meal")
		}
		read := run(ctx, "read_balance", json.RawMessage(fmt.Sprintf(`{"resource":"meal","id":%q}`, saved.ID)))
		if !strings.Contains(read.Text, "Assistant lunch") {
			return "", fmt.Errorf("assistant meal was not readable")
		}
		return "Lunch was saved.", nil
	})
	handler := httpapi.NewServer(httpapi.ServerConfig{
		Auth:   auth.NewService(auth.ServiceConfig{Repository: store}),
		Health: store, CookieName: "session", AllowedOrigins: map[string]struct{}{"https://health.example": {}},
		APITokens: store, AssistantStore: store, AssistantModel: model,
	}).Handler()

	request := func(method, path, body string, cookie *http.Cookie, bearer string, status int, output any) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.Header.Set("Origin", "https://health.example")
			req.AddCookie(cookie)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.Code, status, res.Body)
		}
		if output != nil {
			if err := json.Unmarshal(res.Body.Bytes(), output); err != nil {
				t.Fatalf("decode %s: %v", res.Body, err)
			}
		}
	}

	type issuedToken struct {
		auth.APIToken
		Token string `json:"token"`
	}
	var mealWriter, reader, scale issuedToken
	request("POST", "/v1/api-tokens", `{"name":"Meal logger","scopes":["journal:write"],"expiresInDays":30}`, otherCookie, "", 201, &mealWriter)
	request("POST", "/v1/api-tokens", `{"name":"Read only","scopes":["read"],"expiresInDays":7}`, otherCookie, "", 201, &reader)
	request("POST", "/v1/api-tokens", `{"name":"Scale","scopes":["weigh_ins:ingest"],"expiresInDays":365}`, ownerCookie, "", 201, &scale)
	if !strings.HasPrefix(mealWriter.Token, "bt_") {
		t.Fatal("creation did not return an API token")
	}
	var listed struct{ Items []issuedToken }
	request("GET", "/v1/api-tokens", "", otherCookie, "", 200, &listed)
	if len(listed.Items) != 2 || listed.Items[0].Token != "" || listed.Items[1].Token != "" {
		t.Fatal("token listing omitted records or exposed credentials")
	}
	request("GET", "/v1/api-tokens", "", nil, mealWriter.Token, 401, nil)
	request("POST", "/v1/api-tokens", `{"name":"Nested","scopes":["read"],"expiresInDays":1}`, nil, mealWriter.Token, 401, nil)
	request("DELETE", "/v1/api-tokens/"+mealWriter.ID, "", ownerCookie, "", 404, nil)
	var storedHash []byte
	if err := admin.QueryRow(ctx, "SELECT token_hash FROM api_tokens WHERE id = $1", mealWriter.ID).Scan(&storedHash); err != nil ||
		string(storedHash) != string(auth.APITokenHash(mealWriter.Token)) {
		t.Fatal("API token expected to be stored as its digest")
	}

	var carrot, salt, soup health.CatalogItem
	request("POST", "/v1/food-catalog", `{"name":"Carrot","shared":true,"energy":{"amount":100,"unit":"g","kcal":40}}`, ownerCookie, "", 201, &carrot)
	request("POST", "/v1/food-catalog", `{"name":"Salt","energy":{"amount":1,"unit":"g","kcal":0}}`, ownerCookie, "", 201, &salt)
	request("GET", "/v1/food-catalog/"+salt.ID, "", otherCookie, "", 404, nil)
	request("PUT", "/v1/food-catalog/"+carrot.ID, `{"name":"Unauthorized edit"}`, otherCookie, "", 404, nil)

	recipe := fmt.Sprintf(`{"name":"Soup","shared":true,"recipe":{"yield":{"amount":1000,"unit":"g"},"ingredients":[
		{"catalogItemId":%q,"quantity":{"amount":200,"unit":"g"}},
		{"food":{"name":"Homemade stock","energy":{"amount":50,"unit":"g","kcal":100}},"quantity":{"amount":50,"unit":"g"}},
		{"catalogItemId":%q,"quantity":{"amount":1,"unit":"g"}}
	]}}`, carrot.ID, salt.ID)
	request("POST", "/v1/food-catalog", recipe, ownerCookie, "", 201, &soup)

	var visible struct{ Items []health.CatalogItem }
	request("GET", "/v1/food-catalog", "", otherCookie, "", 200, &visible)
	var journalFoodCount int
	for _, food := range visible.Items {
		if food.ID == carrot.ID || food.ID == soup.ID {
			journalFoodCount++
		}
		if food.ID == salt.ID || food.Name == "Homemade stock" {
			t.Fatalf("unexpected catalog ingredient: %+v", food)
		}
	}
	if journalFoodCount != 2 {
		t.Fatal("shared products are missing")
	}
	var sharedSoup health.CatalogItem
	request("GET", "/v1/food-catalog/"+soup.ID, "", otherCookie, "", 200, &sharedSoup)
	if sharedSoup.Owned || sharedSoup.Recipe.Ingredients[1].Food.Name != "Homemade stock" ||
		sharedSoup.Recipe.Ingredients[1].CatalogItemID != "" || sharedSoup.Recipe.Ingredients[2].CatalogItemID != "" {
		t.Fatalf("incorrect recipe sharing: %+v", sharedSoup.Recipe)
	}

	mealBody := fmt.Sprintf(`{"eatenAt":"2026-12-14T13:00:00+01:00","name":"Lunch","items":[
		{"catalogItemId":%q,"quantity":{"amount":100,"unit":"g"}},
		{"catalogItemId":%q,"quantity":{"amount":250,"unit":"g"}},
		{"food":{"name":"Coffee"},"quantity":{"amount":1,"unit":"serving"}},
		{"food":{"name":"Fresh side","recipe":{"yield":{"amount":1,"unit":"serving"},"ingredients":[
			{"food":{"name":"Parsley","energy":{"amount":10,"unit":"g","kcal":5}},"quantity":{"amount":10,"unit":"g"}}
		]}},"quantity":{"amount":1,"unit":"serving"}}
	]}`, carrot.ID, soup.ID)
	var meal health.Meal
	request("POST", "/v1/meals", mealBody, nil, reader.Token, 403, nil)
	request("POST", "/v1/meals", mealBody, nil, scale.Token, 403, nil)
	request("POST", "/v1/meals", mealBody, nil, mealWriter.Token, 201, &meal)
	request("POST", "/v1/meals", mealBody, otherCookie, "invalid", 401, nil)
	request("GET", "/v1/meals/"+meal.ID, "", nil, mealWriter.Token, 403, nil)
	request("GET", "/v1/meals/"+meal.ID, "", nil, reader.Token, 200, nil)
	photoInput := `{"data":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP438AAAAQBAYDFKhhdAAAAAElFTkSuQmCC"}`
	carrotPhoto := "/v1/food-catalog/" + carrot.ID + "/photo"
	saltPhoto := "/v1/food-catalog/" + salt.ID + "/photo"
	ingredientPhoto := "/v1/food-catalog/" + soup.ID + "/ingredients/0/photo"
	mealPath := "/v1/meals/" + meal.ID
	dishPhoto, portionPhoto := mealPath+"/photo", mealPath+"/items/0/photo"
	request("PUT", carrotPhoto, `{"data":"eA=="}`, ownerCookie, "", 400, nil)
	additional := strings.TrimPrefix(photoInput, `{"data":`)
	gallery := strings.TrimSuffix(photoInput, "}") + `,"additional":[` + strings.TrimSuffix(additional, "}") + `]}`
	request("PUT", carrotPhoto, gallery, ownerCookie, "", 204, nil)
	request("PUT", carrotPhoto, photoInput, otherCookie, "", 404, nil)
	request("PUT", saltPhoto, photoInput, ownerCookie, "", 204, nil)
	request("PUT", ingredientPhoto, photoInput, ownerCookie, "", 204, nil)
	request("PUT", dishPhoto, gallery, nil, mealWriter.Token, 204, nil)
	request("PUT", portionPhoto, photoInput, otherCookie, "", 204, nil)
	request("GET", saltPhoto, "", otherCookie, "", 404, nil)
	request("GET", dishPhoto, "", ownerCookie, "", 404, nil)
	var dishGallery health.FoodPhoto
	request("GET", dishPhoto, "", otherCookie, "", 200, &dishGallery)
	if len(dishGallery.Data) == 0 || len(dishGallery.Additional) != 1 {
		t.Fatal("meal gallery did not preserve both photos")
	}
	request("GET", carrotPhoto, "", nil, "", 401, nil)
	request("DELETE", ingredientPhoto, "", otherCookie, "", 404, nil)
	request("GET", ingredientPhoto, "", nil, reader.Token, 200, nil)
	var sharedPhoto health.FoodPhoto
	request("GET", carrotPhoto, "", nil, reader.Token, 200, &sharedPhoto)
	if len(sharedPhoto.Additional) != 1 || len(sharedPhoto.Data) < 3 || sharedPhoto.Data[0] != 0xff || sharedPhoto.Data[1] != 0xd8 {
		t.Fatal("shared photo was not returned as a JPEG")
	}
	var filtered struct{ Items []health.CatalogItem }
	request("GET", "/v1/food-catalog?scope=shared&q=Carrot", "", otherCookie, "", 200, &filtered)
	if len(filtered.Items) != 1 || filtered.Items[0].ID != carrot.ID || !filtered.Items[0].HasPhoto {
		t.Fatalf("shared catalogue filter or photo indicator incorrect: %+v", filtered.Items)
	}
	request("GET", "/v1/food-catalog?scope=mine&q=Carrot", "", otherCookie, "", 200, &filtered)
	if len(filtered.Items) != 0 {
		t.Fatalf("owner-only catalogue exposed another user's food: %+v", filtered.Items)
	}
	request("GET", "/v1/food-catalog?scope=shared&q=Salt", "", ownerCookie, "", 200, &filtered)
	if len(filtered.Items) != 0 {
		t.Fatalf("shared catalogue included a private food: %+v", filtered.Items)
	}
	detailsPath := "/v1/food-catalog/" + carrot.ID + "/details"
	details := `{"ingredients":"Carrot","additives":["E300"],"nutrientsPer100g":[{"name":"Vitamin C","amount":2,"unit":"mg","lessThan":true}]}`
	request("PUT", detailsPath, details, otherCookie, "", 404, nil)
	request("PUT", detailsPath, details, ownerCookie, "", 204, nil)
	request("PUT", "/v1/food-catalog/"+carrot.ID, `{"name":"Carrot","shared":true,"energy":{"amount":100,"unit":"g","kcal":40}}`, ownerCookie, "", 200, nil)
	var enriched health.CatalogItem
	request("GET", "/v1/food-catalog/"+carrot.ID, "", otherCookie, "", 200, &enriched)
	if enriched.Details == nil || enriched.Details.Ingredients != "Carrot" || !enriched.Details.NutrientsPer100g[0].LessThan || !enriched.HasPhoto {
		t.Fatalf("older catalogue update lost details or photo: %+v", enriched)
	}
	request("GET", "/v1/food-catalog?scope=invalid", "", ownerCookie, "", 400, nil)
	var mealWithPhotos health.Meal
	request("PUT", mealPath, mealBody, otherCookie, "", 200, &mealWithPhotos)
	if !mealWithPhotos.HasPhoto || !mealWithPhotos.Items[0].HasPhoto {
		t.Fatalf("meal replacement lost its photos: %+v", mealWithPhotos)
	}
	request("GET", portionPhoto, "", otherCookie, "", 200, nil)
	request("DELETE", portionPhoto, "", otherCookie, "", 204, nil)
	request("GET", portionPhoto, "", otherCookie, "", 404, nil)

	pauseBody := `{"startedAt":"2026-10-25T02:30:00+02:00","endedAt":"2026-10-25T02:30:00+01:00","timeZone":"Europe/Madrid"}`
	var pause health.FoodPause
	request("POST", "/v1/food-pauses", pauseBody, nil, "", 401, nil)
	request("POST", "/v1/food-pauses", pauseBody, nil, reader.Token, 403, nil)
	request("POST", "/v1/food-pauses", pauseBody, nil, scale.Token, 403, nil)
	request("POST", "/v1/food-pauses", strings.Replace(pauseBody, "+01:00", "+02:00", 1), otherCookie, "", 400, nil)
	request("POST", "/v1/food-pauses", strings.Replace(pauseBody, "Europe/Madrid", "Local", 1), otherCookie, "", 400, nil)
	request("POST", "/v1/food-pauses", strings.Replace(pauseBody, "+02:00", "", 1), otherCookie, "", 400, nil)
	request("POST", "/v1/food-pauses", pauseBody, nil, mealWriter.Token, 201, &pause)
	if pause.TimeZone != "Europe/Madrid" || pause.StartedAt.Format(time.RFC3339) != "2026-10-25T00:30:00Z" || pause.EndedAt.Sub(pause.StartedAt) != time.Hour {
		t.Fatalf("food pause time or zone is incorrect: %+v", pause)
	}
	pausePath := "/v1/food-pauses/" + pause.ID
	request("GET", pausePath, "", nil, reader.Token, 200, nil)
	request("GET", pausePath, "", ownerCookie, "", 404, nil)
	request("PUT", pausePath, pauseBody, ownerCookie, "", 404, nil)
	request("DELETE", pausePath, "", ownerCookie, "", 404, nil)
	var pauses struct{ Items []health.FoodPause }
	request("GET", "/v1/food-pauses", "", ownerCookie, "", 200, &pauses)
	if len(pauses.Items) != 0 {
		t.Fatalf("other account can see food pause: %+v", pauses.Items)
	}
	request("GET", "/v1/food-pauses?from=2026-10-25T00:30:00Z&before=2026-10-25T01:00:00Z", "", otherCookie, "", 200, &pauses)
	if len(pauses.Items) != 1 || pauses.Items[0].ID != pause.ID || !pauses.Items[0].EndedAt.Equal(*pause.EndedAt) {
		t.Fatalf("could not list the saved food pause by start time: %+v", pauses.Items)
	}
	var updatedPause health.FoodPause
	request("PUT", pausePath, strings.Replace(pauseBody, "02:30:00+01:00", "03:30:00+01:00", 1), otherCookie, "", 200, &updatedPause)
	if updatedPause.EndedAt.Sub(updatedPause.StartedAt) != 2*time.Hour {
		t.Fatalf("food pause was not updated: %+v", updatedPause)
	}
	request("DELETE", pausePath, "", nil, mealWriter.Token, 204, nil)
	request("GET", pausePath, "", otherCookie, "", 404, nil)

	openBody := `{"startedAt":"2026-12-15T18:51:00+01:00","timeZone":"Europe/Madrid"}`
	var active health.FoodPause
	request("POST", "/v1/food-pauses", openBody, otherCookie, "", 201, &active)
	if active.EndedAt != nil {
		t.Fatal("an open pause gained an end timestamp")
	}
	request("POST", "/v1/food-pauses", openBody, nil, mealWriter.Token, 409, nil)
	request("PUT", "/v1/food-pauses/"+active.ID, openBody, otherCookie, "", 400, nil)
	request("PUT", "/v1/food-pauses/"+active.ID, strings.TrimSuffix(openBody, "}")+`,"endedAt":"2026-12-16T08:30:00+01:00"}`, otherCookie, "", 200, nil)
	request("POST", "/v1/food-pauses", openBody, otherCookie, "", 201, nil)

	if _, err := admin.Exec(ctx, "UPDATE api_tokens SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = $1", reader.ID); err != nil {
		t.Fatal(err)
	}
	request("GET", "/v1/meals/"+meal.ID, "", nil, reader.Token, 401, nil)
	request("DELETE", "/v1/api-tokens/"+mealWriter.ID, "", otherCookie, "", 204, nil)
	request("POST", "/v1/meals", mealBody, nil, mealWriter.Token, 401, nil)
	badMeal := strings.Replace(mealBody, `"amount":250,"unit":"g"`, `"amount":250,"unit":"ml"`, 1)
	request("PUT", "/v1/meals/"+meal.ID, badMeal, otherCookie, "", 400, nil)
	if meal.Calories.KnownKcal != 90 || meal.Calories.Complete || meal.Items[1].Calories.KnownKcal != 45 || meal.EatenAt.Hour() != 12 {
		t.Fatalf("meal totals or time are incorrect: %+v", meal)
	}
	request("GET", "/v1/meals/"+meal.ID, "", ownerCookie, "", 404, nil)
	foreignMealID = meal.ID
	t.Run("assistant owns its history and only writes meals", func(t *testing.T) {
		requestID := "22bc32c1-6802-418f-8445-ec329931e379"
		turnPath := "/v1/assistant/turns/" + requestID
		body := fmt.Sprintf(`{"requestId":%q,"message":"Log an apple for lunch","page":"/meals","timeZone":"Europe/Madrid"}`, requestID)
		request("POST", "/v1/assistant/turns", body, nil, mealWriter.Token, 401, nil)
		request("POST", "/v1/assistant/turns", body, ownerCookie, "", 202, nil)
		request("POST", "/v1/assistant/turns", body, ownerCookie, "", 202, nil)
		var turn assistant.Turn
		deadline := time.Now().Add(5 * time.Second)
		for {
			request("GET", turnPath, "", ownerCookie, "", 200, &turn)
			if turn.State != "pending" || time.Now().After(deadline) {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		if turn.State != "complete" || !turn.ChangedMeals || turn.Reply == nil || *turn.Reply != "Lunch was saved." {
			t.Fatalf("unexpected result: %+v", turn)
		}
		request("GET", turnPath, "", otherCookie, "", 404, nil)
		var transcript struct{ Turns []assistant.Turn }
		request("GET", "/v1/assistant/history", "", otherCookie, "", 200, &transcript)
		if len(transcript.Turns) != 0 {
			t.Fatalf("assistant history crossed accounts: %+v", transcript)
		}
		request("GET", "/v1/assistant/history", "", ownerCookie, "", 200, &transcript)
		if len(transcript.Turns) != 1 || transcript.Turns[0].RequestID != requestID {
			t.Fatalf("assistant history lost or duplicated the turn: %+v", transcript)
		}
		var meals struct{ Items []health.Meal }
		request("GET", "/v1/meals", "", ownerCookie, "", 200, &meals)
		if len(meals.Items) != 1 || meals.Items[0].Name != "Assistant lunch" || meals.Items[0].Calories.Complete {
			t.Fatalf("assistant meal was not saved exactly once with unknown calories: %+v", meals)
		}
	})
	request("DELETE", "/v1/meals/"+meal.ID, "", ownerCookie, "", 404, nil)
	request("PUT", "/v1/food-catalog/"+carrot.ID, `{"name":"New carrot","shared":true,"energy":{"amount":100,"unit":"g","kcal":65}}`, ownerCookie, "", 200, nil)
	request("DELETE", "/v1/food-catalog/"+soup.ID, "", ownerCookie, "", 204, nil)
	var history struct{ Items []health.Meal }
	request("GET", "/v1/meals?from=2026-12-14T00:00:00Z&before=2026-12-15T00:00:00Z", "", otherCookie, "", 200, &history)
	if len(history.Items) != 1 || history.Items[0].Calories != meal.Calories ||
		history.Items[0].Items[0].Food.Name != "Carrot" || history.Items[0].Items[1].Food.Recipe == nil {
		t.Fatalf("catalog changes affected meal history: %+v", history)
	}

	ingest := "/v1/integrations/home-assistant/weigh-ins"
	measurement := `{"measuredAt":"2026-12-14T06:00:00Z","weightKg":71.2,"sourceEventId":"scale:example","composition":{"impedanceOhm":540,"bodyFatPercent":19}}`
	var first, duplicate health.WeighIn
	request("POST", ingest, measurement, nil, "wrong", 401, nil)
	request("POST", ingest, measurement, nil, scale.Token, 201, &first)
	request("POST", ingest, strings.Replace(measurement, "71.2", "71.3", 1), nil, scale.Token, 200, &duplicate)
	if first.ID == "" || duplicate.ID != first.ID || duplicate.WeightKg != first.WeightKg ||
		first.Source != "home_assistant" || first.Composition.ImpedanceOhm == nil || *first.Composition.ImpedanceOhm != 540 || first.Comment != "" {
		t.Fatalf("incorrect weigh-in deduplication: first=%+v repeated=%+v", first, duplicate)
	}
	firstPath := "/v1/weigh-ins/" + first.ID
	commentPath := firstPath + "/comment"
	request("GET", firstPath, "", otherCookie, "", 404, nil)
	request("PUT", commentPath, `{"comment":"Other account"}`, otherCookie, "", 404, nil)
	request("PUT", commentPath, `{"comment":"Ingest token"}`, nil, scale.Token, 403, nil)
	request("PUT", commentPath, `{}`, ownerCookie, "", 400, nil)
	request("PUT", commentPath, `{"comment":"before\u0000after"}`, ownerCookie, "", 400, nil)
	request("PUT", commentPath, `{"comment":"`+strings.Repeat("a", 4001)+`"}`, ownerCookie, "", 400, nil)

	var weighInAgent issuedToken
	request("POST", "/v1/api-tokens", `{"name":"Weigh-in agent","scopes":["read","journal:write"],"expiresInDays":30}`, ownerCookie, "", 201, &weighInAgent)
	var updated, manual health.WeighIn
	request("PUT", commentPath, `{"comment":"After breakfast 🥣\nWith shoes"}`, nil, weighInAgent.Token, 200, &updated)
	if updated.Comment != "After breakfast 🥣\nWith shoes" || updated.WeightKg != first.WeightKg ||
		!updated.MeasuredAt.Equal(first.MeasuredAt) || updated.SourceEventID != first.SourceEventID ||
		updated.Composition.ImpedanceOhm == nil || *updated.Composition.ImpedanceOhm != 540 {
		t.Fatalf("comment update changed measurement or lost text: %+v", updated)
	}
	request("POST", ingest, strings.TrimSuffix(measurement, "}")+`,"comment":"Scale retry"}`, nil, scale.Token, 200, &duplicate)
	if duplicate.Comment != updated.Comment {
		t.Fatalf("ingest retry overwrote the edited comment: %+v", duplicate)
	}
	request("POST", "/v1/weigh-ins", `{"measuredAt":"2026-12-14T06:05:00Z","weightKg":72,"comment":"Manual note"}`, nil, weighInAgent.Token, 201, &manual)
	var weighIns struct{ Items []health.WeighIn }
	request("GET", "/v1/weigh-ins", "", nil, weighInAgent.Token, 200, &weighIns)
	if len(weighIns.Items) != 2 || weighIns.Items[0].Comment != "Manual note" || weighIns.Items[1].Comment != updated.Comment {
		t.Fatalf("weigh-in history is missing comments: %+v", weighIns.Items)
	}
	measurementUpdate := `{"measuredAt":"2026-12-14T06:35:00Z","weightKg":72.5}`
	request("PUT", firstPath+"/measurement", measurementUpdate, ownerCookie, "", 404, nil)
	request("PUT", "/v1/weigh-ins/"+manual.ID+"/measurement", measurementUpdate, otherCookie, "", 404, nil)
	request("PUT", "/v1/weigh-ins/"+manual.ID+"/measurement", measurementUpdate, nil, weighInAgent.Token, 200, &manual)
	if manual.WeightKg != 72.5 || manual.MeasuredAt.Minute() != 35 || manual.Comment != "Manual note" {
		t.Fatalf("manual weighing was not updated correctly: %+v", manual)
	}
	request("GET", "/v1/weigh-ins?source=home_assistant", "", nil, weighInAgent.Token, 200, &weighIns)
	if len(weighIns.Items) != 1 || weighIns.Items[0].ID != first.ID {
		t.Fatalf("wrong Home Assistant filtered results: %+v", weighIns.Items)
	}
	request("GET", "/v1/weigh-ins?source=manual", "", nil, weighInAgent.Token, 200, &weighIns)
	if len(weighIns.Items) != 1 || weighIns.Items[0].ID != manual.ID {
		t.Fatalf("wrong manual filtered results: %+v", weighIns.Items)
	}
	var weighInStatistics struct {
		Items []health.WeighInStatisticsBucket
	}
	request("GET", "/v1/weigh-ins/statistics?source=manual&interval=week&timeZone=Europe%2FMadrid", "", ownerCookie, "", 200, &weighInStatistics)
	if len(weighInStatistics.Items) != 1 || weighInStatistics.Items[0].Start != "2026-12-14" ||
		weighInStatistics.Items[0].WeightKg != manual.WeightKg {
		t.Fatalf("unexpected owner weight statistics: %+v", weighInStatistics.Items)
	}
	request("GET", "/v1/weigh-ins/statistics?interval=day", "", ownerCookie, "", 200, &weighInStatistics)
	if len(weighInStatistics.Items) != 1 || weighInStatistics.Items[0].WeightKg != (manual.WeightKg+first.WeightKg)/2 {
		t.Fatalf("weight statistics did not average both sources: %+v", weighInStatistics.Items)
	}
	request("GET", "/v1/weigh-ins/statistics", "", otherCookie, "", 200, &weighInStatistics)
	if len(weighInStatistics.Items) != 0 {
		t.Fatalf("weight statistics included another user's weigh-ins: %+v", weighInStatistics.Items)
	}
	request("GET", "/v1/weigh-ins/statistics?interval=year", "", ownerCookie, "", 400, nil)

	request("PUT", commentPath, `{"comment":""}`, ownerCookie, "", 200, nil)
	var cleared health.WeighIn
	request("GET", firstPath, "", ownerCookie, "", 200, &cleared)
	if cleared.ID != first.ID || cleared.Comment != "" {
		t.Fatalf("weigh-in comment was not cleared: %+v", cleared)
	}
	request("GET", "/v1/weigh-ins", "", nil, scale.Token, 403, nil)
	if _, err := admin.Exec(ctx, "UPDATE users SET status = 'disabled' WHERE id = $1", ownerID); err != nil {
		t.Fatal(err)
	}
	request("POST", ingest, measurement, nil, scale.Token, 401, nil)
}

type journalAssistantModel func(context.Context, string, func(context.Context, string, json.RawMessage) assistant.ToolResult) (string, error)

func (m journalAssistantModel) Reply(ctx context.Context, prompt string, _ []assistant.Turn, _ string, _ []assistant.Tool,
	run func(context.Context, string, json.RawMessage) assistant.ToolResult) (string, error) {
	return m(ctx, prompt, run)
}

func journalSession(t *testing.T, store *postgres.Store, name string) (string, *http.Cookie) {
	t.Helper()
	token, hash, err := auth.GenerateSessionToken(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	user, err := store.CreateSession(context.Background(), auth.SessionIssue{
		Email:     fmt.Sprintf("journal-%s-%d@example.com", name, now.UnixNano()),
		TokenHash: hash, CreatedIP: netip.MustParseAddr("203.0.113.50"),
		UserAgentHash: []byte("integration-test"), CreatedAt: now, ExpiresAt: now.Add(time.Hour),
	})
	if err != nil {
		t.Fatal(err)
	}
	return user.ID, &http.Cookie{Name: "session", Value: token}
}
