# Configuration Guide

The development configuration comes from the saved Copier answers `port`, `api_url` and `use_mocks`.

<!-- profile:demo -->
The demo profile also uses `auth_provider` and, for `ory`, `ory_hosted_ui`.
Local Ory projects also have `ory_registration_enabled`, which defaults to
`false` so new deployments start invite-only.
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
| `VITE_ORY_HOSTED_UI` | `true` | With Ory, `false` selects local sign-in and invitation activation. Public signup requires `VITE_ORY_REGISTRATION_ENABLED=true` | <!-- demo-row -->
| `VITE_ORY_REGISTRATION_ENABLED` | `false` | Exact `true` enables public registration on local Ory screens | <!-- demo-row -->

`npm run dev` uses the saved MSW default. `npm run dev:mock` always starts MSW. `VITE_USE_MOCKS=false npm run dev` runs without MSW and uses the configured API. The production env keeps mocks off.

## Changing Answers

Change a saved answer with `copier update`, for example:

```bash
copier update --trust --data api_url=http://localhost:9000
copier update --trust --data use_mocks=false
copier update --trust --data port=5200
```

<!-- profile:demo -->
`copier update --trust --data auth_provider=ory` changes the development sign-in provider. Add `--data ory_hosted_ui=false` for the local Ory screens and `--data ory_registration_enabled=true` only when public signup is wanted.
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

The reference checkout pins the Ory SDK for its Ory tests. Generated demo
projects install `@ory/client-fetch` only when `auth_provider=ory`; generated
non-Ory projects do not acquire or bundle it. Add Ory to an existing generated
project with the exact version:

```bash
npm install --save-exact @ory/client-fetch@1.22.66
```

Regenerate and check the type-only browser SDK surface with
`npm run generate:ory-sdk-types` and `npm run check:ory-sdk-types`. Other
external SDKs remain optional. Add public settings to `.env.development.local`:

| Provider | SDK | Public configuration |
|----------|--------------|----------------------|
| Ory | `@ory/client-fetch@1.22.66` (generated only for Ory) | `VITE_ORY_SDK_URL`, `VITE_ORY_HOSTED_UI`, `VITE_ORY_REGISTRATION_ENABLED` |
| Auth0 | `@auth0/auth0-react` | `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`, optional `VITE_AUTH0_AUDIENCE` |
| Keycloak | `keycloak-js` | `VITE_KEYCLOAK_URL`, `VITE_KEYCLOAK_REALM`, `VITE_KEYCLOAK_CLIENT_ID` |
| Cognito | `aws-amplify` | `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`, optional `VITE_COGNITO_DOMAIN` |

These values are public browser configuration, not secrets. Production identity-provider setup, callback URLs, cookie policy and server-side integration must be configured separately for the deployment.

### Ory hosted and local screens

`VITE_ORY_SDK_URL` is the public browser URL for Kratos, including any path prefix. The supported target is Kratos OSS v26.2.0. With `VITE_ORY_HOSTED_UI=true` (the default) sign-in redirects to Ory's hosted UI. With `VITE_ORY_HOSTED_UI=false` the app serves `/login`, `/recovery` and `/settings`; it serves `/registration` only when `VITE_ORY_REGISTRATION_ENABLED=true`. The default is invite-only. Existing local deployments wishing to retain signup must opt in explicitly. Set Kratos UI URLs to the matching app paths, allow only trusted app origins with credentialed CORS, and configure a same-site session cookie.

Point Kratos at these app paths:

- `selfservice.flows.login.ui_url`: `<app origin>/login`
- `selfservice.flows.recovery.ui_url`: `<app origin>/recovery`
- `selfservice.flows.settings.ui_url`: `<app origin>/settings`
- `selfservice.flows.error.ui_url`: `<app origin>/error`

Kratos redirects to `/error?id=` when, for example, a disabled identity follows
a recovery link. The app shows a fixed message with a way back to `/login`; it
never reads or displays the id or the server's detail.

The operator-issued invitation handoff starts at `/recovery` with either a
code or a Kratos link. The visitor redeems it, sets a password at `/settings`,
and returns to `/login` signed out before making a fresh sign-in. Activation
stops if another tab replaces the temporary recovery session. The current sign-in and organization selection stay intact. If the password was saved, sign in with the saved password. Otherwise, open a new invitation or contact the operator. A cleanup retry checks the original session first and cannot sign out its replacement. Password setup is not replayed during cleanup retry. Invitation issuance stays in the private FastAPI #157 operator flow.

If Kratos rejects a password because the CSRF cookie changed, the app automatically requests a new password form. If that request temporarily fails, select Retry loading password form. Enter your new password again and submit it on the fresh form. The app never resubmits your password automatically. If the session has ended, is no longer privileged, or the flow has expired, ask the operator for a new invitation. Re-reading the refused settings flow cannot recover it.

The local screens support password flows, server-provided field labels and validation, and nested identity traits (text, number and checkbox). Other methods are explained as unavailable; the form is blocked only when the password step itself is incomplete. Registration without an active session ends with an account-created confirmation and a sign-in link.

For local screens also:

- Set `VITE_ORY_HOSTED_UI=false` in the production build, for example in `.env.production`. Only the development env files carry the saved answer.
- For registration compatibility use the unified password flow and the pinned
  [Kratos v26.2.0 configuration schema](https://github.com/ory/kratos/blob/v26.2.0/embedx/config.schema.json#L1297-L1309):
  `selfservice.flows.registration.style: unified`.
- With the production container, set `ORY_SDK_ORIGIN` at runtime to the Kratos origin (for example `https://auth.example.com`) when it differs from the app origin. It is added to the CSP `connect-src`; without it the browser blocks every Kratos request. Hosted mode needs it too for the session check.
- Build with the intended `VITE_API_URL`, `VITE_WS_URL`,
  `VITE_ORY_SDK_URL`, `VITE_ORY_HOSTED_UI` and
  `VITE_ORY_REGISTRATION_ENABLED` values. `VITE_API_URL` selects the HTTP base.
  In production, an absent `VITE_WS_URL` uses the page origin derived from
  `VITE_API_URL`, so the Socket.IO namespace is `/` and its transport path is
  `/ws/socket.io/`. An explicit `VITE_WS_URL` keeps precedence. The production
  nginx image forwards `/ws/socket.io/` to runtime `API_URL` as an upstream
  origin, without replacing the socket path or query. The backend must serve
  `/ws/socket.io/`; polling and WebSocket upgrades share this route. nginx
  forwards the browser `Origin`, so the backend must allow the public app origin
  for Socket.IO even through the same-origin proxy (`CORS_ALLOWED_ORIGINS` or
  `SOCKETIO_CORS_ORIGINS` for fastapi-template). The socket
  location disables nginx access logging to keep Engine.IO session IDs out of
  request logs. It also raises its nginx error log level to `crit`, because
  upstream error messages quote the session ID. The trade-off is that upstream
  errors on this route (refused, reset or timed out) are not logged by nginx;
  look for them in backend or load balancer logs. The HTTP and socket paths
  must reach the same trusted gateway. For nginx, set runtime `API_URL` and
  `ORY_SDK_ORIGIN` to the corresponding API and Kratos origins.
- If sockets use an external endpoint, set build-time `VITE_WS_URL` and allow
  that endpoint in the deployment CSP `connect-src`. The endpoint must reach
  the same trusted gateway as the HTTP path. Configure credentialed access for
  the exact app origin and redact session IDs from gateway and backend logs.
- Use HTTPS trusted origins, explicit credentialed CORS with an exact origin
  allowlist, and explicit Kratos allowed return URLs. Keep the session cookie
  host-only and narrow in `Path` where possible; a shared cookie domain trusts
  every sibling subdomain that can receive it. See [Ory cookie settings](https://www.ory.com/docs/kratos/guides/configuring-cookies).
- Set CSP `connect-src` for only the app, gateway and Kratos origins. Use a
  strict referrer policy, and redact invitation links, recovery codes,
  passwords, CSRF values, cookies, session IDs, organization UUIDs and raw
  socket frames from browser, proxy and application logs.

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
