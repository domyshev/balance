package health

import (
	"errors"
	"fmt"
	"time"
	_ "time/tzdata" // Provide IANA time zones in the production container.
)

var ErrFoodPauseAlreadyOpen = errors.New("a food pause is already in progress")

type FoodPauseInput struct {
	StartedAt time.Time  `json:"startedAt"`
	EndedAt   *time.Time `json:"endedAt,omitempty"`
	TimeZone  string     `json:"timeZone"`
}

type FoodPause struct {
	ID string `json:"id"`
	FoodPauseInput
}

func (input *FoodPauseInput) Validate() error {
	input.StartedAt = input.StartedAt.UTC().Truncate(time.Microsecond)
	if validateJournalTime(input.StartedAt) != nil {
		return fmt.Errorf("%w: a valid startedAt timestamp is required", ErrInvalidJournal)
	}
	if input.EndedAt != nil {
		end := input.EndedAt.UTC().Truncate(time.Microsecond)
		if validateJournalTime(end) != nil || !end.After(input.StartedAt) {
			return fmt.Errorf("%w: endedAt must be a valid timestamp after startedAt", ErrInvalidJournal)
		}
		input.EndedAt = &end
	}
	if input.TimeZone == "" || input.TimeZone == "Local" || len(input.TimeZone) > 100 {
		return fmt.Errorf("%w: timeZone must be an IANA time zone", ErrInvalidJournal)
	}
	if _, err := time.LoadLocation(input.TimeZone); err != nil {
		return fmt.Errorf("%w: timeZone must be an IANA time zone", ErrInvalidJournal)
	}
	return nil
}
