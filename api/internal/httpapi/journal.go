package httpapi

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/domyshev-labs/health-hub/api/internal/auth"
	"github.com/domyshev-labs/health-hub/api/internal/health"
)

func (s *Server) registerJournalRoutes(mux *http.ServeMux) {
	for _, path := range []string{"GET /v1/food-catalog", "POST /v1/food-catalog", "GET /v1/food-catalog/{id}", "PUT /v1/food-catalog/{id}", "DELETE /v1/food-catalog/{id}"} {
		mux.Handle(path, s.requireTokenOrSession(journalScope(path), http.HandlerFunc(s.handleFoodCatalog)))
	}
	for _, path := range []string{"GET /v1/meals", "POST /v1/meals", "GET /v1/meals/{id}", "PUT /v1/meals/{id}", "DELETE /v1/meals/{id}"} {
		mux.Handle(path, s.requireTokenOrSession(journalScope(path), http.HandlerFunc(s.handleMeals)))
	}
	for _, path := range []string{"GET /v1/food-pauses", "POST /v1/food-pauses", "GET /v1/food-pauses/{id}", "PUT /v1/food-pauses/{id}", "DELETE /v1/food-pauses/{id}"} {
		mux.Handle(path, s.requireTokenOrSession(journalScope(path), http.HandlerFunc(s.handleFoodPauses)))
	}
	for _, path := range []string{"GET /v1/weigh-ins", "POST /v1/weigh-ins", "GET /v1/weigh-ins/{id}", "PUT /v1/weigh-ins/{id}/comment", "DELETE /v1/weigh-ins/{id}"} {
		mux.Handle(path, s.requireTokenOrSession(journalScope(path), http.HandlerFunc(s.handleWeighIns)))
	}
	mux.Handle("PUT /v1/food-catalog/{id}/details", s.requireTokenOrSession(auth.ScopeJournalWrite, http.HandlerFunc(s.handleCatalogDetails)))
	mux.Handle("PUT /v1/weigh-ins/{id}/measurement", s.requireTokenOrSession(auth.ScopeJournalWrite, http.HandlerFunc(s.handleManualMeasurement)))
	mux.Handle("GET /v1/weigh-ins/statistics", s.requireTokenOrSession(auth.ScopeRead, http.HandlerFunc(s.handleWeighInStatistics)))
	s.registerFoodPhotoRoutes(mux)
	mux.Handle("POST /v1/integrations/home-assistant/weigh-ins", s.requireBearer(auth.ScopeWeighInIngest, http.HandlerFunc(s.handleWeighInIngest)))
}

func journalScope(pattern string) string {
	if strings.HasPrefix(pattern, "GET ") {
		return auth.ScopeRead
	}
	return auth.ScopeJournalWrite
}

func (s *Server) journalRequest(w http.ResponseWriter, r *http.Request) (health.JournalRepository, bool) {
	repo, ok := s.health.(health.JournalRepository)
	if !ok {
		s.serviceUnavailable(w, r)
		return nil, false
	}
	if id := r.PathValue("id"); id != "" && !validUUID(id) {
		s.writeJournalError(w, r, fmt.Errorf("%w: invalid record ID", health.ErrInvalidJournal))
		return nil, false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !s.requireAllowedOrigin(w, r) {
		return nil, false
	}
	return repo, true
}

func (s *Server) handleFoodCatalog(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.journalRequest(w, r)
	if !ok {
		return
	}
	ctx, userID, id := r.Context(), userFromContext(r.Context()).ID, r.PathValue("id")
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		if id != "" {
			item, err := repo.GetCatalogItem(ctx, userID, id)
			s.writeJournalResult(w, r, http.StatusOK, item, err)
			return
		}
		page, err := journalPage(r.URL.Query())
		if err != nil {
			s.writeJournalError(w, r, err)
			return
		}
		search := strings.TrimSpace(r.URL.Query().Get("q"))
		if utf8.RuneCountInString(search) > 200 || strings.ContainsRune(search, 0) {
			s.writeJournalError(w, r, fmt.Errorf("%w: invalid search text", health.ErrInvalidJournal))
			return
		}
		scope := r.URL.Query().Get("scope")
		if scope != "" && scope != "all" && scope != "mine" && scope != "shared" {
			s.writeJournalError(w, r, fmt.Errorf("%w: scope must be all, mine, or shared", health.ErrInvalidJournal))
			return
		}
		items, err := repo.ListCatalog(ctx, userID, search, scope, page)
		s.writeJournalResult(w, r, http.StatusOK, map[string]any{"items": items}, err)
	case http.MethodPost, http.MethodPut:
		var input health.CatalogInput
		if s.decodeJSON(w, r, &input) {
			item, err := repo.SaveCatalogItem(ctx, userID, id, input)
			s.writeJournalResult(w, r, journalSaveStatus(id), item, err)
		}
	case http.MethodDelete:
		s.writeJournalResult(w, r, http.StatusNoContent, nil, repo.DeleteCatalogItem(ctx, userID, id))
	}
}

func (s *Server) handleMeals(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.journalRequest(w, r)
	if !ok {
		return
	}
	ctx, userID, id := r.Context(), userFromContext(r.Context()).ID, r.PathValue("id")
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		if id != "" {
			meal, err := repo.GetMeal(ctx, userID, id)
			s.writeJournalResult(w, r, http.StatusOK, meal, err)
			return
		}
		window, err := journalRange(r.URL.Query())
		if err != nil {
			s.writeJournalError(w, r, err)
			return
		}
		items, err := repo.ListMeals(ctx, userID, window)
		s.writeJournalResult(w, r, http.StatusOK, map[string]any{"items": items}, err)
	case http.MethodPost, http.MethodPut:
		var input health.MealInput
		if s.decodeJSON(w, r, &input) {
			meal, err := repo.SaveMeal(ctx, userID, id, input)
			s.writeJournalResult(w, r, journalSaveStatus(id), meal, err)
		}
	case http.MethodDelete:
		s.writeJournalResult(w, r, http.StatusNoContent, nil, repo.DeleteMeal(ctx, userID, id))
	}
}

func (s *Server) handleFoodPauses(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.journalRequest(w, r)
	if !ok {
		return
	}
	ctx, userID, id := r.Context(), userFromContext(r.Context()).ID, r.PathValue("id")
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		if id != "" {
			pause, err := repo.GetFoodPause(ctx, userID, id)
			s.writeJournalResult(w, r, http.StatusOK, pause, err)
			return
		}
		window, err := journalRange(r.URL.Query())
		if err != nil {
			s.writeJournalError(w, r, err)
			return
		}
		items, err := repo.ListFoodPauses(ctx, userID, window)
		s.writeJournalResult(w, r, http.StatusOK, map[string]any{"items": items}, err)
	case http.MethodPost, http.MethodPut:
		var input health.FoodPauseInput
		if s.decodeJSON(w, r, &input) {
			if id != "" && input.EndedAt == nil {
				s.writeJournalError(w, r, fmt.Errorf("%w: endedAt is required when replacing a food pause", health.ErrInvalidJournal))
				return
			}
			pause, err := repo.SaveFoodPause(ctx, userID, id, input)
			s.writeJournalResult(w, r, journalSaveStatus(id), pause, err)
		}
	case http.MethodDelete:
		s.writeJournalResult(w, r, http.StatusNoContent, nil, repo.DeleteFoodPause(ctx, userID, id))
	}
}

func (s *Server) handleWeighInStatistics(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.health.(health.WeighInStatisticsRepository)
	if !ok {
		s.serviceUnavailable(w, r)
		return
	}
	source := r.URL.Query().Get("source")
	if source != "" && source != "manual" && source != "home_assistant" {
		s.writeJournalError(w, r, fmt.Errorf("%w: source must be manual or home_assistant", health.ErrInvalidJournal))
		return
	}
	interval, timeZone, ok := s.statisticsPeriod(w, r)
	if !ok {
		return
	}
	items, err := repo.ListWeighInStatistics(r.Context(), userFromContext(r.Context()).ID, source, interval, timeZone)
	s.writeJournalResult(w, r, http.StatusOK, map[string]any{"items": items}, err)
}

func (s *Server) handleWeighIns(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.journalRequest(w, r)
	if !ok {
		return
	}
	ctx, userID, id := r.Context(), userFromContext(r.Context()).ID, r.PathValue("id")
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		if id != "" {
			item, err := repo.GetWeighIn(ctx, userID, id)
			s.writeJournalResult(w, r, http.StatusOK, item, err)
			return
		}
		window, err := journalRange(r.URL.Query())
		if err != nil {
			s.writeJournalError(w, r, err)
			return
		}
		source := r.URL.Query().Get("source")
		if source != "" && source != "manual" && source != "home_assistant" {
			s.writeJournalError(w, r, fmt.Errorf("%w: source must be manual or home_assistant", health.ErrInvalidJournal))
			return
		}
		items, err := repo.ListWeighIns(ctx, userID, source, window)
		s.writeJournalResult(w, r, http.StatusOK, map[string]any{"items": items}, err)
	case http.MethodPost:
		s.saveWeighIn(w, r, repo, userID, false)
	case http.MethodPut:
		var input struct {
			Comment *string `json:"comment"`
		}
		if !s.decodeJSON(w, r, &input) {
			return
		}
		if input.Comment == nil {
			s.writeJournalError(w, r, fmt.Errorf("%w: comment must be a string", health.ErrInvalidJournal))
			return
		}
		item, err := repo.SaveWeighInComment(ctx, userID, id, *input.Comment)
		s.writeJournalResult(w, r, http.StatusOK, item, err)
	case http.MethodDelete:
		s.writeJournalResult(w, r, http.StatusNoContent, nil, repo.DeleteWeighIn(ctx, userID, id))
	}
}

func (s *Server) handleWeighInIngest(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.health.(health.JournalRepository)
	if !ok {
		s.serviceUnavailable(w, r)
		return
	}
	s.saveWeighIn(w, r, repo, userFromContext(r.Context()).ID, true)
}

func (s *Server) saveWeighIn(w http.ResponseWriter, r *http.Request, repo health.JournalRepository, userID string, ingest bool) {
	var input health.WeighInInput
	if ingest {
		if !s.decodeJSON(w, r, &input.WeighInMeasurement) {
			return
		}
		input.Source = "home_assistant"
	} else if !s.decodeJSON(w, r, &input) {
		return
	}
	item, created, err := repo.CreateWeighIn(r.Context(), userID, input)
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	s.writeJournalResult(w, r, status, item, err)
}

func journalSaveStatus(id string) int {
	if id == "" {
		return http.StatusCreated
	}
	return http.StatusOK
}

func journalPage(query url.Values) (health.JournalPage, error) {
	page := health.JournalPage{Limit: 50}
	if raw := query.Get("limit"); raw != "" {
		limit, err := strconv.Atoi(raw)
		if err != nil || limit < 1 || limit > 100 {
			return page, fmt.Errorf("%w: limit must be between 1 and 100", health.ErrInvalidJournal)
		}
		page.Limit = limit
	}
	if raw := query.Get("offset"); raw != "" {
		offset, err := strconv.Atoi(raw)
		if err != nil || offset < 0 || offset > 2147483647 {
			return page, fmt.Errorf("%w: offset is out of range", health.ErrInvalidJournal)
		}
		page.Offset = offset
	}
	return page, nil
}

func journalRange(query url.Values) (health.JournalRange, error) {
	page, err := journalPage(query)
	window := health.JournalRange{JournalPage: page}
	if err != nil {
		return window, err
	}
	for _, field := range []struct {
		name        string
		destination **time.Time
	}{{"from", &window.From}, {"before", &window.Before}} {
		if raw := query.Get(field.name); raw != "" {
			value, err := time.Parse(time.RFC3339, raw)
			if err != nil {
				return window, fmt.Errorf("%w: %s must be an RFC3339 timestamp", health.ErrInvalidJournal, field.name)
			}
			*field.destination = &value
		}
	}
	if window.From != nil && window.Before != nil && !window.From.Before(*window.Before) {
		return window, fmt.Errorf("%w: from must precede before", health.ErrInvalidJournal)
	}
	return window, nil
}

func (s *Server) writeJournalResult(w http.ResponseWriter, r *http.Request, status int, value any, err error) {
	if err != nil {
		s.writeJournalError(w, r, err)
	} else if status == http.StatusNoContent {
		w.WriteHeader(status)
	} else {
		writeJSON(w, status, value)
	}
}

func (s *Server) writeJournalError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, health.ErrInvalidJournal):
		s.writeError(w, r, http.StatusBadRequest, "invalid_request", err.Error())
	case errors.Is(err, health.ErrFoodPauseAlreadyOpen):
		s.writeError(w, r, http.StatusConflict, "food_pause_already_open", err.Error())
	case errors.Is(err, health.ErrNotFound):
		s.writeError(w, r, http.StatusNotFound, "not_found", "Record not found")
	default:
		s.serviceUnavailable(w, r)
	}
}

func (s *Server) handleCatalogDetails(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.journalRequest(w, r)
	if !ok {
		return
	}
	var details *health.CatalogDetails
	if !s.decodeJSON(w, r, &details) {
		return
	}
	if details == nil {
		s.writeJournalError(w, r, fmt.Errorf("%w: details must be an object", health.ErrInvalidJournal))
		return
	}
	err := repo.SaveCatalogDetails(r.Context(), userFromContext(r.Context()).ID, r.PathValue("id"), *details)
	s.writeJournalResult(w, r, http.StatusNoContent, nil, err)
}

func (s *Server) handleManualMeasurement(w http.ResponseWriter, r *http.Request) {
	repo, ok := s.journalRequest(w, r)
	if !ok {
		return
	}
	var input health.ManualMeasurement
	if !s.decodeJSON(w, r, &input) {
		return
	}
	item, err := repo.SaveManualMeasurement(r.Context(), userFromContext(r.Context()).ID, r.PathValue("id"), input)
	s.writeJournalResult(w, r, http.StatusOK, item, err)
}
