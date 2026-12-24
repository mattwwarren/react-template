# React Project Instructions

React 19, TypeScript strict mode and Vite project.

## Development Commands

```bash
npm install
npm run dev          # Use the saved use_mocks default on port 5173
npm run dev:mock     # Explicitly start MSW
npm test
npm run test:e2e     # Ordinary deterministic mock-backed E2E
npm run build
npm run check:types
```

<!-- profile:demo -->
The demo has protected auth, API CRUD, realtime, Docker and DevSpace. `auth_provider` selects development sign-in directly; `mock` is the default. Disabling MSW does not make protected routes public. External provider SDKs and public configuration are documented in `CONFIGURATION-GUIDE.md`; production auth is separate.
<!-- profile:minimal
The minimal profile is a public home page with no auth, demo CRUD, socket or deployment modules. MSW has no handlers unless the project adds them. Keep project changes inside the retained app and shared harness.
-->
<!-- profile:end -->

## Project Structure

<!-- profile:demo -->
```text
src/api/          Generated API types, client and resource functions
src/auth/         Auth context and provider implementations
src/components/   shadcn/ui, layout and shared components
src/features/     dashboard, users, organizations and documents
src/hooks/        TanStack Query resource hooks
src/mocks/        seeded factories and mutable MSW handlers
src/realtime/     Socket.IO provider and task events
tests/            Playwright E2E and integration checks
```
<!-- profile:minimal
```text
src/api/generated/       Offline OpenAPI types
src/components/ui/       shadcn/ui components
src/components/shared/   ErrorBoundary
src/lib/                 Shared utilities and pagination
src/mocks/               Browser worker and empty handler list
src/test/                Vitest setup and test environment
tests/e2e/               Public home accessibility and reflow checks
```
-->
<!-- profile:end -->

## Code Patterns

- Never hand-write generated API types. Use the bundled OpenAPI snapshot or the same explicit `OPENAPI_FILE` for generation and checking.
- Use shadcn/ui and design tokens; do not add raw colors, one-off controls or suppression comments.
- Use TanStack Query for server data in profiles that include data features.
<!-- profile:demo -->
- MSW is the shared mock system. Seed demo factories with `faker.seed(12345)` and keep browser and unit handler state resettable.
<!-- profile:minimal
- MSW is the shared mock system. Add one handler module per resource and keep browser and unit handler state resettable.
-->
<!-- profile:end -->
- Use strict TypeScript and preserve the existing compiler and coverage thresholds.
<!-- profile:demo -->
- Run `scripts/ci-local.sh` for the full gate. Ordinary Playwright runs use mock auth and `dev:mock`.
<!-- profile:minimal
- Run `scripts/ci-local.sh` for the full gate. Ordinary Playwright runs use `dev:mock`.
-->
<!-- profile:end -->
<!-- template-only:start -->
## Copier Template

Template boot checks exercise plain `npm run dev` separately.

### Quality Gates

Run these commands from the repository root after installing `uv` with `pipx install uv`:

```bash
uvx ruff@0.14.10 check _post_copy.py tests/test_tasks.py
uvx ruff@0.14.10 format --check _post_copy.py tests/test_tasks.py
uv run --with pytest pytest tests/test_tasks.py -v --tb=short
```

This Node template has no Python project dependency for Ruff, so use pinned `uvx` commands for Ruff checks. Keep the `0.14.10` pin aligned with `.github/workflows/validate-template.yml`.
<!-- template-only:end -->

<!-- profile:demo -->
Anchor every MSW handler path with `apiUrl('/…')` (from `src/mocks/handlers/utils`), which resolves against `API_BASE_URL`. Do not use a leading-wildcard `'*/…'` path: it also matches Vite module requests such as `/src/features/users/UsersPage.tsx`, and an unknown id then returns 404 where the lazy import needs the module.
<!-- profile:minimal
Anchor every MSW handler path to the API base URL. Do not use a leading-wildcard `'*/…'` path: it also matches Vite module requests under `/src/`, and the handler then answers where a lazy import needs the module.
-->
<!-- profile:end -->

## Interface Changes

Before changing `src/`, read `ARCHITECTURE.md`, `UX-CONVENTIONS.md` and `docs/ux-baseline.md`. Follow `.claude/skills/ui-change/SKILL.md`, write the E2E flow first, read screenshots, and report what was and was not verified. Reviews use `.claude/agents/ux-reviewer.md` and its named accessibility, component and Tailwind specialists.

<!-- template-only:start -->
## Copier Answers

The Copier profile answer is `demo` by default or `minimal`. Both profiles retain `project_name`, derived or explicit `project_slug`, `description`, `port`, `api_url` and `use_mocks`. Only demo asks `auth_provider`, default `mock`; there is no `auth_enabled` answer. Use the published Copier branch or a freshly staged local source, not the runnable checkout.
<!-- template-only:end -->
