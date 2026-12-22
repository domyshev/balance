package health

import (
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

var ErrInvalidJournal = errors.New("invalid journal entry")

var journalUUID = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

const MaxJournalItems = 50

type Quantity struct {
	Amount float64 `json:"amount"`
	Unit   string  `json:"unit"`
}

type Energy struct {
	Quantity
	Kcal float64 `json:"kcal"`
}

type Calories struct {
	KnownKcal float64 `json:"knownKcal"`
	Complete  bool    `json:"complete"`
}

type SimpleFood struct {
	Name   string  `json:"name"`
	Energy *Energy `json:"energy,omitempty"`
}

type IngredientInput struct {
	CatalogItemID string      `json:"catalogItemId,omitempty"`
	Food          *SimpleFood `json:"food,omitempty"`
	Quantity      Quantity    `json:"quantity"`
}

type RecipeInput struct {
	Yield       Quantity          `json:"yield"`
	Ingredients []IngredientInput `json:"ingredients"`
}

type FoodInput struct {
	SimpleFood
	Recipe *RecipeInput `json:"recipe,omitempty"`
}

type CatalogInput struct {
	FoodInput
	Shared  bool            `json:"shared"`
	Details *CatalogDetails `json:"details,omitempty"`
}

type RecipeSnapshot struct {
	Yield       Quantity  `json:"yield"`
	Ingredients []Portion `json:"ingredients"`
}

type FoodSnapshot struct {
	SimpleFood
	Recipe *RecipeSnapshot `json:"recipe,omitempty"`
}

type CatalogItem struct {
	ID       string `json:"id"`
	Owned    bool   `json:"owned"`
	Shared   bool   `json:"shared"`
	HasPhoto bool   `json:"hasPhoto,omitempty"`
	FoodSnapshot
	Details *CatalogDetails `json:"details,omitempty"`
}

type MealItemInput struct {
	CatalogItemID string     `json:"catalogItemId,omitempty"`
	Food          *FoodInput `json:"food,omitempty"`
	Quantity      Quantity   `json:"quantity"`
}

type Portion struct {
	CatalogItemID string       `json:"catalogItemId,omitempty"`
	Food          FoodSnapshot `json:"food"`
	Quantity      Quantity     `json:"quantity"`
	Calories      Calories     `json:"calories"`
	HasPhoto      bool         `json:"hasPhoto,omitempty"`
}

type MealInput struct {
	EatenAt time.Time       `json:"eatenAt"`
	Name    string          `json:"name"`
	Items   []MealItemInput `json:"items"`
}

type Meal struct {
	ID       string    `json:"id"`
	EatenAt  time.Time `json:"eatenAt"`
	Name     string    `json:"name"`
	Items    []Portion `json:"items"`
	Calories Calories  `json:"calories"`
	HasPhoto bool      `json:"hasPhoto,omitempty"`
}

type BodyComposition struct {
	ImpedanceOhm        *float64 `json:"impedanceOhm,omitempty"`
	BodyFatPercent      *float64 `json:"bodyFatPercent,omitempty"`
	BodyWaterPercent    *float64 `json:"bodyWaterPercent,omitempty"`
	ProteinPercent      *float64 `json:"proteinPercent,omitempty"`
	MuscleMassKg        *float64 `json:"muscleMassKg,omitempty"`
	BoneMassKg          *float64 `json:"boneMassKg,omitempty"`
	BMI                 *float64 `json:"bmi,omitempty"`
	VisceralFatRating   *float64 `json:"visceralFatRating,omitempty"`
	BasalMetabolismKcal *float64 `json:"basalMetabolismKcal,omitempty"`
}

type WeighInMeasurement struct {
	MeasuredAt    time.Time       `json:"measuredAt"`
	WeightKg      float64         `json:"weightKg"`
	Composition   BodyComposition `json:"composition"`
	SourceEventID string          `json:"sourceEventId,omitempty"`
	Comment       string          `json:"comment,omitempty"`
}

type ManualMeasurement struct {
	MeasuredAt time.Time `json:"measuredAt"`
	WeightKg   float64   `json:"weightKg"`
}

type WeighInInput struct {
	WeighInMeasurement
	Source string `json:"source"`
}

type WeighIn struct {
	ID string `json:"id"`
	WeighInInput
}

type WeighInStatisticsBucket struct {
	Start    string  `json:"start"`
	WeightKg float64 `json:"weightKg"`
}

type WeighInStatisticsRepository interface {
	ListWeighInStatistics(ctx context.Context, userID, source, interval, timeZone string) ([]WeighInStatisticsBucket, error)
}

type JournalPage struct {
	Limit, Offset int
}

type JournalRange struct {
	JournalPage
	From   *time.Time
	Before *time.Time
}

type JournalRepository interface {
	ListCatalog(context.Context, string, string, string, JournalPage) ([]CatalogItem, error)
	GetCatalogItem(context.Context, string, string) (CatalogItem, error)
	SaveCatalogItem(context.Context, string, string, CatalogInput) (CatalogItem, error)
	SaveCatalogDetails(context.Context, string, string, CatalogDetails) error
	DeleteCatalogItem(context.Context, string, string) error
	ListMeals(context.Context, string, JournalRange) ([]Meal, error)
	GetMeal(context.Context, string, string) (Meal, error)
	SaveMeal(context.Context, string, string, MealInput) (Meal, error)
	DeleteMeal(context.Context, string, string) error
	GetFoodPhoto(context.Context, string, FoodPhotoTarget) (FoodPhoto, error)
	SaveFoodPhoto(context.Context, string, FoodPhotoTarget, FoodPhoto) error
	ListFoodPauses(context.Context, string, JournalRange) ([]FoodPause, error)
	GetFoodPause(context.Context, string, string) (FoodPause, error)
	SaveFoodPause(context.Context, string, string, FoodPauseInput) (FoodPause, error)
	DeleteFoodPause(context.Context, string, string) error
	ListWeighIns(context.Context, string, string, JournalRange) ([]WeighIn, error)
	GetWeighIn(context.Context, string, string) (WeighIn, error)
	CreateWeighIn(context.Context, string, WeighInInput) (WeighIn, bool, error)
	SaveManualMeasurement(context.Context, string, string, ManualMeasurement) (WeighIn, error)
	SaveWeighInComment(context.Context, string, string, string) (WeighIn, error)
	DeleteWeighIn(context.Context, string, string) error
}

func (q Quantity) validate() error {
	switch q.Unit {
	case "g", "ml", "piece", "serving":
	default:
		return fmt.Errorf("%w: unit must be g, ml, piece or serving", ErrInvalidJournal)
	}
	if !(q.Amount >= 0.000001 && q.Amount <= 1000000) {
		return fmt.Errorf("%w: quantity is out of range", ErrInvalidJournal)
	}
	return nil
}

func (food *SimpleFood) validate() error {
	food.Name = strings.TrimSpace(food.Name)
	if n := utf8.RuneCountInString(food.Name); n == 0 || n > 200 || strings.ContainsRune(food.Name, 0) {
		return fmt.Errorf("%w: food name must contain 1 to 200 characters", ErrInvalidJournal)
	}
	if food.Energy != nil {
		if err := food.Energy.Quantity.validate(); err != nil {
			return err
		}
		if !(food.Energy.Kcal >= 0 && food.Energy.Kcal <= 1000000) {
			return fmt.Errorf("%w: energy is out of range", ErrInvalidJournal)
		}
	}
	return nil
}

func validateFoodReference(id string, inline bool, quantity Quantity) error {
	if (id != "") == inline || (id != "" && !journalUUID.MatchString(id)) {
		return fmt.Errorf("%w: supply either a valid catalog item ID or an inline food", ErrInvalidJournal)
	}
	return quantity.validate()
}

func (food *FoodInput) Validate() error {
	if err := food.SimpleFood.validate(); err != nil || food.Recipe == nil {
		return err
	}
	if food.Energy != nil {
		return fmt.Errorf("%w: recipe energy is calculated from its ingredients", ErrInvalidJournal)
	}
	if err := food.Recipe.Yield.validate(); err != nil {
		return err
	}
	if len(food.Recipe.Ingredients) == 0 || len(food.Recipe.Ingredients) > MaxJournalItems {
		return fmt.Errorf("%w: a recipe must contain 1 to 50 ingredients", ErrInvalidJournal)
	}
	for i := range food.Recipe.Ingredients {
		item := &food.Recipe.Ingredients[i]
		if err := validateFoodReference(item.CatalogItemID, item.Food != nil, item.Quantity); err != nil {
			return fmt.Errorf("ingredient %d: %w", i+1, err)
		}
		if item.Food != nil {
			if err := item.Food.validate(); err != nil {
				return fmt.Errorf("ingredient %d: %w", i+1, err)
			}
		}
	}
	return nil
}

func (meal *MealInput) Validate() error {
	meal.Name = strings.TrimSpace(meal.Name)
	if err := validateJournalTime(meal.EatenAt); err != nil {
		return err
	}
	if utf8.RuneCountInString(meal.Name) > 200 || strings.ContainsRune(meal.Name, 0) {
		return fmt.Errorf("%w: meal name is too long or contains an invalid character", ErrInvalidJournal)
	}
	if len(meal.Items) == 0 || len(meal.Items) > MaxJournalItems {
		return fmt.Errorf("%w: a meal must contain 1 to 50 items", ErrInvalidJournal)
	}
	for i := range meal.Items {
		item := &meal.Items[i]
		if err := validateFoodReference(item.CatalogItemID, item.Food != nil, item.Quantity); err != nil {
			return fmt.Errorf("meal item %d: %w", i+1, err)
		}
		if item.Food != nil {
			if err := item.Food.Validate(); err != nil {
				return fmt.Errorf("meal item %d: %w", i+1, err)
			}
		}
	}
	return nil
}

func validateJournalTime(value time.Time) error {
	if value.IsZero() || value.Year() < 1 || value.Year() > 9999 {
		return fmt.Errorf("%w: a valid measurement or meal timestamp is required", ErrInvalidJournal)
	}
	return nil
}

func ValidateWeighInComment(comment string) error {
	if utf8.RuneCountInString(comment) > 4000 || strings.ContainsRune(comment, 0) {
		return fmt.Errorf("%w: comment must be at most 4000 characters and cannot contain null characters", ErrInvalidJournal)
	}
	return nil
}

func (input *WeighInInput) Validate() error {
	if err := validateJournalTime(input.MeasuredAt); err != nil {
		return err
	}
	if !(input.WeightKg > 0 && input.WeightKg <= 1000) {
		return fmt.Errorf("%w: weightKg must be greater than zero and at most 1000", ErrInvalidJournal)
	}
	if err := ValidateWeighInComment(input.Comment); err != nil {
		return err
	}
	if input.Source == "" {
		input.Source = "manual"
	}
	input.SourceEventID = strings.TrimSpace(input.SourceEventID)
	switch input.Source {
	case "manual":
		if input.SourceEventID != "" {
			return fmt.Errorf("%w: manual measurements do not have a source event ID", ErrInvalidJournal)
		}
	case "home_assistant":
		if n := utf8.RuneCountInString(input.SourceEventID); n == 0 || n > 200 || strings.ContainsRune(input.SourceEventID, 0) {
			return fmt.Errorf("%w: Home Assistant measurements require a source event ID of 1 to 200 characters", ErrInvalidJournal)
		}
	default:
		return fmt.Errorf("%w: unsupported measurement source", ErrInvalidJournal)
	}
	c := input.Composition
	for _, metric := range []struct {
		name  string
		value *float64
		max   float64
	}{
		{"impedanceOhm", c.ImpedanceOhm, 100000},
		{"bodyFatPercent", c.BodyFatPercent, 100},
		{"bodyWaterPercent", c.BodyWaterPercent, 100},
		{"proteinPercent", c.ProteinPercent, 100},
		{"muscleMassKg", c.MuscleMassKg, input.WeightKg},
		{"boneMassKg", c.BoneMassKg, input.WeightKg},
		{"bmi", c.BMI, 1000},
		{"visceralFatRating", c.VisceralFatRating, 1000},
		{"basalMetabolismKcal", c.BasalMetabolismKcal, 100000},
	} {
		if metric.value != nil && !(*metric.value >= 0 && *metric.value <= metric.max) {
			return fmt.Errorf("%w: %s is out of range", ErrInvalidJournal, metric.name)
		}
	}
	return nil
}

func PortionCalories(food FoodSnapshot, quantity Quantity) (Calories, error) {
	var basis Quantity
	var total Calories
	switch {
	case food.Recipe != nil:
		basis = food.Recipe.Yield
		total = SumCalories(food.Recipe.Ingredients)
	case food.Energy != nil:
		basis = food.Energy.Quantity
		total = Calories{KnownKcal: food.Energy.Kcal, Complete: true}
	default:
		return Calories{}, nil
	}
	if quantity.Unit != basis.Unit {
		return Calories{}, fmt.Errorf("%w: quantity unit %s does not match %s for %s", ErrInvalidJournal, quantity.Unit, basis.Unit, food.Name)
	}
	total.KnownKcal *= quantity.Amount / basis.Amount
	if math.IsInf(total.KnownKcal, 0) || math.IsNaN(total.KnownKcal) {
		return Calories{}, fmt.Errorf("%w: invalid portion calories", ErrInvalidJournal)
	}
	return total, nil
}

func SumCalories(items []Portion) Calories {
	total := Calories{Complete: true}
	for _, item := range items {
		total.KnownKcal += item.Calories.KnownKcal
		total.Complete = total.Complete && item.Calories.Complete
	}
	return total
}
