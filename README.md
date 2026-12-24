# React Template

React 19, TypeScript and Vite frontend for FastAPI backends.

<!-- template-only:start -->
The runnable checkout is the protected demo app. Generated projects default to the `demo` profile and can opt into a smaller public `minimal` profile.
<!-- template-only:end -->

## Run the app

```bash
npm install
npm run dev
```

`npm run dev` uses `VITE_USE_MOCKS` from the selected environment file. `npm run dev:mock` always starts seeded MSW handlers. To use a real API for one run, set `VITE_USE_MOCKS=false`; Vite proxies same-origin `/api` requests to `VITE_API_URL`.

```bash
VITE_USE_MOCKS=false npm run dev
```

See [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md) for environment precedence, provider setup and production configuration.

The repository includes a generated API type snapshot. `npm run build` works without a running backend or sibling checkout. `npm run check:types` verifies the snapshot against the bundled, backend-derived OpenAPI subset. `npm run generate:types` refreshes the snapshot from that specification.

For a project using a local backend export, pass the same file to generation and verification:

```bash
OPENAPI_FILE=../specs/openapi.json npm run generate:types
OPENAPI_FILE=../specs/openapi.json npm run check:types
```

<!-- template-only:start -->
## Generate a project

Generate from the validated `copier` branch or from a fresh local staging directory. The raw runnable checkout is not a Copier source.

```bash
# Published template
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-project \
  --data project_name="My Project"

# Local template input
./scripts/templatize.sh
copier copy .templatized my-local-project --trust \
  --data project_name="My Local Project"
```

The default `profile=demo` keeps the protected dashboard, sign-in, seeded handlers, realtime and deployment files. Choose `profile=minimal` for a public home page with no authentication, demo CRUD or deployment files. Both profiles retain the development proxy and full test harness.

```bash
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-minimal-app \
  --data project_name="My Minimal App" \
  --data profile=minimal
```

Changing an existing project from `demo` to `minimal` with `copier update` deletes the demo and deployment files, including ones you edited. Commit first and review `git status` for deletions.

Answers are `project_name` (required), `project_slug` (derived unless supplied), `profile` (`demo` by default or `minimal`), `description`, `port`, `api_url`, and `use_mocks` (true by default). `auth_provider` is asked only for demo and defaults to `mock`; supported choices are `mock`, `ory`, `auth0`, `keycloak` and `cognito`. For Ory, `ory_hosted_ui` is true by default, and false selects local login, recovery and settings screens. `ory_registration_enabled` defaults to false for local Ory; enable it only when public signup is wanted. Generated Ory projects install exactly `@ory/client-fetch@1.22.66`; generated non-Ory projects do not install it. Configure production authentication separately. Never put credentials in Copier answers.

Local Ory activation uses the operator-issued invitation at `/recovery`, sets
the password at `/settings`, and returns signed out to `/login`. A replacement
session in another tab stops activation and preserves its sign-in and
organization selection; cleanup retry never replays the password update or
signs out that replacement. See [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md)
for trusted origins, cookies and gateway setup.

After generation, install the pinned toolchain and run the project gate:

```bash
cd my-project
npm install
npx playwright install --with-deps
CI=1 scripts/ci-local.sh
```

`--trust` permits the selected template revision's post-copy setup task to run. Use it only with a revision you have reviewed and trust. Generated projects own their Git repository and saved `.copier-answers.yml`.

<!-- template-only:end -->

## Project profile

<!-- profile:demo -->
This project uses the protected demo profile. It includes the dashboard, login and callback, user, organization, membership and document flows, realtime, seeded MSW handlers, Docker and DevSpace. Demo routes remain protected for every development provider and mock setting.
<!-- profile:minimal
This project uses the minimal profile. It opens a public home page and retains React, TypeScript, Vite, the token system, shadcn/ui, the error boundary, query/router infrastructure, the development proxy, empty MSW support, offline type generation and the full quality harness. It does not include demo features, authentication or deployment files.
-->
<!-- profile:end -->

<!-- profile:demo -->
## Deployment

The demo profile includes Docker and DevSpace. See [INSTANCES.md](INSTANCES.md) for deployment and template update guidance.

Production Docker serves static assets through nginx on container port 8080 and keeps `/api` proxying configurable at runtime. Development containers use the selected `port` answer. DevSpace keeps the service port at 80 and uses the answer for local forwarding.

The DevSpace `CLUSTER_NAME` and `NAMESPACE` defaults use the same DNS-safe project label. Set either environment variable to override the generated default.

| Variable | Default | Purpose |
|----------|---------|---------|
| `CLUSTER_NAME` | `react-template` | Local k3d cluster name |
| `NAMESPACE` | `react-template` | Kubernetes namespace |
<!-- profile:end -->

## Tests and quality gates

```bash
npm test
npm run test:e2e
npm run test:coverage
CI=1 scripts/ci-local.sh
```

The E2E suite runs against `npm run dev:mock`.

<!-- profile:demo -->
It uses deterministic mock auth, independent of the selected development provider.
<!-- profile:end -->

<!-- template-only:start -->
The template's plain-development boot probe runs `npm run dev` without forcing API, mock or auth settings.
<!-- template-only:end -->
