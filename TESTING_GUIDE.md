# Testing Guide

This project includes a comprehensive test suite with production-grade patterns. This guide explains the testing architecture and how to extend it.

## Test Architecture

### Test Infrastructure

Tests use:
- **Vitest**: Fast test framework with native TypeScript support
- **Testing Library**: DOM testing utilities (React Testing Library)
- **MSW**: Mock Service Worker for API mocking
- **Playwright**: Browser-based E2E testing
- **Mock Data**: Seeded Faker.js factories for deterministic data

### Test Setup

**Key files:**

- `vitest.config.ts`: Vitest configuration with React plugin
- `src/test/setup.ts`: Global setup (MSW, cleanup, custom matchers)
- `src/mocks/browser.ts`: MSW browser worker setup
- `src/mocks/handlers/`: MSW request handlers by domain
- `src/mocks/factories/`: Faker.js data factories
- `playwright.config.ts`: Playwright E2E configuration

**Why MSW?**
- Intercepts requests at the network level (not mocking fetch)
- Same handlers work in dev mode, unit tests, and E2E tests
- Tests real fetch/TanStack Query behavior
- Factories provide consistent test data (seeded with 12345)

---

## Test Organization

### Test Structure: AAA Pattern

All tests follow Arrange-Act-Assert:

```typescript
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UserList } from './UserList';

describe('UserList', () => {
  it('displays users from API', async () => {
    // Arrange
    const user = userEvent.setup();

    // Act
    render(<UserList />);

    // Assert
    expect(await screen.findByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText('john@example.com')).toBeInTheDocument();
  });
});
```

### Test Organization by Feature

Each feature has colocated test files:

**features/users/**
- `UserList.test.tsx`: List rendering, pagination, loading states
- `UserForm.test.tsx`: Form validation, submission, error handling
- `UserCard.test.tsx`: Card display, actions

**features/auth/**
- `Login.test.tsx`: Login form, validation, redirect
- `ProtectedRoute.test.tsx`: Authentication guards

**hooks/**
- `useUsers.test.tsx`: TanStack Query hook testing
- `usePagination.test.tsx`: Pagination logic

---

## Unit Testing Patterns

### Component Testing with MSW

MSW handlers are active in test environment:

```typescript
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { UserList } from './UserList';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false },
  },
});

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      {children}
    </QueryClientProvider>
  );
}

describe('UserList', () => {
  beforeEach(() => {
    queryClient.clear();
  });

  it('fetches and displays users', async () => {
    render(<UserList />, { wrapper: Wrapper });

    // Loading state
    expect(screen.getByText('Loading...')).toBeInTheDocument();

    // Data loaded (from MSW mock)
    await waitFor(() => {
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    });
  });
});
```

### TanStack Query Hook Testing

Test hooks with `renderHook`:

```typescript
import { renderHook, waitFor } from '@testing-library/react';
import { useUsers } from './useUsers';
import { Wrapper } from '@/test/utils';

describe('useUsers', () => {
  it('fetches paginated users', async () => {
    const { result } = renderHook(() => useUsers({ page: 1 }), {
      wrapper: Wrapper,
    });

    // Initially loading
    expect(result.current.isLoading).toBe(true);

    // Wait for data
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.items).toHaveLength(10);
    expect(result.current.data?.total).toBe(25);
  });
});
```

### Form Testing

Test form validation and submission:

```typescript
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UserForm } from './UserForm';

describe('UserForm', () => {
  it('validates required fields', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<UserForm onSubmit={onSubmit} />);

    // Submit empty form
    await user.click(screen.getByRole('button', { name: /submit/i }));

    // Validation errors shown
    expect(screen.getByText(/email is required/i)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits valid data', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<UserForm onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/email/i), 'jane@example.com');
    await user.type(screen.getByLabelText(/name/i), 'Jane Doe');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    expect(onSubmit).toHaveBeenCalledWith({
      email: 'jane@example.com',
      name: 'Jane Doe',
    });
  });
});
```

---

## E2E Testing with Playwright

### Server ownership and configuration

`playwright.config.ts` and `playwright.smoke.config.ts` share
`tests/playwright-server.ts`. A run starts its own Vite process on a random
high starting port. Vite can move to the next port if that candidate is busy;
the runner waits for the bound-port announcement and verifies the server's
identity, mode and canonical project root before assigning `baseURL`. A
foreign, redirected or malformed response fails before test bodies run.
Vite keeps its optimizer cache under that checkout's `node_modules` tree.

`E2E_PORT=<port> npm run test:e2e` requests that exact decimal port and fails
if another process owns it. Do not set it when parallel runs need independent
ports. Reuse is available only for a local mock server when opted into on both
sides:

```bash
E2E_REUSE_SERVER=1 npm run dev:mock -- --host 127.0.0.1 --port 5173 --strictPort
E2E_REUSE_SERVER=1 npm run test:e2e
```

CI and cold smoke always launch owned servers. CI runs Chromium, Firefox and
WebKit with two workers and two retries. Playwright has a 30-minute global
limit; the full CI gate has a 45-minute job limit. `scripts/ci-local.sh` prints
E2E elapsed seconds on both success and failure. These values are limits; they
are not a measured runtime baseline.

### E2E Test Pattern

```typescript
// e2e/users.spec.ts
import { test, expect } from '@playwright/test';

test.describe('User Management', () => {
  test('can create a new user', async ({ page }) => {
    // Navigate to users page
    await page.goto('/users');

    // Click create button
    await page.click('button:has-text("Create User")');

    // Fill form
    await page.fill('[name="email"]', 'newuser@example.com');
    await page.fill('[name="name"]', 'New User');

    // Submit
    await page.click('button:has-text("Save")');

    // Verify created
    await expect(page.locator('text=New User')).toBeVisible();
  });

  test('can paginate user list', async ({ page }) => {
    await page.goto('/users');

    // Verify first page
    await expect(page.locator('.user-card')).toHaveCount(10);

    // Go to next page
    await page.click('button:has-text("Next")');

    // Verify different users
    await expect(page.locator('.user-card')).toHaveCount(10);
  });
});
```

---

## Running Tests

### Unit Tests

```bash
# Run all unit tests
npm test

# Run with coverage
npm run test:coverage

# Run specific file
npm test -- UserList.test.tsx

# Watch mode
npm test -- --watch
```

### E2E Tests

```bash
# Run all E2E tests
npm run test:e2e

# Run with UI
npm run test:e2e -- --ui

# Run specific test file
npm run test:e2e -- users.spec.ts

# Debug mode
npm run test:e2e -- --debug
```

<!-- template-only:start -->
### Fresh generated project checks

`Validate (default)` and `Validate (no-mocks)` exercise the generated project
from an empty directory with no inherited Git remote. The other matrix jobs,
`Validate (auth-ory)` and `Validate (custom-port-and-api)`, keep checking their
answer wiring and standalone lint, type, snapshot, and build gates.

To reproduce a full generated-project check from a clean template checkout,
keep the destination outside the checkout and create it with plain `mkdir`:

```bash
./scripts/templatize.sh .templatized
mkdir /tmp/test-project
TEMPLATE_REQUIRE_NPM_INSTALL=1 \
GIT_AUTHOR_NAME='Template Validation' \
GIT_AUTHOR_EMAIL='template-validation@example.invalid' \
GIT_COMMITTER_NAME='Template Validation' \
GIT_COMMITTER_EMAIL='template-validation@example.invalid' \
copier copy .templatized /tmp/test-project --defaults --trust \
  --data project_name='Test Project'
```

For the non-default `no-mocks` answer, add `--data use_mocks=false` to the
Copier command. The destination must be an empty directory. The strict install flag
makes Copier fail when the post-generation `npm install` fails; without the
flag, regular copies still report install failures and continue to Git setup.
For an install failure, look for `Failed to install dependencies` and the npm
stderr that follows it. The generated gate names its failing check with
`GATE FAILED at: <step>`.
The scoped Git author and committer let the generated setup create its initial
commit. The workflow then checks the new lockfile and installed dependencies,
the snapshot in that commit and on disk, and that the generated Git root is the
project itself with a complete history and no remotes or remote-tracking refs.

CI runs the full gate for both answers inside the pinned Playwright container,
which already holds the browsers, so it installs none on the host. From
`/tmp/test-project`, run the same gate in that image (needs Docker):

```bash
cd /tmp/test-project
node_prefix="$(node -p 'require("node:path").dirname(require("node:path").dirname(process.execPath))')"
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -v "$PWD:/w" \
  -w /w \
  -e CI=1 \
  -e HOME=/tmp \
  -e NPM_CONFIG_CACHE=/tmp/.npm \
  -v "$(npm config get cache):/tmp/.npm" \
  -v "$node_prefix:/opt/node:ro" \
  mcr.microsoft.com/playwright:v1.57.0-noble \
  bash -c 'export PATH="/opt/node/bin:$PATH" && exec scripts/ci-local.sh'
```

The image tag must match the locked `@playwright/test` version; the workflow
fails on a mismatch. The default job also runs a separate Copier update check,
which updates a project from a previous template tag. To reproduce it from the
template checkout, give it a destination that does not exist yet:

```bash
TEMPLATE_REQUIRE_NPM_INSTALL=1 \
  bash scripts/test/copier-update.sh .templatized /tmp/update-project
```

The default job runs the full gate and the image test on both the fresh copy
(`/tmp/test-project`) and the updated project (`/tmp/update-project`). To
reproduce the gate on the updated project, run the Docker command above with
`cd /tmp/update-project` as its first line.

After the full gate, the workflow builds the `prod` image
from the generated directory. It publishes port 8080 on an ephemeral loopback
port, waits up to 120 seconds for Docker health, checks the health probe URL and
`nginx -t`, then requests `/health` without following redirects. The request
must return HTTP 200 and body `OK` with an optional terminal newline. A failed
image check prints container logs, state, and health history before removing
the captured container.

To verify PR results, record the PR head SHA, the `pull_request` workflow run
ID, and its attempt together. Confirm the run uses
`.github/workflows/validate-template.yml` and matches that exact PR head SHA;
inspect all four job conclusions from that same attempt. Require success for
`Validate (default)`, `Validate (auth-ory)`, `Validate (no-mocks)`, and
`Validate (custom-port-and-api)`. Re-read the PR head SHA before accepting the
result, and repeat run verification if the head moved. On `main` protection,
confirm `Validate (default)`, `Validate (auth-ory)`, and `Validate (no-mocks)`
remain required status checks.

This template has no migration command or database migration runner. Its
deployment configuration does not require a read-only production root
filesystem, so neither condition adds a generated-image step here.
<!-- template-only:end -->

---

## Coverage Requirements

| Category | Target |
|----------|--------|
| Statements | 80% |
| Branches | 75% |
| Functions | 80% |
| Lines | 80% |

**Focus areas:**
- All user-facing components
- All TanStack Query hooks
- Form validation logic
- Error boundaries

**Excluded from coverage:**
- Generated types (`src/api/generated/`)
- Mock factories (`src/mocks/factories/`)
- Test utilities

---

## Best Practices

### Do

- Use `screen` queries (not destructured from render)
- Use `userEvent` over `fireEvent` for realistic interactions
- Test behavior, not implementation details
- Use `waitFor` for async assertions
- Test error states and loading states
- Use `vi.fn()` for callback assertions

### Don't

- Don't mock TanStack Query directly (use MSW)
- Don't test internal component state
- Don't use `getByTestId` when role/text queries work
- Don't skip loading/error state tests
- Don't write E2E tests for unit-testable logic

---

## Related Files

- [CLAUDE.md](CLAUDE.md) - Development patterns
- [AGENTS.md](AGENTS.md) - Quick reference
- [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md) - Environment setup
