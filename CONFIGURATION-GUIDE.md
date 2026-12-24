# Configuration Guide

The development configuration comes from the saved Copier answers `port`, `api_url` and `use_mocks`.

<!-- profile:demo -->
The demo profile also uses `auth_provider`.
<!-- profile:end -->

Do not put credentials in Copier answers or committed env files.

## Development Environment

Vite loads environment files in this order, with higher entries taking precedence:

1. Shell variables supplied to the command
2. `.env.development.local`
3. `.env.development`
4. `.env.local`
5. `.env`

Use `.env.development.local` for machine-specific values. `_post_copy.py` creates it only when absent and never overwrites a local file. Restart Vite after changing environment values.

| Variable | Default | Purpose |
|----------|------------------------------|---------|
| `VITE_API_URL` | `http://localhost:8000` | Development API target for the same-origin `/api` proxy |
| `VITE_USE_MOCKS` | `true` | Start the MSW worker during plain `npm run dev` |
| `VITE_WS_URL` | `http://localhost:8000` | Realtime websocket endpoint | <!-- demo-row -->
| `VITE_AUTH_PROVIDER` | `mock` | Selects the demo's development sign-in provider | <!-- demo-row -->

`npm run dev` uses the saved MSW default. `npm run dev:mock` always starts MSW. `VITE_USE_MOCKS=false npm run dev` runs without MSW and uses the configured API. The production env keeps mocks off.

## Changing Answers

Change a saved answer with `copier update`, for example:

```bash
copier update --trust --data api_url=http://localhost:9000
copier update --trust --data use_mocks=false
copier update --trust --data port=5200
```

<!-- profile:demo -->
`copier update --trust --data auth_provider=ory` changes the development sign-in provider.
<!-- profile:end -->

An update rewrites `.env.development` and `.env.example` but never `.env.development.local`, which was created from the first `.env.example` and takes precedence. After changing an answer, edit or remove the matching `VITE_*` keys in `.env.development.local`, or the app keeps the old value.

Projects created before profiles existed update to `profile=demo`. The retired `auth_enabled` answer is dropped, a saved external `auth_provider` is kept, and a missing or `none` provider becomes `mock`.

<!-- profile:demo -->
Switching from `demo` to `minimal` (`copier update --trust --data profile=minimal`) deletes the demo and deployment files, including ones you edited. Commit first and review `git status` for deletions.
<!-- profile:end -->

## API Proxy

Browser code calls same-origin `/api/...`. Vite removes `/api` and proxies the request to `VITE_API_URL`. For a local backend:

```env
VITE_API_URL=http://localhost:8000
VITE_USE_MOCKS=false
```

Set the same values in the shell for a one-command override:

```bash
VITE_API_URL=http://localhost:8000 VITE_USE_MOCKS=false npm run dev
```

<!-- profile:demo -->
## Demo Sign-in Provider

The default `auth_provider=mock` displays the local email sign-in form and keeps every demo route protected. Selecting an external provider changes the provider directly; there is no `auth_enabled` switch. Turning MSW off does not make demo routes public.

The external SDKs are optional dependencies and are not installed by default. Install the SDK for the selected provider, then add its public settings to `.env.development.local`:

| Provider | Optional SDK | Public configuration |
|----------|--------------|----------------------|
| Ory | `@ory/client-fetch` | `VITE_ORY_SDK_URL` |
| Auth0 | `@auth0/auth0-react` | `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`, optional `VITE_AUTH0_AUDIENCE` |
| Keycloak | `keycloak-js` | `VITE_KEYCLOAK_URL`, `VITE_KEYCLOAK_REALM`, `VITE_KEYCLOAK_CLIENT_ID` |
| Cognito | `aws-amplify` | `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`, optional `VITE_COGNITO_DOMAIN` |

These values are public browser configuration, not secrets. Production identity-provider setup, callback URLs, cookie policy and server-side integration must be configured separately for the deployment.

## Production

`npm run build` uses `.env.production`, which keeps MSW disabled. The Docker production image serves static assets through nginx on port 8080 and can proxy `/api` to runtime `API_URL`. The Copier `auth_provider` answer only selects development sign-in; it does not configure production authentication.
<!-- profile:minimal
## Minimal Profile

The minimal profile opens a public home page without sign-in or backend requests. MSW is present with an empty handler list and starts only when `VITE_USE_MOCKS=true`. Add project handlers under `src/mocks/handlers/` when the project needs them.

Minimal does not include auth provider modules, realtime sockets, CRUD handlers, Docker or DevSpace.
-->
<!-- profile:end -->

## Type Generation

The project includes an offline OpenAPI snapshot. Run `npm run check:types` to verify it and `npm run generate:types` to regenerate from the bundled specification. For a local export, set the same `OPENAPI_FILE` for both commands and review the schema change before updating the tracked snapshot.
