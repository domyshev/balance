package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/domyshev-labs/health-hub/api/internal/health"
)

const (
	TurnTimeout = 3 * time.Minute
	HistorySize = 25
)

var ErrTurnPending = errors.New("another assistant turn is pending")

type Turn struct {
	ID           int64   `json:"-"`
	RequestID    string  `json:"requestId"`
	Message      string  `json:"message"`
	State        string  `json:"state"`
	Reply        *string `json:"reply"`
	ChangedMeals bool    `json:"changedMeals"`
}

type Repository interface {
	StartAssistantTurn(ctx context.Context, userID, requestID, message string) (bool, error)
	FinishAssistantTurn(ctx context.Context, userID, requestID, state string, reply *string) error
	ListAssistantTurns(ctx context.Context, userID string, before int64, limit int) ([]Turn, error)
	GetAssistantTurn(ctx context.Context, userID, requestID string) (Turn, error)
	SaveAssistantMeal(ctx context.Context, userID, requestID, mealID string, input health.MealInput) (health.Meal, error)
}

type Tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

type ToolResult struct {
	Text  string
	Image []byte
}

type Model interface {
	Reply(ctx context.Context, prompt string, history []Turn, message string, tools []Tool,
		run func(context.Context, string, json.RawMessage) ToolResult) (string, error)
}
