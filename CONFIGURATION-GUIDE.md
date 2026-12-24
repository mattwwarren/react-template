# Configuration Guide

The development configuration comes from the saved Copier answers `port`, `api_url` and `use_mocks`.

<!-- profile:demo -->
The demo profile also uses `auth_provider` and, for `ory`, `ory_hosted_ui`.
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
| `VITE_ORY_HOSTED_UI` | `true` | With Ory, `false` selects the local login and registration screens | <!-- demo-row -->

`npm run dev` uses the saved MSW default. `npm run dev:mock` always starts MSW. `VITE_USE_MOCKS=false npm run dev` runs without MSW and uses the configured API. The production env keeps mocks off.

## Changing Answers

Change a saved answer with `copier update`, for example:

```bash
copier update --trust --data api_url=http://localhost:9000
copier update --trust --data use_mocks=false
copier update --trust --data port=5200
```

<!-- profile:demo -->
`copier update --trust --data auth_provider=ory` changes the development sign-in provider. Add `--data ory_hosted_ui=false` for the local Ory screens.
<!-- profile:end -->

An update rewrites `.env.development` and `.env.example` but never `.env.development.local`, which was created from the first `.env.example` and takes precedence. After changing an answer, edit or remove the matching `VITE_*` keys in `.env.development.local`, or the app keeps the old value.

Projects created before profiles existed update to `profile=demo`. The retired `auth_enabled` answer is dropped, a saved external `auth_provider` is kept, and a missing or `none` provider becomes `mock`.

<!-- profile:demo -->
Switching from `demo` to `minimal` (`copier update --trust --data profile=minimal`) deletes the demo and deployment files, including ones you edited. Commit first and review `git status` for deletions.
<!-- profile:end -->

Switching from `minimal` to `demo` (`copier update --trust --data profile=demo`) fails the size budget and import cycle gates in `scripts/ci-local.sh` and CI. The update adds demo's recorded entries to `scripts/size-budget.json` and `scripts/import-cycles.json`, and both gates reject entries that are not present at the merge base with `origin/main`. Instead, generate a new `demo` project and move your own code into it.

## API Proxy

Browser code calls same-origin `/api/...`. Vite removes `/api` and proxies the
request to `VITE_API_URL`; when that variable is absent or empty, the
development proxy uses port `8000` on `localhost`. A nonempty target must be an
absolute HTTP(S) URL.
<!-- profile:demo -->

The production HTTP client keeps `/api` on the deployed app origin when its
build URL is absent or empty, and nginx sends that route to runtime `API_URL`.
<!-- profile:end -->

For a local backend:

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

The Ory SDK (`@ory/client-fetch`) is a regular dependency. The other external SDKs are optional and are not installed by default. Install the SDK for the selected provider when needed, then add its public settings to `.env.development.local`:

| Provider | SDK | Public configuration |
|----------|--------------|----------------------|
| Ory | `@ory/client-fetch` (installed) | `VITE_ORY_SDK_URL`, `VITE_ORY_HOSTED_UI` |
| Auth0 | `@auth0/auth0-react` | `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`, optional `VITE_AUTH0_AUDIENCE` |
| Keycloak | `keycloak-js` | `VITE_KEYCLOAK_URL`, `VITE_KEYCLOAK_REALM`, `VITE_KEYCLOAK_CLIENT_ID` |
| Cognito | `aws-amplify` | `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`, optional `VITE_COGNITO_DOMAIN` |

These values are public browser configuration, not secrets. Production identity-provider setup, callback URLs, cookie policy and server-side integration must be configured separately for the deployment.

### Ory hosted and local screens

`VITE_ORY_SDK_URL` is the public browser URL for Kratos, including any path prefix. With `VITE_ORY_HOSTED_UI=true` (the default) sign-in redirects to Ory's hosted UI. With `VITE_ORY_HOSTED_UI=false` the app serves local `/login` and `/registration` screens. Set the Kratos login and registration UI URLs to the matching app paths, allow the app origin with credentialed CORS, and configure a same-site session cookie.

The local screens support password flows, server-provided field labels and validation, and nested identity traits (text, number and checkbox). Other methods are explained as unavailable; the form is blocked only when the password step itself is incomplete. Registration without an active session ends with an account-created confirmation and a sign-in link.

For local screens also:

- Set `VITE_ORY_HOSTED_UI=false` in the production build, for example in `.env.production`. Only the development env files carry the saved answer.
- Use one-step registration. Kratos 1.3 asks for the profile first by default, which these screens do not support. On 1.3 set `selfservice.flows.registration.enable_legacy_one_step: true`; for other versions see the Kratos registration configuration.
- With the production container, set `ORY_SDK_ORIGIN` at runtime to the Kratos origin (for example `https://auth.example.com`) when it differs from the app origin. It is added to the CSP `connect-src`; without it the browser blocks every Kratos request. Hosted mode needs it too for the session check.

To use the Ory mock with `npm run dev:mock`, set these values in `.env.development.local`:

```bash
VITE_AUTH_PROVIDER=ory
VITE_ORY_HOSTED_UI=false
VITE_ORY_SDK_URL=/api/__ory
```

The mock handlers answer under `/__ory` on the development API base `/api`, so no other SDK URL is mocked. The Ory mock accepts any credentials except the password `wrong-password` (rejected sign-in) and the email `taken@example.test` (rejected registration).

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
