# Quick Start

React 19, TypeScript and Vite project.

## Install and Run

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. `npm run dev` uses the saved `use_mocks` answer. Run `npm run dev:mock` to start MSW explicitly.

## Runtime Configuration

The environment uses `VITE_API_URL=http://localhost:8000` and `VITE_USE_MOCKS=true`. Vite proxies same-origin `/api` requests to that API URL. Set `VITE_USE_MOCKS=false` to use the configured backend for a run.

<!-- profile:demo -->
## Protected Demo

The demo includes the dashboard, login and callback, user, organization, membership and document flows, realtime, seeded MSW handlers, Docker and DevSpace. Demo routes stay protected whether MSW is on or off.

`auth_provider` defaults to `mock`. The external choices `ory`, `auth0`, `keycloak` and `cognito` choose their own sign-in UI and need public configuration. Generated Ory projects install exactly `@ory/client-fetch@1.22.66`; other generated profiles do not install it. Ory uses its hosted UI unless `ory_hosted_ui=false` selects the local login, recovery and settings screens. Public registration is off unless `ory_registration_enabled=true`. See [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md). Production authentication is configured separately.

For local invite-only Ory, the operator-issued code or link opens `/recovery`;
the visitor sets a password on `/settings` and then signs in at `/login`.
Activation ends its temporary recovery session before returning to sign-in.
If another tab replaces that session, the screen stops and preserves the new
sign-in and organization choice. Cleanup retry cannot replay the password or
sign out that replacement. Existing deployments that need signup must opt in
explicitly.

## Tests and Deployment

```bash
npm test
npm run test:e2e
npm run build
CI=1 scripts/ci-local.sh
npm run docker:prod
```

The ordinary Playwright suite uses deterministic mock sign-in and seeded MSW independently from the selected development provider. Docker and DevSpace deployment details are in [INSTANCES.md](INSTANCES.md).
<!-- profile:minimal
## Minimal Home Page

The app opens directly at `/` with a single main landmark and a heading named `React Template`. It needs no sign-in or backend and sends no data requests. MSW starts with an empty handler list only when selected.

The profile keeps React, TypeScript, Vite, design tokens, shadcn/ui, error handling, query/router infrastructure, the development proxy, offline type generation and the full quality harness. It omits demo CRUD, authentication, realtime and deployment files.

## Tests

```bash
npm test
npm run test:e2e
npm run build
CI=1 scripts/ci-local.sh
```

The E2E suite checks the public home across desktop and phone widths and light and dark color schemes.
-->
<!-- profile:end -->
