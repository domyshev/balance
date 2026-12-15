package health

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	_ "image/png" // Register PNG decoding for photo uploads.
)

const maxPhotoBytes = 600000
const MaxFoodGalleryBody = 5_000_000

type FoodPhotoTarget struct {
	Kind     string
	ID       string
	Position int
}

type FoodPhoto struct {
	Data       []byte   `json:"data"`
	Additional [][]byte `json:"additional,omitempty"`
}

func (photo FoodPhoto) Gallery() (FoodPhoto, error) {
	if len(photo.Additional) > 5 {
		return FoodPhoto{}, fmt.Errorf("%w: at most six photos are allowed", ErrInvalidJournal)
	}
	cover, err := encodeFoodJPEG(photo.Data)
	if err != nil {
		return FoodPhoto{}, err
	}
	gallery := FoodPhoto{Data: cover}
	for _, data := range photo.Additional {
		encoded, err := encodeFoodJPEG(data)
		if err != nil {
			return FoodPhoto{}, err
		}
		gallery.Additional = append(gallery.Additional, encoded)
	}
	return gallery, nil
}

func encodeFoodJPEG(data []byte) ([]byte, error) {
	if len(data) == 0 || len(data) > maxPhotoBytes {
		return nil, fmt.Errorf("%w: a photo must contain between 1 and 600000 bytes", ErrInvalidJournal)
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png") {
		return nil, fmt.Errorf("%w: upload a JPEG or PNG photo", ErrInvalidJournal)
	}
	if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 || cfg.Width*cfg.Height > 8000000 {
		return nil, fmt.Errorf("%w: the photo dimensions are too large", ErrInvalidJournal)
	}
	decoded, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("%w: the photo could not be decoded", ErrInvalidJournal)
	}
	var out bytes.Buffer
	// Re-encode the pixels so uploaded metadata never becomes part of a shared photo.
	if err := jpeg.Encode(&out, decoded, &jpeg.Options{Quality: 84}); err != nil || out.Len() > maxPhotoBytes {
		return nil, fmt.Errorf("%w: the photo is too large after conversion to JPEG", ErrInvalidJournal)
	}
	return out.Bytes(), nil
}
