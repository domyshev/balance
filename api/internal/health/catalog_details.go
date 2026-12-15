package health

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

type Nutrient struct {
	Name     string  `json:"name"`
	Amount   float64 `json:"amount"`
	Unit     string  `json:"unit"`
	LessThan bool    `json:"lessThan,omitempty"`
}

type CatalogDetails struct {
	NutrientsPer100g []Nutrient `json:"nutrientsPer100g,omitempty"`
	Ingredients      string     `json:"ingredients,omitempty"`
	Additives        []string   `json:"additives,omitempty"`
}

func (d *CatalogDetails) Validate() error {
	if d == nil {
		return nil
	}
	d.Ingredients = strings.TrimSpace(d.Ingredients)
	if utf8.RuneCountInString(d.Ingredients) > 4000 || strings.ContainsRune(d.Ingredients, 0) {
		return fmt.Errorf("%w: ingredients must contain at most 4000 characters", ErrInvalidJournal)
	}
	if len(d.NutrientsPer100g) > 40 || len(d.Additives) > 40 {
		return fmt.Errorf("%w: at most 40 nutrients and 40 additives are allowed", ErrInvalidJournal)
	}
	for i := range d.NutrientsPer100g {
		row := &d.NutrientsPer100g[i]
		row.Name = strings.TrimSpace(row.Name)
		if !validCatalogLabel(row.Name) || !(row.Amount >= 0 && row.Amount <= 1000000000) || (row.LessThan && row.Amount == 0) {
			return fmt.Errorf("%w: invalid nutrient at position %d", ErrInvalidJournal, i+1)
		}
		switch row.Unit {
		case "g":
			if row.Amount > 100 {
				return fmt.Errorf("%w: a nutrient cannot exceed 100 g per 100 g", ErrInvalidJournal)
			}
		case "mg", "µg", "IU", "kcal":
		default:
			return fmt.Errorf("%w: use g, mg, µg, IU, or kcal for nutrient units", ErrInvalidJournal)
		}
	}
	for i, additive := range d.Additives {
		d.Additives[i] = strings.TrimSpace(additive)
		if !validCatalogLabel(d.Additives[i]) {
			return fmt.Errorf("%w: invalid additive at position %d", ErrInvalidJournal, i+1)
		}
	}
	return nil
}

func validCatalogLabel(value string) bool {
	return value != "" && utf8.RuneCountInString(value) <= 100 && !strings.ContainsRune(value, 0)
}
