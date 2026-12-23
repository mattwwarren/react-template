# Configuration Guide

Complete reference for all environment variables and feature configuration options.

---

## Environment Variables Quick Reference

| Variable | Type | Default | Required | Purpose |
|----------|------|---------|----------|---------|
| `VITE_API_URL` | str | http://localhost:8000 in development; `/api` in production | ❌ | Development proxy upstream and production browser API base |
| `VITE_USE_MOCKS` | bool | false | ❌ | Enable MSW mock handlers |
| `VITE_AUTH_ENABLED` | bool | false | ❌ | Enable authentication UI |
| `VITE_AUTH_PROVIDER` | str | mock | ❌ | Auth provider (mock, ory, auth0, keycloak, cognito) |
| `VITE_ORY_SDK_URL` | str | - | ⚠️ If ory | Public browser URL for Kratos, including any path prefix |
| `VITE_ORY_HOSTED_UI` | bool | true | ❌ | Keep Ory hosted UI or use local Kratos login and registration screens |
| `VITE_AUTH0_DOMAIN` | str | - | ⚠️ If auth0 | Auth0 tenant domain |
| `VITE_AUTH0_CLIENT_ID` | str | - | ⚠️ If auth0 | Auth0 application client ID |
| `VITE_KEYCLOAK_URL` | str | - | ⚠️ If keycloak | Keycloak server URL |
| `VITE_KEYCLOAK_REALM` | str | - | ⚠️ If keycloak | Keycloak realm name |
| `VITE_KEYCLOAK_CLIENT_ID` | str | - | ⚠️ If keycloak | Keycloak client ID |
| `VITE_COGNITO_USER_POOL_ID` | str | - | ⚠️ If cognito | AWS Cognito user pool ID |
| `VITE_COGNITO_CLIENT_ID` | str | - | ⚠️ If cognito | AWS Cognito app client ID |
| `VITE_COGNITO_REGION` | str | - | ⚠️ If cognito | AWS region |

---

## Development Configuration

### API Request Path and Overrides

The browser sends same-origin requests such as `GET /api/users?page=1&size=10`.
Vite removes `/api` and forwards the request to absolute HTTP(S) `VITE_API_URL`;
missing or invalid development targets stop startup with a clear error.

Precedence is `.env` < `.env.local` < `.env.development` <
`.env.development.local` < shell `VITE_API_URL`. Edit only the URL in the
local file, preserve other values, and restart Vite.

### Mock Mode (No Backend Required)

MSW intercepts the same same-origin `/api/...` request before Vite proxies it.
Run the frontend standalone with mocks:

```bash
# Explicitly start with mocks; requests use same-origin /api and MSW handles them
npm run dev:mock
```

**Behavior**:
- All API calls intercepted by MSW handlers
- Faker.js generates deterministic test data (seed: 12345)
- Full CRUD operations supported (mutable mock state)
- No backend needed

**When to use**:
- Frontend-only development
- UI prototyping
- Integration testing
- Demo environments

---

### Connected Mode (Real API)

Connect to a running FastAPI backend:

```bash
VITE_USE_MOCKS=false npm run dev
```

**Prerequisites**:
- FastAPI backend running at the configured URL
- Types generated from shared OpenAPI spec

---

## Authentication Configuration

Choose an authentication provider or use mock auth for development.
For cache cleanup after logout succeeds, see [session query cleanup in the auth
architecture](ARCHITECTURE.md#session-query-cache-cleanup-on-logout).

### Option 1: Mock Auth (Development Only)

For local development without real authentication:

```bash
# .env.development
VITE_AUTH_ENABLED=true
VITE_AUTH_PROVIDER=mock
```

**Behavior**:
- Auto-logged in as test user
- No login/logout UI needed
- Useful for testing protected routes

---

### Option 2: Ory

Ory is an open-source identity platform, recommended for multi-tenant SaaS.

```bash
# .env.production
VITE_AUTH_ENABLED=true
VITE_AUTH_PROVIDER=ory
VITE_ORY_SDK_URL=https://your-kratos-instance.example
VITE_ORY_HOSTED_UI=true
```

**Prerequisites**:
1. Create Ory project at https://console.ory.sh
2. Configure allowed redirect URIs
3. Set `VITE_ORY_SDK_URL` to the public browser URL for Kratos.

Set `VITE_ORY_HOSTED_UI=false` to use local `/login` and `/registration`
routes. Set Kratos login and registration UI URLs to the matching app paths,
allow the app origin with credentialed CORS, and configure a same-site session
cookie. Local screens support password flows, server-provided field labels and
validation, and nested identity traits (text, number and checkbox). Other
methods are explained as unavailable; the form is blocked only when the password
step itself is incomplete. Registration without an active session ends with
account-created confirmation and a sign-in link.

For local screens also:

- Set `VITE_ORY_HOSTED_UI=false` in the production build (for example in
  `.env.production`). Only the development env files carry the template answer.
- Use one-step registration. Kratos 1.3 asks for the profile first by default,
  which these screens do not support. On 1.3 set
  `selfservice.flows.registration.enable_legacy_one_step: true`; for other
  versions see the Kratos registration configuration.
- With the production container, set `ORY_SDK_ORIGIN` at runtime to the Kratos
  origin (for example `https://auth.example.com`) when it differs from the app
  origin. It is added to the CSP `connect-src`; without it the browser blocks
  every Kratos request. Hosted mode needs it too for the session check.

To use the Ory mock with `npm run dev:mock`, set these three values (for example
in `.env.development.local`):

```bash
VITE_AUTH_PROVIDER=ory
VITE_ORY_HOSTED_UI=false
VITE_ORY_SDK_URL=/api/__ory
```

The mock handlers answer under `/__ory` on the development API base `/api`, so
any other SDK URL is not mocked. The Ory mock accepts any credentials except the
password `wrong-password` (rejected sign-in) and the email `taken@example.test`
(rejected registration).

---

### Option 3: Auth0

Auth0 is a cloud identity provider with easy setup.

```bash
# .env.production
VITE_AUTH_ENABLED=true
VITE_AUTH_PROVIDER=auth0
VITE_AUTH0_DOMAIN=your-tenant.auth0.com
VITE_AUTH0_CLIENT_ID=your-client-id
```

**Prerequisites**:
1. Create Auth0 application (Single Page Application type)
2. Configure Allowed Callback URLs
3. Configure Allowed Logout URLs
4. Configure Allowed Web Origins

---

### Option 4: Keycloak

Keycloak is an open-source identity provider, good for self-hosted deployments.

```bash
# .env.production
VITE_AUTH_ENABLED=true
VITE_AUTH_PROVIDER=keycloak
VITE_KEYCLOAK_URL=https://keycloak.example.com
VITE_KEYCLOAK_REALM=your-realm
VITE_KEYCLOAK_CLIENT_ID=your-client-id
```

---

### Option 5: AWS Cognito

AWS Cognito integrates well with AWS-hosted applications.

```bash
# .env.production
VITE_AUTH_ENABLED=true
VITE_AUTH_PROVIDER=cognito
VITE_COGNITO_USER_POOL_ID=us-east-1_xxxxx
VITE_COGNITO_CLIENT_ID=your-app-client-id
VITE_COGNITO_REGION=us-east-1
```

---

## Production Configuration

```bash
# .env.production
VITE_USE_MOCKS=false
VITE_API_URL=/api
VITE_AUTH_ENABLED=true
VITE_AUTH_PROVIDER=ory
VITE_ORY_SDK_URL=https://your-kratos-instance.example
VITE_ORY_HOSTED_UI=true
```

Production `/api` resolves to an absolute browser-origin URL; explicit
`https://api.example.com/v1/` retains its path. Nginx runtime `API_URL` selects the upstream behind `/api`.

---

## Docker Configuration

### Development Image

```bash
# Uses development server with hot reload
npm run docker:dev
```

### Production Image

```bash
# Static nginx build (no Node.js runtime)
npm run docker:prod
```

`VITE_*` client settings are baked into static assets at `npm run build` time.
The shipped nginx configuration keeps the browser base at `/api` and reads
`API_URL` when the container starts, so the backend upstream can change
without rebuilding the frontend.

---

## DevSpace Configuration

DevSpace supports both standalone frontend and full-stack development.

### Frontend-Only Development

```bash
cd react-template
devspace dev
```

Uses the local `devspace.yaml` to deploy just the frontend to k3d cluster.

### Full-Stack Development

```bash
cd ..  # workspace root
devspace dev
```

Uses workspace-level `devspace.yaml` to deploy both frontend and backend together.

---

## Related Files

- [CLAUDE.md](CLAUDE.md) - Development patterns and conventions
- [AGENTS.md](AGENTS.md) - Quick reference for Claude agents
- [TESTING_GUIDE.md](TESTING_GUIDE.md) - Testing patterns
