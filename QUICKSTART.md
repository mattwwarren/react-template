# Quick Start Guide

Welcome! This is a production-ready React project with TypeScript, TanStack Query, and MSW mocks.

## Prerequisites

- Node.js 24+
- npm version pinned in `package.json`'s `packageManager` field
- Docker (optional, for containerized deployment)

## Quick Start (2 minutes)

### 1. Install Dependencies

```bash
npm install
```

### 2. Set the Backend API URL (Optional)

Vite proxies same-origin `/api` requests to `VITE_API_URL`. Preserve other
settings in the generated `.env.development.local` when changing that value.

```env
VITE_API_URL=http://localhost:8000
```

Shell `VITE_API_URL` overrides files, and `.env.development.local` has highest
file priority. Restart Vite after changing the upstream.

### 3. Start Development Server

**With MSW mocks (standalone mode):**
```bash
npm run dev:mock
# Opens http://localhost:{{ port }}
```

**Connected to real API:**
```bash
VITE_USE_MOCKS=false npm run dev
# Opens http://localhost:{{ port }}
# Requires backend at {{ api_url }}
```

MSW may be enabled by default; this command disables it and
Vite forwards browser `/api/users` as backend `/users`.

Verify the server is running by visiting http://localhost:{{ port }} in your browser.

---

## Configuration Options

All configuration is done via environment variables in `.env.*` files.

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_URL` | `{{ api_url }}` | Development proxy upstream and production API base at build time |
| `VITE_USE_MOCKS` | `false` | Enable MSW mocks |

### Environment Files

| File | Purpose |
|------|---------|
| `.env.development` | Development defaults |
| `.env.production` | Production defaults |
| `.env.development.local` | Local overrides (git-ignored) |

---

{% if auth_enabled %}
## Authentication

**Provider**: {{ auth_provider }}

Authentication is enabled with the {{ auth_provider }} provider.

### Configuration

Set these environment variables:

{% if auth_provider == 'ory' %}
```bash
VITE_ORY_SDK_URL=https://your-project.projects.oryapis.com
VITE_ORY_HOSTED_UI={{ 'true' if ory_hosted_ui else 'false' }}
```
`VITE_ORY_SDK_URL` is the public browser URL for Kratos, including any path
prefix. The default keeps Ory's hosted UI. Set `VITE_ORY_HOSTED_UI=false` to
use the local `/login` and `/registration` screens. For local screens, set
Kratos login and registration UI URLs to those same app paths, allow the app
origin with credentialed CORS, and configure the session cookie for the app's
site so browser requests can include it. The template writes your choice only to
the development env files: a production build must set `VITE_ORY_HOSTED_UI=false`
itself (for example in `.env.production`).
{% elif auth_provider == 'auth0' %}
```bash
VITE_AUTH0_DOMAIN=your-tenant.auth0.com
VITE_AUTH0_CLIENT_ID=your-client-id
VITE_AUTH0_AUDIENCE=https://your-api-identifier
```
{% elif auth_provider == 'keycloak' %}
```bash
VITE_KEYCLOAK_URL=https://your-keycloak.example.com
VITE_KEYCLOAK_REALM=your-realm
VITE_KEYCLOAK_CLIENT_ID=your-client-id
```
{% elif auth_provider == 'cognito' %}
```bash
VITE_COGNITO_REGION=us-east-1
VITE_COGNITO_USER_POOL_ID=us-east-1_xxxxxxxx
VITE_COGNITO_CLIENT_ID=your-client-id
```
{% endif %}

### Protected Routes

All routes except `/login` require authentication. The `ProtectedRoute` component handles redirects.

{% else %}
## Authentication

**Default provider**: Mock

Only the Ory SDK ships with the project. To use Auth0, Keycloak or Cognito, install its SDK first:

```bash
# Auth0
npm install @auth0/auth0-react
# Keycloak
npm install keycloak-js
# Cognito
npm install aws-amplify @aws-amplify/auth
```

Then set `VITE_AUTH_PROVIDER` (`ory`, `auth0`, `keycloak` or `cognito`) and that provider's credentials in `.env.development.local`, and restart the dev server:

```bash
VITE_AUTH_PROVIDER=ory
VITE_ORY_SDK_URL=https://your-project.projects.oryapis.com
VITE_ORY_HOSTED_UI=true
```

Use `VITE_ORY_HOSTED_UI=false` for local Kratos browser flows. Kratos must set
its login and registration UI URLs to `https://your-app.example/login` and
`https://your-app.example/registration`. Configure credentialed CORS for the
app origin and a same-site session cookie. Local forms support password login
and registration, Kratos input labels and messages, and dotted identity-trait
fields. Other methods are explained as unavailable; a complete password form
stays usable. A registration that succeeds without a session shows confirmation
and a sign-in link.

Production builds must set `VITE_ORY_HOSTED_UI=false` themselves (for example in
`.env.production`); only the development env files carry it. See the
[Ory section of the configuration guide](./CONFIGURATION-GUIDE.md) for the
one-step registration setting and the container's `ORY_SDK_ORIGIN`.

The other providers use these credential variables:

- Auth0: `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID` and, optionally, `VITE_AUTH0_AUDIENCE`
- Keycloak: `VITE_KEYCLOAK_URL`, `VITE_KEYCLOAK_REALM` and `VITE_KEYCLOAK_CLIENT_ID`
- Cognito: `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID` and `VITE_COGNITO_CLIENT_ID`

`VITE_*` values are inlined at build time, so a production build needs them when it is built. It does not read `.env.development.local`.

{% endif %}

---

{% if use_mocks %}
## Mock Data (MSW)

MSW (Mock Service Worker) provides realistic API mocks for standalone development.

### Available Mock Data

| Resource | Count | Description |
|----------|-------|-------------|
| Users | 25 | Seeded with Faker.js |
| Organizations | 10 | With member counts |
| Documents | 50 | Various file types |

### Running with Mocks

```bash
npm run dev:mock
```

All CRUD operations work against in-memory data that resets on page refresh.

### Disabling Mocks

Set `VITE_USE_MOCKS=false` in your environment or run:

```bash
npm run dev
```

{% endif %}

---

## Running Tests

```bash
# Unit tests (Vitest)
npm test

# Watch mode
npm run test:ui

# With coverage
npm run test:coverage

# E2E tests (Playwright)
npm run test:e2e
```

`scripts/ci-local.sh` is the merge gate that CI also runs. With no arguments, it keeps the full CI check order. Each invocation runs `npm ci` once, including a partial run.

Parts run in the order you pass them:

- `lint`: suppression, size, layering, import-cycle, design-token, ratchet and harness checks, then strict Biome.
- `types`: API type generation tests, snapshot drift check and `tsc -b`.
- `unit`: Vitest.
- `build`: API type checks, cold-start smoke test, Playwright server checks and production build.
- `e2e`: full Playwright suite. Add `shard N/M` immediately after `e2e` to select a shard.

Unknown parts and invalid shard fractions (including zero or `N > M`) print usage and exit 2 before dependency installation.

```bash
# Full CI gate
scripts/ci-local.sh

# Selected checks, in this order
scripts/ci-local.sh lint types unit build

# Run both halves of the Playwright suite in separate invocations
scripts/ci-local.sh e2e shard 1/2
scripts/ci-local.sh e2e shard 2/2
```

The size and import-cycle gates compare against the merge base, so they need an `origin` remote with `main` pushed.

---

## Code Quality

```bash
# Lint + format check (Biome)
npm run lint

# TypeScript type check
npm run typecheck

# Build (includes type check)
npm run build
```

---

## Type Generation

The project ships a generated API type snapshot from the bundled, backend-derived OpenAPI subset.
Builds and default checks need no backend or sibling checkout:

```bash
# Verify the snapshot against the bundled specification without changing it
npm run check:types

# Regenerate the snapshot from the bundled specification
npm run generate:types
```

To generate from a local backend export, pass its path to both commands:

```bash
OPENAPI_FILE=../specs/openapi.json npm run generate:types
OPENAPI_FILE=../specs/openapi.json npm run check:types
```

A full backend export may add schemas and API paths. If an integrated project adopts that output, use
the same `OPENAPI_FILE` for its generation and verification in development and CI. Otherwise the
bundled subset stays in use. Updating the bundled specification is a separate
maintenance operation: compare a newer backend export's wire shapes, review changes to the intended
subset, update the fixture deliberately, regenerate with the default command, and commit the fixture
and snapshot together. Generation and CI do not fetch or refresh the fixture.

---

## Docker Deployment

### Development Container

```bash
npm run docker:dev
npm run docker:run:dev
# Opens http://localhost:{{ port }}
```

### Production Build

```bash
npm run docker:prod
npm run docker:run:prod
# Opens http://localhost:8080
```

The production image:
- Serves static files via nginx
- Proxies `/api/*` to `API_URL` environment variable
- Includes health check at `/health`

### Runtime Configuration

Pass `API_URL` at container runtime:

```bash
docker run -p 8080:80 \
  -e API_URL={{ api_url }} \
  {{ project_slug }}:prod
```

---

## Available Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Start dev server (real API) |
| `npm run dev:mock` | Start dev server (MSW mocks) |
| `npm run build` | Production build |
| `npm run preview` | Preview production build |
| `npm test` | Run unit tests |
| `npm run test:e2e` | Run E2E tests |
| `npm run lint` | ESLint check |
| `npm run typecheck` | TypeScript check |
| `npm run generate:types` | Generate types from the bundled OpenAPI subset |
| `npm run check:types` | Check the generated snapshot without changing it |
| `npm run docker:prod` | Build production image |

---

## Project Structure

```
{{ project_slug }}/
├── src/
│   ├── api/                 # API client & generated types
│   │   ├── generated/       # AUTO-GENERATED (do not edit)
│   │   ├── client.ts        # Fetch wrapper
│   │   └── *.ts             # Resource-specific API functions
│   ├── components/
│   │   ├── ui/              # shadcn/ui components
│   │   ├── layout/          # Header, Sidebar, Layout
│   │   └── shared/          # Reusable components
│   ├── features/            # Feature modules (users, orgs, docs)
│   ├── hooks/               # Custom React hooks
│   ├── lib/                 # Utilities
│   └── mocks/               # MSW handlers & Faker factories
├── tests/
│   ├── unit/                # Vitest unit tests
│   └── e2e/                 # Playwright E2E tests
├── docker/
│   ├── Dockerfile           # Multi-stage build
│   └── nginx.conf           # Production static serving
└── scripts/
    └── generate-types.sh    # OpenAPI type generation
```

---

## Troubleshooting

### "Cannot find module '@/...'"

**Problem**: Path alias not resolving

**Solution**:
1. Restart TypeScript server in your IDE
2. Verify `tsconfig.json` has correct paths
3. Run `npm run typecheck` to verify

### "CORS errors when connecting to API"

**Problem**: Backend not allowing frontend origin

**Solution**:
First check DevTools for same-origin `/api/...` and Vite's prefix-stripped
upstream request. Change CORS for direct cross-origin calls only; use
`npm run dev:mock` without a backend.

### "MSW not intercepting requests"

**Problem**: Mocks not loading

**Solution**:
1. Check `VITE_USE_MOCKS=true` is set
2. Look for MSW initialization in browser console
3. Verify service worker registered in DevTools > Application

### "Type errors after generating types"

**Problem**: API types changed

**Solution**:
```bash
# Verify the generated snapshot against its selected OpenAPI file
npm run check:types

# Regenerate after reviewing an intended API contract change
npm run generate:types
```

---

## Next Steps

1. **Explore the Dashboard**: View sample data and components
2. **Read Component Docs**: Check shadcn/ui documentation
3. **Customize Theme**: Edit `tailwind.config.js` and `src/index.css`
4. **Add Features**: Create new pages in `src/features/`
5. **Connect Backend**: Set `VITE_API_URL` in `.env.development.local` and restart Vite
6. **Generate Types**: Run `npm run generate:types` separately to sync with the OpenAPI spec

---

## Additional Resources

- [React Documentation](https://react.dev/)
- [TanStack Query](https://tanstack.com/query/latest)
- [shadcn/ui Components](https://ui.shadcn.com/)
- [Tailwind CSS](https://tailwindcss.com/)
- [MSW Documentation](https://mswjs.io/)
- [Vite Guide](https://vite.dev/guide/)

---

Happy coding!
