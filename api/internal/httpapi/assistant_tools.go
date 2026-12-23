package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/domyshev-labs/health-hub/api/internal/assistant"
	"github.com/domyshev-labs/health-hub/api/internal/health"
)

type assistantTools struct {
	definitions []assistant.Tool
	run         func(context.Context, string, json.RawMessage) assistant.ToolResult
}

type assistantRead struct {
	name, parameter, query string
	handler                http.HandlerFunc
}

func (s *Server) assistantReads() []assistantRead {
	return []assistantRead{
		{"activities", "", "type limit cursor", s.handleListActivities},
		{"activity", "activityId", "", s.handleGetActivity},
		{"activity_statistics", "", "type interval timeZone", s.handleActivityStatistics},
		{"swim_laps", "activityId", "", s.handleListSwimLaps},
		{"swim_lengths", "activityId", "", s.handleListSwimLengths},
		{"daily_health", "", "from to", s.handleListDailyHealth},
		{"daily_health_record", "date", "", s.handleGetDailyHealth},
		{"meals", "", "from before limit offset", s.handleMeals},
		{"meal", "id", "", s.handleMeals},
		{"food_catalog", "", "q scope limit offset", s.handleFoodCatalog},
		{"food_catalog_item", "id", "", s.handleFoodCatalog},
		{"food_pauses", "", "from before limit offset", s.handleFoodPauses},
		{"food_pause", "id", "", s.handleFoodPauses},
		{"weigh_ins", "", "from before source limit offset", s.handleWeighIns},
		{"weigh_in", "id", "", s.handleWeighIns},
		{"weigh_in_statistics", "", "source interval timeZone", s.handleWeighInStatistics},
		{"help_notes", "", "", s.handleHelpNotes},
		{"activity_field_settings", "", "", s.handleGetActivityFieldSettings},
		{"garmin_connection", "", "", s.handleGetGarminConnection},
		{"garmin_sync_run", "syncRunId", "", s.handleGetSyncRun},
		{"profile", "", "", s.handleMe},
	}
}

func (s *Server) assistantTools(requestID string) assistantTools {
	reads := s.assistantReads()
	names := make([]string, 0, len(reads))
	var queryHelp []string
	for _, resource := range reads {
		names = append(names, resource.name)
		if resource.query != "" {
			queryHelp = append(queryHelp, resource.name+" ("+resource.query+")")
		}
	}
	quantity := objectSchema(map[string]any{"amount": map[string]string{"type": "number"}, "unit": enumSchema("g", "ml", "piece", "serving")}, "amount", "unit")
	energy := objectSchema(map[string]any{
		"amount": map[string]string{"type": "number"}, "unit": enumSchema("g", "ml", "piece", "serving"), "kcal": map[string]string{"type": "number"},
	}, "amount", "unit", "kcal")
	food := objectSchema(map[string]any{"name": textSchema("Food name"), "energy": energy}, "name")
	item := objectSchema(map[string]any{
		"catalogItemId": textSchema("Existing catalog item UUID. Supply either this or food."), "food": food, "quantity": quantity,
	}, "quantity")
	definitions := []assistant.Tool{
		{
			Name: "read_balance",
			Description: "Read data available to the signed-in Balance user. Activity and journal detail resources use the record UUID as id. " +
				"Swim resources use an activity UUID. daily_health_record uses YYYY-MM-DD as id. " +
				"Lists accept the following query fields: " + strings.Join(queryHelp, "; ") + ". " +
				"Use the returned nextCursor for activities. On journal lists, increase offset by the page size. " +
				"For journal dates use RFC3339 timestamps (from inclusive, before exclusive). For daily_health use YYYY-MM-DD (from and to inclusive). " +
				"Statistics use interval day/week/month, with timeZone in IANA format. Activity type accepts comma-separated categories. " +
				"Food catalog scope accepts all/mine/shared. Weigh-in source accepts manual/home_assistant.",
			Parameters: objectSchema(map[string]any{
				"resource": enumSchema(names...), "id": textSchema("Record UUID or daily health date, when required"),
				"query": map[string]any{"type": "object", "additionalProperties": map[string]string{"type": "string"}},
			}, "resource"),
		},
		{
			Name:        "read_food_photo",
			Description: "Read one saved food image. Select the catalog item or meal UUID, position for an ingredient or meal item (starting at 0), and optional photo index (0 is the cover).",
			Parameters: objectSchema(map[string]any{
				"kind": enumSchema("catalog", "ingredient", "meal", "portion"), "id": textSchema("Catalog item or meal UUID"),
				"position": map[string]string{"type": "integer"}, "photoIndex": map[string]string{"type": "integer"},
			}, "kind", "id"),
		},
		{
			Name:        "save_meal",
			Description: "Save foods the user ate. Omit mealId to create a meal. To replace a meal, read it first and send its mealId, time, name and complete item list. Omit energy when unknown. Supply either catalogItemId or inline food for each item.",
			Parameters: objectSchema(map[string]any{
				"mealId": textSchema("Existing meal UUID, only when editing"),
				"meal": objectSchema(map[string]any{
					"eatenAt": textSchema("RFC3339 timestamp with offset"), "name": textSchema("Optional meal name"),
					"items": map[string]any{"type": "array", "items": item, "minItems": 1, "maxItems": health.MaxJournalItems},
				}, "eatenAt", "items"),
			}, "meal"),
		},
	}

	mealResults := make(map[string]assistant.ToolResult)
	imagesRead := 0
	return assistantTools{definitions: definitions, run: func(ctx context.Context, name string, raw json.RawMessage) assistant.ToolResult {
		switch name {
		case "read_balance":
			return callAssistantRead(ctx, reads, raw)
		case "read_food_photo":
			if imagesRead >= 6 {
				return toolError("At most six photos can be read in one turn")
			}
			result := s.assistantPhoto(ctx, raw)
			if len(result.Image) != 0 {
				imagesRead++
			}
			return result
		case "save_meal":
			return s.assistantSaveMeal(ctx, requestID, raw, mealResults)
		default:
			return toolError("Unknown Balance tool")
		}
	}}
}

func textSchema(description string) map[string]string {
	return map[string]string{"type": "string", "description": description}
}

func enumSchema(values ...string) map[string]any {
	return map[string]any{"type": "string", "enum": values}
}

func objectSchema(properties map[string]any, required ...string) map[string]any {
	return map[string]any{"type": "object", "properties": properties, "required": required, "additionalProperties": false}
}

func toolError(message string) assistant.ToolResult {
	body, _ := json.Marshal(map[string]string{"error": message})
	return assistant.ToolResult{Text: string(body)}
}

func decodeToolArgs(raw json.RawMessage, target any) bool {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || len(raw) > 40<<10 || raw[0] != '{' || !json.Valid(raw) {
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	return decoder.Decode(target) == nil
}

func callAssistantRead(ctx context.Context, reads []assistantRead, raw json.RawMessage) assistant.ToolResult {
	var input struct {
		Resource string            `json:"resource"`
		ID       string            `json:"id"`
		Query    map[string]string `json:"query"`
	}
	if !decodeToolArgs(raw, &input) {
		return toolError("Invalid Balance read arguments")
	}
	index := slices.IndexFunc(reads, func(read assistantRead) bool { return read.name == input.Resource })
	if index == -1 {
		return toolError("Unknown Balance resource")
	}
	resource := reads[index]
	if (resource.parameter != "") != (input.ID != "") {
		return toolError("The resource requires its documented ID or date")
	}
	allowed := strings.Fields(resource.query)
	query := make(url.Values, len(input.Query))
	for key, value := range input.Query {
		if !slices.Contains(allowed, key) || len(value) > 512 {
			return toolError("Unsupported query parameter for " + resource.name)
		}
		query.Set(key, value)
	}
	if slices.Contains(allowed, "limit") && query.Get("limit") == "" {
		query.Set("limit", "12")
	}
	request := (&http.Request{Method: http.MethodGet, URL: &url.URL{RawQuery: query.Encode()}}).WithContext(ctx)
	if resource.parameter != "" {
		request.SetPathValue(resource.parameter, input.ID)
	}
	result := &assistantResponse{header: make(http.Header)}
	resource.handler(result, request)
	if result.overflow {
		return toolError("The result is too large. Use a smaller page or date range where supported.")
	}
	return assistant.ToolResult{Text: result.body.String()}
}

type assistantResponse struct {
	header   http.Header
	body     bytes.Buffer
	overflow bool
}

func (r *assistantResponse) Header() http.Header { return r.header }
func (r *assistantResponse) WriteHeader(int)     {}

func (r *assistantResponse) Write(value []byte) (int, error) {
	if len(value)+r.body.Len() > 96<<10 {
		r.overflow = true
		return 0, errors.New("assistant tool response exceeded size limit")
	}
	return r.body.Write(value)
}

func (s *Server) assistantPhoto(ctx context.Context, raw json.RawMessage) assistant.ToolResult {
	var input struct {
		Kind       string `json:"kind"`
		ID         string `json:"id"`
		Position   *int   `json:"position"`
		PhotoIndex int    `json:"photoIndex"`
	}
	if !decodeToolArgs(raw, &input) || !validUUID(input.ID) || input.PhotoIndex < 0 {
		return toolError("Invalid photo arguments")
	}
	target := health.FoodPhotoTarget{Kind: input.Kind, ID: input.ID}
	switch input.Kind {
	case "catalog", "meal":
		if input.Position != nil {
			return toolError("Position is available for ingredients and meal items")
		}
	case "ingredient", "portion":
		if input.Position == nil || *input.Position < 0 || *input.Position >= health.MaxJournalItems {
			return toolError("The ingredient or meal item needs a valid position")
		}
		target.Position = *input.Position
	default:
		return toolError("Unknown food photo type")
	}
	repo, ok := s.health.(health.JournalRepository)
	if !ok {
		return toolError("Food photos are unavailable")
	}
	photo, err := repo.GetFoodPhoto(ctx, userFromContext(ctx).ID, target)
	if err != nil {
		return assistant.ToolResult{Text: assistantToolError(err)}
	}
	images := append([][]byte{photo.Data}, photo.Additional...)
	if input.PhotoIndex >= len(images) || len(images[input.PhotoIndex]) == 0 {
		return toolError("Photo not found")
	}
	return assistant.ToolResult{
		Text:  fmt.Sprintf(`{"photoIndex":%d,"photoCount":%d,"status":"The selected photo follows the tool results"}`, input.PhotoIndex, len(images)),
		Image: images[input.PhotoIndex],
	}
}

func (s *Server) assistantSaveMeal(ctx context.Context, requestID string, raw json.RawMessage, saved map[string]assistant.ToolResult) assistant.ToolResult {
	var input struct {
		MealID string           `json:"mealId"`
		Meal   health.MealInput `json:"meal"`
	}
	if !decodeToolArgs(raw, &input) || (input.MealID != "" && !validUUID(input.MealID)) {
		return toolError("Invalid meal arguments")
	}
	if err := input.Meal.Validate(); err != nil {
		return toolError(err.Error())
	}
	input.Meal.EatenAt = input.Meal.EatenAt.UTC()
	key, err := json.Marshal(input)
	if err != nil {
		return toolError("Invalid meal arguments")
	}
	if previous, ok := saved[string(key)]; ok {
		return previous
	}
	meal, err := s.assistantStore.SaveAssistantMeal(ctx, userFromContext(ctx).ID, requestID, input.MealID, input.Meal)
	if err != nil {
		return assistant.ToolResult{Text: assistantToolError(err)}
	}
	body, err := json.Marshal(map[string]any{"saved": true, "id": meal.ID, "name": meal.Name, "eatenAt": meal.EatenAt,
		"calories": meal.Calories, "itemCount": len(meal.Items)})
	if err != nil {
		return toolError("The meal was saved, but its details could not be returned")
	}
	result := assistant.ToolResult{Text: string(body)}
	saved[string(key)] = result
	return result
}
