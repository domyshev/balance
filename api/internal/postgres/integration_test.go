package postgres_test

import (
	"context"
	"crypto/rand"
	"errors"
	"net/netip"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/domyshev-labs/health-hub/api/internal/auth"
	"github.com/domyshev-labs/health-hub/api/internal/health"
	"github.com/domyshev-labs/health-hub/api/internal/postgres"
	"github.com/jackc/pgx/v5/pgxpool"
)

func testStore(t *testing.T) (*postgres.Store, *pgxpool.Pool) {
	t.Helper()
	databaseURL := os.Getenv("HEALTH_HUB_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("HEALTH_HUB_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatalf("open pool: %v", err)
	}
	_, file, _, _ := runtime.Caller(0)
	migrations := filepath.Clean(filepath.Join(filepath.Dir(file), "../../../migrations"))
	if err := postgres.ApplyMigrations(ctx, pool, migrations); err != nil {
		pool.Close()
		t.Fatalf("apply migrations: %v", err)
	}
	return postgres.New(pool), pool
}

func TestLoginCodesSessionsAndAttemptLimit(t *testing.T) {
	store, pool := testStore(t)
	defer pool.Close()
	ctx := context.Background()
	now := time.Date(2026, 9, 21, 12, 0, 0, 0, time.UTC)
	secret := []byte("01234567890123456789012345678901")
	email := "integration-" + now.Format("150405.000000000") + "@example.com"
	codeHash := auth.CodeDigest(secret, email, "123456")
	id, err := store.IssueLoginCode(ctx, auth.LoginCodeIssue{
		Email: email, CodeHash: codeHash, RequestIP: netip.MustParseAddr("203.0.113.10"),
		CreatedAt: now, ExpiresAt: now.Add(10 * time.Minute),
	})
	if err != nil || id == "" {
		t.Fatalf("IssueLoginCode: id=%q err=%v", id, err)
	}
	for range 4 {
		valid, err := store.ConsumeLoginCode(ctx, email, auth.CodeDigest(secret, email, "000000"), now, 5)
		if err != nil || valid {
			t.Fatalf("invalid attempt: valid=%v err=%v", valid, err)
		}
	}
	valid, err := store.ConsumeLoginCode(ctx, email, codeHash, now, 5)
	if err != nil || !valid {
		t.Fatalf("valid code rejected: valid=%v err=%v", valid, err)
	}

	token, tokenHash, err := auth.GenerateSessionToken(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	user, err := store.CreateSession(ctx, auth.SessionIssue{
		Email: email, TokenHash: tokenHash, CreatedIP: netip.MustParseAddr("203.0.113.10"),
		UserAgentHash: []byte("browser-hash"), CreatedAt: now, ExpiresAt: now.Add(30 * 24 * time.Hour),
	})
	if err != nil || user.ID == "" {
		t.Fatalf("CreateSession: user=%+v err=%v", user, err)
	}
	loaded, err := store.SessionUser(ctx, auth.HashSessionToken(token), now.Add(time.Minute))
	if err != nil || loaded.ID != user.ID {
		t.Fatalf("SessionUser: user=%+v err=%v", loaded, err)
	}
	if err := store.RevokeSession(ctx, tokenHash); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SessionUser(ctx, tokenHash, now.Add(time.Minute)); !errors.Is(err, auth.ErrUnauthenticated) {
		t.Fatalf("revoked session error = %v", err)
	}
}

func TestRateLimitsAndDatabaseRoleIsolation(t *testing.T) {
	store, pool := testStore(t)
	defer pool.Close()
	ctx := context.Background()
	now := time.Date(2026, 9, 21, 13, 0, 0, 0, time.UTC)
	requestHash := auth.CodeDigest([]byte("01234567890123456789012345678901"), "unknown@example.com", "request")
	for index := range 5 {
		err := store.RegisterLoginRequest(
			ctx,
			requestHash,
			netip.MustParseAddr("203.0.113.19"),
			now.Add(time.Duration(index)*61*time.Second),
		)
		if err != nil {
			t.Fatalf("register login request %d: %v", index, err)
		}
	}
	if err := store.RegisterLoginRequest(ctx, requestHash, netip.MustParseAddr("203.0.113.19"), now.Add(6*time.Minute)); !errors.Is(err, auth.ErrRateLimited) {
		t.Fatalf("sixth neutral request error = %v", err)
	}
	email := "rate-limit@example.com"
	for index := range 5 {
		_, err := store.IssueLoginCode(ctx, auth.LoginCodeIssue{
			Email: email, CodeHash: []byte{byte(index)}, RequestIP: netip.MustParseAddr("203.0.113.20"),
			CreatedAt: now.Add(time.Duration(index) * 61 * time.Second), ExpiresAt: now.Add(time.Hour),
		})
		if err != nil {
			t.Fatalf("request %d failed: %v", index, err)
		}
	}
	_, err := store.IssueLoginCode(ctx, auth.LoginCodeIssue{
		Email: email, CodeHash: []byte("sixth"), RequestIP: netip.MustParseAddr("203.0.113.20"),
		CreatedAt: now.Add(6 * time.Minute), ExpiresAt: now.Add(time.Hour),
	})
	if !errors.Is(err, auth.ErrRateLimited) {
		t.Fatalf("sixth request error = %v", err)
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, "SET LOCAL ROLE health_hub_api"); err != nil {
		t.Fatalf("set API role: %v", err)
	}
	if _, err := tx.Exec(ctx, "SELECT 1 FROM activities LIMIT 1"); err != nil {
		t.Fatalf("API role cannot read normalized activities: %v", err)
	}
	if _, err := tx.Exec(ctx, "SELECT 1 FROM garmin_raw_resources LIMIT 1"); err == nil {
		t.Fatal("API role can read Garmin raw resources")
	}
}

func TestConcurrentCodeConsumptionCreatesOnlyOneWinner(t *testing.T) {
	store, pool := testStore(t)
	defer pool.Close()
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	email := "concurrent-" + now.Format("150405.000000000") + "@example.com"
	hash := auth.CodeDigest([]byte("01234567890123456789012345678901"), email, "123456")
	if _, err := store.IssueLoginCode(ctx, auth.LoginCodeIssue{
		Email: email, CodeHash: hash, RequestIP: netip.MustParseAddr("203.0.113.31"),
		CreatedAt: now, ExpiresAt: now.Add(10 * time.Minute),
	}); err != nil {
		t.Fatal(err)
	}

	var winners atomic.Int32
	var wait sync.WaitGroup
	errorsChannel := make(chan error, 2)
	for range 2 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			valid, err := store.ConsumeLoginCode(ctx, email, hash, now, 5)
			if err != nil {
				errorsChannel <- err
				return
			}
			if valid {
				winners.Add(1)
			}
		}()
	}
	wait.Wait()
	close(errorsChannel)
	for err := range errorsChannel {
		t.Fatal(err)
	}
	if winners.Load() != 1 {
		t.Fatalf("successful consumptions = %d, want 1", winners.Load())
	}
}

func TestActivityOwnershipAndOfflineRead(t *testing.T) {
	store, pool := testStore(t)
	defer pool.Close()
	ctx := context.Background()
	unique := time.Now().Format("150405.000000000")
	var ownerID, otherID, activityID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO users (email) VALUES ($1) RETURNING id`,
		"owner-"+unique+"@example.com",
	).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
		INSERT INTO users (email) VALUES ($1) RETURNING id`,
		"other-"+unique+"@example.com",
	).Scan(&otherID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
		INSERT INTO activities (user_id, source, external_id, activity_type, name, started_at)
		VALUES ($1, 'garmin', $2, 'lap_swimming', 'Offline Pool Swim', now())
		RETURNING id`, ownerID, "offline-"+unique,
	).Scan(&activityID); err != nil {
		t.Fatal(err)
	}

	activity, err := store.GetActivity(ctx, ownerID, activityID)
	if err != nil || activity.Name != "Offline Pool Swim" || activity.Type != "swimming" {
		t.Fatalf("owner read: activity=%+v err=%v", activity, err)
	}
	if _, err := store.GetActivity(ctx, otherID, activityID); !errors.Is(err, health.ErrNotFound) {
		t.Fatalf("foreign activity read error = %v", err)
	}
	for _, setting := range []health.ActivityFieldSetting{
		{Type: "cardio", View: "list", Fields: []string{"durationS"}},
		{Type: "cardio", View: "detail", Fields: []string{"distanceM", "durationS"}},
	} {
		if err := store.SaveActivityFieldSetting(ctx, ownerID, setting); err != nil {
			t.Fatal(err)
		}
	}
	settings, err := store.GetActivityFieldSettings(ctx, ownerID)
	if err != nil || len(settings) != 2 {
		t.Fatalf("owner settings=%+v err=%v", settings, err)
	}
	foreignSettings, err := store.GetActivityFieldSettings(ctx, otherID)
	if err != nil || len(foreignSettings) != 0 {
		t.Fatalf("foreign settings=%+v err=%v", foreignSettings, err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO activities (user_id, source, external_id, activity_type, name, started_at)
		VALUES ($1, 'garmin', $2, 'cardio_training', 'Cardio', now()),
		       ($1, 'garmin', $3, 'yoga', 'Yoga', now()),
		       ($1, 'garmin', $4, 'elliptical', 'Elliptical', now()),
		       ($1, 'garmin', $5, 'road_biking', 'Road Cycling', now())`, ownerID, "cardio-"+unique, "other-"+unique, "elliptical-"+unique, "road-"+unique); err != nil {
		t.Fatal(err)
	}
	cardio, _, err := store.ListActivities(ctx, ownerID, "cardio", nil, 20)
	if err != nil || len(cardio) != 1 || cardio[0].SourceType != "cardio_training" {
		t.Fatalf("cardio filter: activities=%+v err=%v", cardio, err)
	}
	other, _, err := store.ListActivities(ctx, ownerID, "other", nil, 20)
	if err != nil || len(other) != 1 || other[0].SourceType != "yoga" {
		t.Fatalf("other filter: activities=%+v err=%v", other, err)
	}
	elliptical, _, err := store.ListActivities(ctx, ownerID, "elliptical", nil, 20)
	if err != nil || len(elliptical) != 1 || elliptical[0].SourceType != "elliptical" {
		t.Fatalf("elliptical filter: activities=%+v err=%v", elliptical, err)
	}
	cycling, _, err := store.ListActivities(ctx, ownerID, "cycling", nil, 20)
	if err != nil || len(cycling) != 1 || cycling[0].SourceType != "road_biking" {
		t.Fatalf("cycling filter: activities=%+v err=%v", cycling, err)
	}
	combined, _, err := store.ListActivities(ctx, ownerID, "cardio,swimming", nil, 20)
	if err != nil || len(combined) != 2 {
		t.Fatalf("combined filter: activities=%+v err=%v", combined, err)
	}
	for _, activity := range combined {
		if activity.Type != "cardio" && activity.Type != "swimming" {
			t.Fatalf("combined filter included %q", activity.Type)
		}
	}
	date := time.Date(2026, 9, 21, 0, 0, 0, 0, time.UTC)
	if _, err := pool.Exec(ctx, `
		INSERT INTO daily_health (user_id, source, health_date, steps)
		VALUES ($1, 'other', $2, 100), ($1, 'garmin', $2, 200)`, ownerID, date); err != nil {
		t.Fatal(err)
	}
	days, err := store.ListDailyHealth(ctx, ownerID, date, date)
	if err != nil || len(days) != 1 || days[0].Steps == nil || *days[0].Steps != 200 {
		t.Fatalf("daily health precedence: items=%+v err=%v", days, err)
	}
}

func TestActivityStatisticsRespectLocalCalendarAndOwnership(t *testing.T) {
	store, pool := testStore(t)
	defer pool.Close()
	ctx := context.Background()
	unique := time.Now().Format("150405.000000000")
	var ownerID, otherID string
	for email, id := range map[string]*string{"stats-owner-" + unique: &ownerID, "stats-other-" + unique: &otherID} {
		if err := pool.QueryRow(ctx, "INSERT INTO users (email) VALUES ($1) RETURNING id", email+"@example.com").Scan(id); err != nil {
			t.Fatal(err)
		}
	}
	_, err := pool.Exec(ctx, `
		INSERT INTO activities (user_id, source, external_id, activity_type, started_at,
		                        duration_s, moving_duration_s, elapsed_duration_s, calories_kcal, distance_m)
		VALUES ($1, 'garmin', $3 || '-swim', 'lap_swimming', '2026-12-20T23:45:00Z', 600, 500, 720, 100, 800),
		       ($1, 'garmin', $3 || '-cardio', 'cardio_training', '2026-12-21T09:00:00Z', 240, NULL, NULL, NULL, 0),
		       ($1, 'garmin', $3 || '-walk', 'walking', '2026-12-23T09:00:00Z', 180, NULL, NULL, NULL, 0),
		       ($2, 'garmin', $3 || '-foreign', 'lap_swimming', '2026-12-21T09:00:00Z', 1000, NULL, NULL, 250, 1500)
	`, ownerID, otherID, unique)
	if err != nil {
		t.Fatal(err)
	}

	items, err := store.ListActivityStatistics(ctx, ownerID, "cardio,swimming", "week", "Europe/Madrid")
	if err != nil || len(items) != 1 || items[0].Start != "2026-12-21" || items[0].Count != 2 {
		t.Fatalf("weekly statistics: %+v, %v", items, err)
	}
	week := items[0]
	if week.CaloriesKcal == nil || *week.CaloriesKcal != 100 ||
		week.DistanceM == nil || *week.DistanceM != 800 ||
		week.TrainingDurationS == nil || *week.TrainingDurationS != 740 ||
		week.ElapsedDurationS == nil || *week.ElapsedDurationS != 960 {
		t.Fatalf("unexpected weekly metric totals: %+v", week)
	}

	items, err = store.ListActivityStatistics(ctx, ownerID, "", "day", "Europe/Madrid")
	if err != nil || len(items) != 2 || items[0].Start != "2026-12-21" ||
		items[1].Start != "2026-12-23" || items[1].Count != 1 || items[1].DistanceM != nil {
		t.Fatalf("daily statistics: %+v, %v", items, err)
	}
}
