# Quick Start

React 19, TypeScript and Vite project generated with the `{{ profile }}` profile.

## Install and Run

```bash
npm install
npm run dev
```

Open `http://localhost:{{ port }}`. `npm run dev` uses the saved `use_mocks` answer. Run `npm run dev:mock` to start MSW explicitly.

## Runtime Configuration

The generated environment uses `VITE_API_URL={{ api_url }}` and `VITE_USE_MOCKS={{ 'true' if use_mocks else 'false' }}`. Vite proxies same-origin `/api` requests to that API URL. Set `VITE_USE_MOCKS=false` to use the configured backend for a run.

{% if profile == 'minimal' %}
## Minimal Home Page

The app opens directly at `/` with a single main landmark and a heading named `{{ project_name }}`. It needs no sign-in or backend and sends no data requests. MSW starts with an empty handler list only when selected.

The profile keeps React, TypeScript, Vite, design tokens, shadcn/ui, error handling, query/router infrastructure, the development proxy, offline type generation and the full quality harness. It omits demo CRUD, authentication, realtime and deployment files.

## Tests

```bash
npm test
npm run test:e2e
npm run build
CI=1 scripts/ci-local.sh
```

The E2E suite checks the public home across desktop and phone widths and light and dark color schemes. The separate generated boot probe exercises plain `npm run dev` with the saved mock setting.
{% else %}
## Protected Demo

The demo includes the dashboard, login and callback, user, organization, membership and document flows, realtime, seeded MSW handlers, Docker and DevSpace. Demo routes stay protected whether MSW is on or off.

`auth_provider` defaults to `mock`. The external choices `ory`, `auth0`, `keycloak` and `cognito` choose their own sign-in UI and need an optional SDK and public configuration. See [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md). Production authentication is configured separately.

## Tests and Deployment

```bash
npm test
npm run test:e2e
npm run build
CI=1 scripts/ci-local.sh
npm run docker:prod
```

The ordinary Playwright suite uses deterministic mock sign-in and seeded MSW independently from the selected development provider. Docker and DevSpace deployment details are in [INSTANCES.md](INSTANCES.md).
{% endif %}
