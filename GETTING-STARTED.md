# Getting Started with React

Set up and run the generated frontend. Projects use Node.js 24 and the npm version pinned in `package.json`'s `packageManager` field.

## Quick Start

<!-- template-only:start -->

Generate from the published Copier branch or create a local staged source first:

```bash
# Published template
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-app \
  --data project_name="My App"

# Local staging
./scripts/templatize.sh
copier copy .templatized my-app --trust --data project_name="My App"
```

Choose `profile=minimal` for the public home page. The default `profile=demo` includes the protected example application and deployment files.

<!-- template-only:end -->

## Install and Run

```bash
npm install
npx playwright install --with-deps
CI=1 scripts/ci-local.sh
npm run dev
```

Open `http://localhost:5173`. Plain `npm run dev` respects the saved `use_mocks` answer. `npm run dev:mock` is an explicit MSW override. For a backend, set `VITE_API_URL` and `VITE_USE_MOCKS=false`; see [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md).

<!-- profile:demo -->
This demo profile keeps its example routes protected. The `auth_provider` answer chooses the development sign-in provider directly; `mock` is the default. `auth_enabled` is not a supported answer. Turning MSW off never makes demo routes public.

## Development Workflow

### Seeded MSW development

`npm run dev` starts seeded handlers when `use_mocks=true`. `npm run dev:mock` always starts them, regardless of the saved answer.

### Connected API development

Set `VITE_API_URL` in `.env.development.local` or in the shell and disable MSW for that run:

```bash
VITE_API_URL=http://localhost:8000 VITE_USE_MOCKS=false npm run dev
```

Browser requests use same-origin `/api/...`; Vite strips the prefix before proxying. Keep local overrides in `.env.development.local` so template updates preserve them.

### Sign-in provider

The demo defaults to mock sign-in. Choices `ory`, `auth0`, `keycloak` and `cognito` select their own sign-in UI and require public configuration. Generated Ory projects install `@ory/client-fetch@1.22.66`; other generated profiles leave it out. For Ory, `ory_hosted_ui=false` selects local login, recovery and settings screens. Registration stays hidden unless `ory_registration_enabled=true`. See [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md). Production authentication requires separate configuration.

With local Ory, the operator sends an invitation handoff. Open `/recovery` to
enter its code or follow the issued link, set a password on `/settings`, then
sign in at `/login`. Activation returns to login only after its temporary
recovery session ends. If another tab replaces that session, activation stops
and leaves the current sign-in and organization selection alone. A cleanup
retry checks that the original session is still current; it never repeats the
password update or signs out a replacement. Keep signup disabled for
invite-only deployments. An existing deployment that needs public signup must
opt in explicitly.

### Deployment

The demo includes Docker and DevSpace. See [INSTANCES.md](INSTANCES.md) for deployment and template update guidance.
<!-- profile:minimal
This minimal profile opens a public home page with no sign-in, redirects, demo data requests or socket connection. MSW starts with no handlers when `use_mocks=true`; add handlers under `src/mocks/handlers/` as needed. No backend is required to view the page.

The project keeps React, TypeScript, Vite, design tokens, shadcn/ui, error handling, query/router infrastructure, the development proxy, offline API types and the full quality harness. It omits demo CRUD, authentication and deployment files.

## Development Workflow

Use `npm run dev` for the selected MSW default, or set `VITE_USE_MOCKS=false` for a backend. The app proxies same-origin `/api` requests to `VITE_API_URL` and does not make requests on its own.

-->
<!-- profile:end -->

## Available Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Start Vite on the configured port with the saved MSW default |
| `npm run dev:mock` | Start Vite with MSW explicitly enabled |
| `npm run build` | Create a production build |
| `npm run preview` | Preview the production build |
| `npm test` | Run Vitest unit tests |
| `npm run test:e2e` | Run the ordinary mock-backed Playwright suite |
| `npm run lint` | Run Biome |
| `npm run generate:types` | Generate types from the bundled OpenAPI subset |
| `npm run check:types` | Verify the API snapshot without changing it |
| `npm run generate:ory-sdk-types` | Refresh the Ory SDK 1.22.66 type-only snapshot | <!-- demo-row -->
| `npm run check:ory-sdk-types` | Check the Ory SDK snapshot and consumer contract | <!-- demo-row -->
| `npm run test:integration` | Run backend integration tests against DevSpace | <!-- demo-row -->
| `npm run docker:dev` | Build the development image | <!-- demo-row -->
| `npm run docker:prod` | Build the production image | <!-- demo-row -->

## API Type Generation

The bundled API schema snapshot makes `npm run build` and `npm run check:types` work offline:

```bash
npm run check:types
npm run generate:types
```

For a project using a local backend export, pass the same `OPENAPI_FILE` to generation and checking. Review schema changes before replacing the bundled fixture or snapshot.

<!-- profile:demo -->
## Project Structure

The demo includes `src/auth/`, `src/features/`, `src/realtime/`, API clients, query hooks, mutable MSW resource handlers and Faker factories. The full directory map is in [ARCHITECTURE.md](ARCHITECTURE.md).

## DevSpace and Docker

Use `devspace dev` for the Kubernetes development stack. Docker's development target follows the configured port; the production image serves nginx on port 8080 and keeps `/api` configurable at runtime.
<!-- profile:minimal
## Project Structure

Minimal keeps `src/main.tsx`, `src/App.tsx`, tokens and UI components, `ErrorBoundary`, the generated API snapshot, shared utilities, and empty MSW handlers. It contains no auth, feature, socket, CRUD or deployment modules.
-->
<!-- profile:end -->

## Testing

<!-- profile:demo -->
`npm run test:e2e` uses deterministic mock auth and MSW. It does not test the saved plain `npm run dev` settings. The full CI gate runs unit coverage, type generation checks, lint, E2E and the remaining harness checks for the selected profile.
<!-- profile:minimal
`npm run test:e2e` starts `npm run dev:mock`. It does not test the saved plain `npm run dev` settings. The full CI gate runs unit coverage, type generation checks, lint, E2E and the remaining harness checks for the selected profile.
-->
<!-- profile:end -->
