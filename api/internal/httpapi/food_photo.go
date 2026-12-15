package httpapi

import (
	"fmt"
	"net/http"
	"strconv"

	"github.com/domyshev-labs/health-hub/api/internal/health"
)

func (s *Server) registerFoodPhotoRoutes(mux *http.ServeMux) {
	for _, route := range []struct{ path, kind string }{
		{"/v1/food-catalog/{id}/photo", "catalog"},
		{"/v1/food-catalog/{id}/ingredients/{position}/photo", "ingredient"},
		{"/v1/meals/{id}/photo", "meal"},
		{"/v1/meals/{id}/items/{position}/photo", "portion"},
	} {
		for _, method := range []string{http.MethodGet, http.MethodPut, http.MethodDelete} {
			pattern := method + " " + route.path
			mux.Handle(pattern, s.requireTokenOrSession(journalScope(pattern), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				s.handleFoodPhoto(w, r, route.kind)
			})))
		}
	}
}

func (s *Server) handleFoodPhoto(w http.ResponseWriter, r *http.Request, kind string) {
	repo, ok := s.journalRequest(w, r)
	if !ok {
		return
	}
	target := health.FoodPhotoTarget{Kind: kind, ID: r.PathValue("id")}
	if raw := r.PathValue("position"); raw != "" {
		position, err := strconv.Atoi(raw)
		if err != nil || position < 0 || position >= health.MaxJournalItems {
			s.writeJournalError(w, r, fmt.Errorf("%w: invalid food position", health.ErrInvalidJournal))
			return
		}
		target.Position = position
	}
	ctx, userID := r.Context(), userFromContext(r.Context()).ID
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		w.Header().Set("Cache-Control", "private, no-store")
		photo, err := repo.GetFoodPhoto(ctx, userID, target)
		s.writeJournalResult(w, r, http.StatusOK, photo, err)
	case http.MethodPut:
		var photo health.FoodPhoto
		if !s.decodeJSONLimit(w, r, &photo, health.MaxFoodGalleryBody) {
			return
		}
		gallery, err := photo.Gallery()
		if err == nil {
			err = repo.SaveFoodPhoto(ctx, userID, target, gallery)
		}
		s.writeJournalResult(w, r, http.StatusNoContent, nil, err)
	case http.MethodDelete:
		s.writeJournalResult(w, r, http.StatusNoContent, nil, repo.SaveFoodPhoto(ctx, userID, target, health.FoodPhoto{}))
	}
}
