# Food and weigh-in journal

The Go API stores catalog entries, recipes, meals, food pauses, and weigh-ins in PostgreSQL.
Browser routes use the session cookie and require an allowed origin for writes.
External clients can use [personal API tokens](api-tokens.md).
See [OpenAPI](openapi.yaml) for request and response schemas.

## Food catalog and meals

- `/v1/food-catalog` lists and creates catalog entries. Use `q` to search by name.
  The `scope` filter accepts `all` (default), `shared`, or `mine`; it matches
  shared entries, owned entries, or their union as specified before pagination.
  An entry is private by default. Setting `shared` makes it readable by all
  authenticated users. Only the owner can replace or delete it.
- A simple item can be an individual ingredient or a packaged product with a
  known calorie basis. A recipe instead has ingredients and a finished yield.
  An ingredient can reference a simple catalog entry or contain its own inline
  name and energy. Inline ingredients are saved only within the recipe.
- `/v1/meals` lists and creates personal meals. A meal item takes either a
  catalog ID or an inline food. An inline food can itself be a recipe.
  The catalog and meal record routes accept `GET`, `PUT`, and `DELETE` by ID.
  `PUT` replaces the record and uses the catalog values available at that time
  for any IDs supplied in the request.
- Saved portions retain the food name, calorie basis, and any recipe ingredients
  as they were at the time of saving. Catalog changes and deletion leave those
  records intact. A shared recipe includes ingredient values in its snapshot.
  It omits the IDs of private catalog items.
- Energy can be based on grams, milliliters, pieces, or servings. The recorded
  quantity uses the same unit as the energy basis or the finished recipe yield.
  A recipe is counted once, scaled to the amount eaten. The API returns
  `calories.knownKcal` and `calories.complete`, so clients can distinguish a
  subtotal from a complete total.

For example, a soup recipe with a yield of 1,000 g can use a catalog carrot and
a one-time portion of homemade stock:

```json
{
  "name": "Vegetable soup",
  "shared": false,
  "recipe": {
    "yield": { "amount": 1000, "unit": "g" },
    "ingredients": [
      {
        "catalogItemId": "c1bdf4ab-1958-4b49-9fc9-a4eee36f327b",
        "quantity": { "amount": 200, "unit": "g" }
      },
      {
        "food": {
          "name": "Homemade stock",
          "energy": { "amount": 100, "unit": "ml", "kcal": 25 }
        },
        "quantity": { "amount": 500, "unit": "ml" }
      }
    ]
  }
}
```

Meals and weigh-ins can be filtered with an inclusive `from` and exclusive
`before` RFC 3339 timestamp. To read a local calendar day, pass the timestamps
for the start of that day and the next day in the relevant time zone. List
routes support `limit` and `offset` and return an `items` array.

## Product details

Food catalog entries can include `details` with `nutrientsPer100g`,
`ingredients`, and `additives`. Each nutrient has a name, amount, and unit
(`g`, `mg`, `µg`, `IU`, or `kcal`). Set `lessThan` when a label gives an
upper bound. Amounts are for 100 g of product.

Owners can update these fields independently via
`PUT /v1/food-catalog/{id}/details`. Send an empty object to clear the
details. Replacing a catalog entry without a `details` field preserves its
existing details.

## Food photos

Attach photos with `PUT` to these record routes:

- `/v1/food-catalog/{id}/photo` for a dish or ingredient in the catalog.
- `/v1/food-catalog/{id}/ingredients/{position}/photo` for an ingredient in a recipe.
- `/v1/meals/{id}/photo` for a meal.
- `/v1/meals/{id}/items/{position}/photo` for a portion in a meal.

Positions start at zero. Send the cover as `data` and up to five more photos in
`additional`. Each field contains Base64 JPEG or PNG bytes of at most 600,000
bytes. The server stores JPEG pixels with the original metadata removed.
`PUT` replaces the gallery, `GET` returns the cover and additional JPEGs, and
`DELETE` clears the gallery.
A shared catalog entry and its ingredient photos are visible to signed-in
users. Meal photos are private, and only owners can replace or remove photos.
Token clients use `read` to fetch photos and `journal:write` to change them.

## Food pauses

Use `POST /v1/food-pauses` to record a completed interval or start an open pause.
Send RFC 3339 timestamps and include an IANA time zone for display. To start
an open pause, omit `endedAt`. An account may have one open pause at a time.
To finish it, send both instants with `PUT /v1/food-pauses/{id}`.
The end must be strictly after the start. The API returns both timestamps
in UTC and preserves the zone. Supply the offset that applies to each endpoint
when entering local times across a daylight saving transition.

```bash
curl --fail-with-body --request POST "${APP_URL}/v1/food-pauses" \
  --header "Authorization: Bearer ${BALANCE_API_TOKEN}" \
  --header 'Content-Type: application/json' \
  --data '{
    "startedAt": "2026-12-14T20:30:00+01:00",
    "endedAt": "2026-12-15T08:30:00+01:00",
    "timeZone": "Europe/Madrid"
  }'
```

`GET /v1/food-pauses` lists your intervals by start time, newest first. Use
`limit`, `offset`, inclusive `from`, and exclusive `before` to page and filter by
start time. Use `GET`, `PUT`, or `DELETE` on `/v1/food-pauses/{id}` for an
individual record. Browser sessions and personal API tokens both work. Tokens
need `read` for reads and `journal:write` for writes.

## Weigh-ins and Home Assistant

`/v1/weigh-ins` lists and creates personal weigh-ins. Individual records can be
retrieved or deleted by ID. Filter the list with `source=manual` or
`source=home_assistant`. For manual entries, set weight and measurement time
with `PUT /v1/weigh-ins/{id}/measurement` and the fields `measuredAt` and
`weightKg`. A weigh-in includes a measurement time and weight
in kilograms. Body composition, impedance, and a plain-text `comment` of up
to 4,000 characters are optional. Comments can contain line breaks.

Set or clear a comment on any personal weigh-in with
`PUT /v1/weigh-ins/{id}/comment` and a JSON body such as
`{"comment":"After breakfast"}`. An empty string clears the comment.
The measurement and composition are preserved. Personal tokens need
`journal:write` to create a weigh-in or edit its comment and `read` to retrieve it.

Create a personal API token with the `weigh_ins:ingest` permission and store it
in Home Assistant's secret configuration. The ingestion route records events
for the account that created the token.

### Automatic export from Home Assistant

Install the [Balance package](../deploy/home-assistant/balance_weigh_ins.yaml)
in your Home Assistant configuration. Use
[Home Assistant packages](https://www.home-assistant.io/docs/configuration/packages/)
to load it, then add these entries to Home Assistant's `secrets.yaml`:

```yaml
balance_weigh_ins_url: "https://balance.example/v1/integrations/home-assistant/weigh-ins"
balance_weigh_ins_authorization: "Bearer <token with weigh_ins:ingest>"
balance_weight_entity: "sensor.your_stable_weight_in_kg"
```

Set the entity to the completed weight sensor for the person who owns the
Balance token. For a shared scale, use a sensor that only reports that person's
measurements. The package uses state changes, so identical consecutive weighs
can only be sent if Home Assistant emits a distinct measurement state. Verify
the sensor and unit in Developer Tools, check the configuration, then reload
the automations and REST commands or restart Home Assistant. Take a new
measurement and check **Weigh-ins → Home Assistant** and the automation trace.
The open Weigh-ins section refreshes every 30 seconds.

### Ingestion API

After a completed measurement, Home Assistant can send a JSON
`POST /v1/integrations/home-assistant/weigh-ins` with
`Authorization: Bearer <token>` and `Content-Type: application/json`.
Send the time of the measurement and reuse the same event ID on retries.

```json
{
  "measuredAt": "2026-12-14T07:10:00+01:00",
  "sourceEventId": "bathroom-scale:2026-12-14T06:10:00Z",
  "weightKg": 71.2,
  "composition": { "impedanceOhm": 540, "bodyFatPercent": 19 }
}
```

A new event returns `201`. A retry of a saved event returns `200` with the
saved record. Repeated events preserve any comment already recorded or edited.
Include only the composition values available for this measurement in Home Assistant.
