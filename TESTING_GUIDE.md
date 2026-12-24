# Testing Guide

This project uses Vitest, Testing Library, MSW, Playwright and the shared quality harness. Gates run against the selected profile and do not require a live backend for the bundled API snapshot.

## Test Architecture

- **Unit and component tests** use Vitest and Testing Library. The setup starts the MSW Node server and resets mutable handlers between tests.
<!-- profile:demo -->
- **Browser E2E** uses Playwright and the development server with `dev:mock`. Demo auth is forced to deterministic mock sign-in for this suite, independent of the selected development provider.
  The Ory-only command runs separate local registration-enabled and invite-only profiles through MSW; shared request, keyboard and axe helpers live in `tests/e2e/support/ory.ts`.
<!-- profile:minimal
- **Browser E2E** uses Playwright and the development server with `dev:mock`.
-->
<!-- profile:end -->
<!-- template-only:start -->
- **Plain development boot** is checked separately with `npm run dev`. That probe clears inherited `VITE_*` and E2E variables so it can verify the generated `port`, `api_url` and `use_mocks` answers without forcing them.
<!-- template-only:end -->
- **The full gate** is `scripts/ci-local.sh`; CI runs the same checks and uses all three browser engines.

<!-- profile:demo -->
Demo tests cover protected routes, auth provider selection, seeded user and organization flows, documents, realtime and generated API types. The browser E2E suite uses deterministic mock auth and MSW.
<!-- profile:minimal
Minimal tests cover the public home, error boundary, retained utilities, empty MSW startup, API type snapshot, proxy behavior and shared UI harness. The home E2E test checks desktop and phone reflow, light and dark contrast, axe labels and screenshots. There are no auth, CRUD, socket or integration tests because those modules are absent.
-->
<!-- profile:end -->

## Running Tests

```bash
npm test
npm run test:coverage
npm run test:e2e
npm run build
npm run check:types
CI=1 scripts/ci-local.sh
```

`npm run test:e2e` starts a fresh `npm run dev:mock` server with owned identity. It does not validate plain development environment defaults. `E2E_PORT` can select an exact E2E port; `E2E_REUSE_SERVER=1` is only for the local ordinary mock E2E suite.

<!-- profile:demo -->
The Ory commands need a project generated with `auth_provider=ory`, which is the
only provider choice that installs the Ory SDK:

```bash
npm run check:ory-sdk-types
npm run test:e2e:ory
```

`npm run test:e2e:ory` runs two isolated profiles. The first explicitly enables
registration to preserve the existing Ory journeys. The second explicitly
disables registration and covers invite-only login, code and link activation,
session replacement, cleanup and fresh sign-in. Both use synthetic MSW
responses; neither claims a live Kratos or gateway result.

## Ory gateway integration

This section also needs `auth_provider=ory`.

The real gateway scenario is opt-in and belongs to the FastAPI #158 companion
stack. Select only that scenario with a trusted HTTPS frontend and the
companion's Node-only harness adapter. The adapter supplies one unused invitation for
each activation step, including `changedSelectionHandoff` for the step that changes the selected
organization in a second tab:

```bash
ORY_GATEWAY=1 \
FRONTEND_URL=https://frontend.example.test \
ORY_GATEWAY_HARNESS_MODULE=/absolute/path/to/ory-gateway-harness.mjs \
npm run test:integration
```

Set `VITE_ORY_SDK_URL` to the same public Kratos SDK URL, including its path prefix, that the frontend build uses. The live runner derives its session, registration, settings and logout endpoints from this base. `/api/__ory` is the MSW-only prefix and is not a live Kratos base.

The adapter provisions disposable invitation, identity, organization, policy
and event state outside the browser and exposes runtime evidence from the
running workloads. Missing controls or provenance fail the selected scenario;
they do not turn an observation into a pass. The run compares the served
frontend source and artifact identity, SDK version and lock integrity with
gate pins, and checks backend and policy source revisions plus running
Kratos/Oathkeeper digests and executable versions. Kratos and Oathkeeper must
report OSS v26.2.0.

The selected run disables retries, traces, video and screenshots so invitation
material and credentials cannot enter automatic failure artifacts. Its
redacted evidence records aliases, equality results, HTTP status and upgrade,
namespace admission, policy decision, event delivery, committed policy
revision, disconnect timing and restoration. It excludes UUIDs, cookies,
session IDs, recovery material, request bodies and raw socket frames. The
companion restores policy and disposes of all test state in cleanup, including
when assertions fail. Ordinary integration smoke keeps its existing artifact
settings and selection.
<!-- profile:end -->

<!-- template-only:start -->
## Development Boot and Browser Evidence

The profile boot probe runs in a fresh Chromium process against plain `npm run dev -- --host 127.0.0.1 --strictPort`. It captures Vite's bound port and checks the owned server's run id, mock bit and canonical root digest before test bodies. It verifies the page title, configured proxy target, service worker setting and profile-specific behavior. Demo rows check the protected login UI and selected provider module; mock rows also read seeded `/api/users`. Minimal rows check `/`, former demo paths, requests, storage and empty MSW behavior.
<!-- template-only:end -->

<!-- profile:demo -->
<!-- profile:minimal
## Browser Evidence

Home screenshots are written under `test-results/minimal-home/` for desktop and phone in light and dark schemes. The test measures text contrast and runs axe with `minimal-home` and `minimal-home-dark` labels.
-->
<!-- profile:end -->

<!-- template-only:start -->
## Template Generation Matrix


The reusable workflow generates a fresh project for each demo provider (`mock`, `ory`, `auth0`, `keycloak`, `cognito`) with `use_mocks=true` and `false`, plus local Ory invite-only and registration-enabled profiles and minimal with both mock settings. It retains the default, no-mocks and custom-port/API cases, and separately checks the 5174/true regression. Every generated row gets a strict install, standalone Git checks, the full gate and an unforced plain-dev boot probe. Demo also gets the production image health and nginx checks. Only generated Ory profiles install the exact Ory SDK; SDK-free demo profiles retain their applicable type and browser gates.

Reproduce local static generation checks and see the configured answer matrix:

```bash
./scripts/templatize.sh .templatized
node scripts/test/template-output.mjs .templatized
```

Generate a fresh demo or minimal project into an empty destination:

```bash
mkdir /tmp/test-project
TEMPLATE_REQUIRE_NPM_INSTALL=1 \
GIT_AUTHOR_NAME='Template Validation' \
GIT_AUTHOR_EMAIL='template-validation@example.invalid' \
GIT_COMMITTER_NAME='Template Validation' \
GIT_COMMITTER_EMAIL='template-validation@example.invalid' \
copier copy .templatized /tmp/test-project --defaults --trust \
  --data project_name='Test Project' \
  --data profile=minimal \
  --data use_mocks=false
```

To generate an external-provider demo, add `--data profile=demo --data auth_provider=auth0`. The external SDK is optional, so the generated guide documents the package and public configuration required for live sign-in.

For project gates, install Playwright browsers on the host or run `CI=1 scripts/ci-local.sh` inside the pinned Playwright image. The workflow verifies the image tag against the locked `@playwright/test` package version.

<!-- template-only:end -->

## Coverage Requirements

The Vitest gate enforces 80% minimum coverage for lines, functions, branches and statements. The shared harness also checks no suppressions, size budgets, import cycles, layering, design tokens, accessibility and template-owned ratchets.
