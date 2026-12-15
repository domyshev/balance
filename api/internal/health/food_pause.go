package health

import (
	"fmt"
	"time"
	_ "time/tzdata" // Provide IANA time zones in the production container.
)

type FoodPauseInput struct {
	StartedAt time.Time `json:"startedAt"`
	EndedAt   time.Time `json:"endedAt"`
	TimeZone  string    `json:"timeZone"`
}

type FoodPause struct {
	ID string `json:"id"`
	FoodPauseInput
}

func (input *FoodPauseInput) Validate() error {
	input.StartedAt = input.StartedAt.UTC().Truncate(time.Microsecond)
	input.EndedAt = input.EndedAt.UTC().Truncate(time.Microsecond)
	if validateJournalTime(input.StartedAt) != nil || validateJournalTime(input.EndedAt) != nil {
		return fmt.Errorf("%w: valid startedAt and endedAt timestamps are required", ErrInvalidJournal)
	}
	if !input.EndedAt.After(input.StartedAt) {
		return fmt.Errorf("%w: endedAt must be after startedAt", ErrInvalidJournal)
	}
	if input.TimeZone == "" || input.TimeZone == "Local" || len(input.TimeZone) > 100 {
		return fmt.Errorf("%w: timeZone must be an IANA time zone", ErrInvalidJournal)
	}
	if _, err := time.LoadLocation(input.TimeZone); err != nil {
		return fmt.Errorf("%w: timeZone must be an IANA time zone", ErrInvalidJournal)
	}
	return nil
}
