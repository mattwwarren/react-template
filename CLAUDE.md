# React Project Instructions

React 19, TypeScript strict mode and Vite project. Generated profile: `{{ profile }}`.

## Development Commands

```bash
npm install
npm run dev          # Use the saved use_mocks default on port {{ port }}
npm run dev:mock     # Explicitly start MSW
npm test
npm run test:e2e     # Ordinary deterministic mock-backed E2E
npm run build
npm run check:types
```

{% if profile == 'demo' %}
The demo has protected auth, API CRUD, realtime, Docker and DevSpace. `auth_provider` selects development sign-in directly; `mock` is the default. Disabling MSW does not make protected routes public. External provider SDKs and public configuration are documented in `CONFIGURATION-GUIDE.md`; production auth is separate.
{% else %}
The minimal profile is a public home page with no auth, demo CRUD, socket or deployment modules. MSW has no handlers unless the project adds them. Keep project changes inside the retained app and shared harness.
{% endif %}

## Project Structure

{% if profile == 'demo' %}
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
{% else %}
```text
src/api/generated/       Offline OpenAPI types
src/components/ui/       shadcn/ui components
src/components/shared/   ErrorBoundary
src/lib/                 Shared utilities and pagination
src/mocks/               Browser worker and empty handler list
src/test/                Vitest setup and test environment
tests/e2e/               Public home accessibility and reflow checks
```
{% endif %}

## Code Patterns

- Never hand-write generated API types. Use the bundled OpenAPI snapshot or the same explicit `OPENAPI_FILE` for generation and checking.
- Use shadcn/ui and design tokens; do not add raw colors, one-off controls or suppression comments.
- Use TanStack Query for server data in profiles that include data features.
- MSW is the shared mock system. Seed demo factories with `faker.seed(12345)` and keep browser and unit handler state resettable.
- Use strict TypeScript and preserve the existing compiler and coverage thresholds.
- Run `scripts/ci-local.sh` for the full gate. Ordinary Playwright runs use mock auth and `dev:mock`; template boot checks exercise plain `npm run dev` separately.

## Interface Changes

Before changing `src/`, read `ARCHITECTURE.md`, `UX-CONVENTIONS.md` and `docs/ux-baseline.md`. Follow `.claude/skills/ui-change/SKILL.md`, write the E2E flow first, read screenshots, and report what was and was not verified. Reviews use `.claude/agents/ux-reviewer.md` and its named accessibility, component and Tailwind specialists.

## Generated Project Answers

The Copier profile answer is `demo` by default or `minimal`. Both profiles retain `project_name`, derived or explicit `project_slug`, `description`, `port`, `api_url` and `use_mocks`. Only demo asks `auth_provider`, default `mock`; there is no `auth_enabled` answer. Use the published Copier branch or a freshly staged local source, not the runnable checkout.
