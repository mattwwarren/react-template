# AGENTS

## Project summary

- React 19 frontend with TypeScript strict mode and Vite 8
- TanStack Query, shadcn/ui, Tailwind tokens, Vitest and Playwright
<!-- profile:demo -->
- Protected dashboard, login/callback, user, organization, membership and document flows
- Directly selected development auth provider, realtime, seeded mutable MSW handlers, Docker and DevSpace
<!-- profile:minimal
- Public home page with no auth, demo CRUD, sockets or deployment files
- Empty MSW handler list; shared API types, UI and full quality harness remain
-->
<!-- profile:end -->

## Key commands

- Install dependencies: `npm install`
- Run development server: `npm run dev` (saved `use_mocks` answer, port `5173`)
- Explicitly start MSW: `npm run dev:mock`
- Run unit tests: `npm test`
- Run deterministic mock-backed browser suite: `npm run test:e2e`
- Generate types: `npm run generate:types`
- Build: `npm run build`
- Full gate: `CI=1 scripts/ci-local.sh`

## Layout

<!-- profile:demo -->
- `src/api/` API client and generated types
- `src/auth/` Auth context and provider implementations
- `src/components/ui/` shadcn/ui components
- `src/components/` Layout and shared components
- `src/features/` dashboard, users, organizations, documents and auth
- `src/hooks/` TanStack Query hooks
- `src/realtime/` Socket.IO and task-event handling
- `src/mocks/factories/` seeded Faker.js data
- `src/mocks/handlers/` mutable MSW CRUD handlers
- `docker/`, `devspace.yaml`, `deployment/` development and production deployment
<!-- profile:minimal
- `src/main.tsx`, `src/App.tsx`, `src/index.css` public application shell
- `src/api/generated/` offline OpenAPI types; do not edit generated files
- `src/components/ui/` shadcn/ui components and `src/components/shared/` ErrorBoundary
- `src/lib/` shared utilities and pagination
- `src/mocks/browser.ts` service worker with an empty typed `src/mocks/handlers/` list
- `src/test/`, `tests/e2e/`, `scripts/` retained unit, browser and quality harness
-->
<!-- profile:end -->

## Conventions

- Never hand-write API types; use the bundled OpenAPI snapshot or one matching `OPENAPI_FILE` for generation and checking.
- Use shadcn/ui components and design tokens. Do not suppress checks, add axe allowlist entries, or raise ratchets.
- Use TanStack Query for server data where the selected profile includes data features; do not add manual fetch/useEffect data paths.
<!-- profile:demo -->
- MSW is the only mock system. Keep the handler list resettable and seed demo data with 12345.
<!-- profile:minimal
- MSW is the only mock system. Keep the handler list resettable and add one handler module per resource.
-->
<!-- profile:end -->
<!-- profile:demo -->
- E2E runs with deterministic mock auth and MSW.
<!-- profile:minimal
- E2E runs against `dev:mock`; MSW starts with no handlers.
-->
<!-- profile:end -->
<!-- template-only:start -->
- The separate generated boot check uses plain `npm run dev` without overriding profile answers.
<!-- template-only:end -->

## Interface development and review

Read [ARCHITECTURE.md](./ARCHITECTURE.md), [UX-CONVENTIONS.md](./UX-CONVENTIONS.md) and
[docs/ux-baseline.md](./docs/ux-baseline.md) before planning, implementing or reviewing any change under
`src/`, including small additions. Treat them as acceptance criteria. Then follow the change loop in
[.claude/skills/ui-change/SKILL.md](./.claude/skills/ui-change/SKILL.md) (a plain file): restate the request
as acceptance criteria, reuse before inventing, write the e2e flow first, read the screenshots, run
`scripts/ci-local.sh`, and report what was and was not verified. Reviews use `.claude/agents/ux-reviewer.md`.
It is read-only, so it names the applicable specialists for you to run: `.claude/agents/accessibility-reviewer.md`,
`.claude/agents/component-reviewer.md` and `.claude/agents/tailwind-reviewer.md`. `UX-CONVENTIONS.md`,
`docs/ux-baseline.md` and the gates win over a specialist's examples.
Never raise a ratchet file, add an axe allowlist entry, or add a suppression comment without the operator's
explicit approval.
Before creating or editing any file under `src/`, run the new spec and confirm it fails for the right reason.
