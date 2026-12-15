# Personal API tokens

Sign in and open **Menu → API tokens**. Give the token a name, select its
permissions and expiration, and copy it when it appears. The API returns the
credential at creation and stores only its hash. The same panel lists tokens
and lets you revoke them. Token management requires a browser session.

| Permission | Access |
|---|---|
| `read` | Read your profile, activities, daily health, help notes, food catalog, meals, food pauses, and weigh-ins. |
| `journal:write` | Create, replace, or delete entries in your food catalog, meals, and food pauses, and create or delete your weigh-ins or edit their comments. |
| `weigh_ins:ingest` | Submit scale events to the dedicated Home Assistant endpoint. |

Select both `read` and `journal:write` for a client that looks up catalog items
and records meals. A client that sends a meal with inline items can use
`journal:write` alone. Tokens do not grant access to Garmin connection or
sync controls. Requests are scoped to the token owner's account.

## Record a meal

```bash
curl --fail-with-body --request POST "${APP_URL}/v1/meals" \
  --header "Authorization: Bearer ${BALANCE_API_TOKEN}" \
  --header 'Content-Type: application/json' \
  --data '{
    "eatenAt": "2026-12-15T12:30:00+01:00",
    "name": "Lunch",
    "items": [{
      "food": {"name": "Carrot", "energy": {"amount": 100, "unit": "g", "kcal": 41}},
      "quantity": {"amount": 80, "unit": "g"}
    }]
  }'
```

Use your deployment URL for `APP_URL` and load `BALANCE_API_TOKEN` from your
integration's secret store. The response includes the recorded portions and
calorie totals. See the [API contract](openapi.yaml) for all supported actions.
