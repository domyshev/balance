# BalanceXYZ web client

React 19 personal dashboard for the Go API. The application uses only same-origin `/v1` requests and relies on the API's Secure, HttpOnly session cookie. It never stores session tokens, Garmin passwords, MFA codes, challenges, OAuth data, or health API responses in browser storage.

## Development

Prerequisites: Node.js 20.19 or newer and npm. The web build uses the private
`@domyshev/assistant-chat` package from GitHub Packages. Authenticate npm with a
classic personal access token that has `read:packages` and access to the package.

```bash
cd web
npm login --scope=@domyshev --auth-type=legacy --registry=https://npm.pkg.github.com
npm ci
npm run generate:api
```

Use these commands from `web/`. Open the frontend on `http://127.0.0.1` at the assigned port.

| Role | Frontend port | Production API | Mock frontend | Mock API command and port |
| --- | ---: | --- | --- | --- |
| Human | 5000 | `yarn dev` | `yarn dev:mock` | `yarn mock` on 5005 |
| Agent | 5010 | `yarn dev:agent` | `yarn dev:mock:agent` | `yarn mock:agent` on 5015 |

Start the mock API in a separate terminal before opening the mock frontend.
Enter any valid email, such as `demo@example.test`, and select **Sign in**.
The email-only route is available through the local mock frontend. The production
API still requires a one-time email code. The mock uses one shared synthetic
dataset and clears its changes on restart. It supports activities and statistics, journal, weigh-ins,
catalog, photo attachments and help notes. Garmin and token issuance require
the real API. The assistant uses a configured Go API and shows as unavailable
in the mock frontend.

Production API mode forwards requests to `https://balance.domyshev.com`,
including actions that modify account data. The header shows the selected API.
For local Go API development, use `yarn dev:local-api` and start the API
separately on `127.0.0.1:8080`. On Macs where AirPlay Receiver uses port 5000,
free that port in System Settings before starting the human frontend.

## Verification

```bash
npm run lint
npm test
npm run test:e2e
npm run build
```

Playwright runs a separate Vite instance on port 4173 and intercepts API
requests in the browser. On a new Linux environment, install the browser and system dependencies once:

```bash
npx playwright install --with-deps chromium
```

API types in `src/api/schema.d.ts` are generated from `../docs/openapi.yaml`. Regenerate them whenever the public contract changes.

## Browser storage

`redux-persist` stores the activity type selection under `persist:health-hub:ui`.
The same selection drives the Activities chart and list. Entries prefixed with
`balance:` store each section's table or tile selection, column widths, order and
visibility, catalog scope, and weigh-in source. The Activities and Weigh-ins
charts each remember their period and panel height. Activities also remembers
the selected chart metrics. RTK Query keeps API data in memory. Logout clears
the API cache and resets the activity types after the server session is revoked.

## Production deployment

Build reproducibly from `package-lock.json`:

```bash
npm ci
npm run check
```

Serve `web/dist/` from the same HTTPS origin as the Go API. Requests to `/v1` and `/health` must be reverse-proxied to the API. The example `deploy/nginx/health-hub.conf` includes SPA fallback and conservative static-asset caching.

Grant the Balance repository's Actions workflow read access to the Assistant
Chat package, or set `ASSISTANT_PACKAGES_TOKEN` to a package read token in the
repository's Actions secrets. For a local image build from the repository root,
pass your authenticated npm configuration as a BuildKit secret.

```bash
docker build --secret id=npmrc,src="$HOME/.npmrc" .
```

## Theme status

The MUI theme uses centralized **temporary semantic defaults**. No SportApp asset catalog, approved color table, or screenshots were available in the repository or workspace, so these values are not represented as the final SportApp palette. Replace only the tokens in `src/theme.ts` after a source of truth is supplied, then rerun contrast and responsive checks.

## iPhone application

Run `npm run ios:prepare`, `npm run ios:build`, and `npm run ios:run` to prepare,
build, and launch the Capacitor app in a booted iPhone simulator. The API and
Garmin importer remain server-side. See [the iPhone guide](../docs/ios.md) for
configuration, signing, development API usage, and verification limits.
