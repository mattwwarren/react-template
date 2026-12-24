# Getting Started with React Project

Set up and develop the React frontend application.

## Prerequisites

Install these tools before starting:

```bash
<!-- template-only:start -->
# Copier - template engine
pip install copier
# or
uv tool install copier
<!-- template-only:end -->

# Node.js 24 and npm version pinned in package.json's packageManager field
# Via nvm (recommended):
nvm install 24
nvm use 24

# Configure Git identity if it is not already set
git config --global user.name "Your Name"
git config --global user.email "you@example.com"

# Optional: DevSpace for Kubernetes development
curl -s https://raw.githubusercontent.com/loft-sh/devspace/main/install.sh | bash
```

## Quick Start

<!-- template-only:start -->
### Create a New Project

```bash
# From GitHub (recommended)
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-new-app \
  --data project_name="My New App"

# Or with explicit options
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-new-app \
  --data project_name="My Dashboard" \
  --data port=5174 \
  --data api_url="http://localhost:8001" \
  --data auth_enabled=true \
  --data auth_provider=ory
```

`--trust` allows the selected template revision's post-copy setup code to run.
Use it only with a template revision you have reviewed and trust.

### Configuration Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `project_name` | string | (required) | Human-readable project name |
| `project_slug` | string | (auto) | Package name (auto-generated with hyphens) |
| `description` | string | "A React frontend application" | Brief project description |
| `port` | int | 5173 | Development server port |
| `api_url` | string | "http://localhost:8000" | Backend API URL |
| `auth_enabled` | bool | false | Enable authentication UI |
| `auth_provider` | string | none | Auth provider: none, ory, auth0, keycloak, cognito |
| `ory_hosted_ui` | bool | true | Use Ory's hosted UI; false for local Kratos login and registration screens |
| `use_mocks` | bool | true | Include MSW mocks for standalone development |
<!-- template-only:end -->

### Install and Run

From the project directory:

```bash
# Install dependencies and Playwright browsers
npm install
npx playwright install --with-deps

# Run the project's full merge gate
CI=1 scripts/ci-local.sh

# Start development server
npm run dev        # Connect to real API
# or
npm run dev:mock   # Use MSW mocks (no backend needed)

# Open http://localhost:5173
```

## Development Workflow

### Option A: Standalone Development (MSW Mocks)

Develop without a backend using Mock Service Worker:

```bash
# Start with mocks enabled
npm run dev:mock

# Mocks provide:
# - Pre-seeded data (25 users, 5 orgs, 50 documents)
# - Full CRUD operations
# - Realistic API responses
```

### Option B: Connected Development (Real API)

Connect to a running backend by setting `VITE_API_URL` in
`.env.development.local`; update only that value, not the whole file:

```env
# In .env.development.local, update only this setting without replacing other values
VITE_API_URL=http://localhost:8000
```

Then disable the default MSW setting for this run and
start the frontend:

```bash
VITE_USE_MOCKS=false npm run dev
```

Browser requests use same-origin `/api/...`; Vite strips the prefix before
proxying. Shell values override `.env.development.local`, `.env.development`,
`.env.local`, and `.env`. Restart after edits; generate types separately with
`npm run generate:types`.

### Option C: DevSpace Development (Kubernetes)

Run with the full stack in Kubernetes:

```bash
# From workspace root (with both frontend and backend)
devspace dev

# Or standalone
cd my-new-app
devspace dev
```

## Available Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Start dev server (connects to real API) |
| `npm run dev:mock` | Start dev server with MSW mocks |
| `npm run build` | Create production build |
| `npm run preview` | Preview production build locally |
| `npm run test` | Run Vitest unit tests |
| `npm run test:e2e` | Run Playwright E2E tests |
| `npm run lint` | Run Biome linter |
| `npm run lint:fix` | Auto-fix linting issues |
| `npm run generate:types` | Generate types from the bundled OpenAPI subset |
| `npm run check:types` | Verify the generated snapshot without changing it |

## Type Generation from OpenAPI

The project includes a generated snapshot from a bundled, backend-derived subset. `npm run build`
and the default drift check work without a backend or sibling checkout:

```bash
npm run check:types
npm run generate:types
```

For a project deliberately using a local backend export, select that file for both generation and checking:

```bash
OPENAPI_FILE=../specs/openapi.json npm run generate:types
OPENAPI_FILE=../specs/openapi.json npm run check:types
```

A full backend export may produce additional schemas and paths. If an integrated project adopts those
types, configure the same export in development and CI. Otherwise the bundled subset stays in use.
Updating the bundled specification is a separate maintenance operation: compare the newer export's
wire shapes with the intended subset, review changes, update the fixture deliberately, regenerate the
snapshot with the default command, and commit both changes together. Routine generation and CI do not
fetch a backend export.

Generated types are used throughout the app:

```typescript
import type { User, Organization } from '@/api/types';
```

## Project Structure

```
my-new-app/
├── src/
│   ├── api/                  # API client layer
│   │   ├── generated/        # AUTO-GENERATED types (don't edit)
│   │   ├── client.ts         # Fetch wrapper
│   │   └── users.ts          # API functions by resource
│   ├── auth/                 # Authentication
│   │   ├── context.tsx       # Auth context provider
│   │   └── providers/        # Auth provider implementations
│   ├── components/
│   │   ├── ui/               # shadcn/ui components
│   │   ├── layout/           # Header, Sidebar, Layout
│   │   └── shared/           # Reusable components
│   ├── features/             # Feature modules
│   │   ├── dashboard/
│   │   ├── users/
│   │   └── organizations/
│   ├── hooks/                # Custom React hooks
│   ├── lib/                  # Utilities
│   ├── mocks/                # MSW mocks
│   │   ├── factories/        # Faker.js data factories
│   │   ├── handlers/         # MSW request handlers
│   │   └── browser.ts        # MSW setup
│   ├── App.tsx
│   └── main.tsx
├── tests/                    # E2E tests (Playwright)
├── public/                   # Static assets
├── index.html
├── package.json
├── vite.config.ts
├── tsconfig.json
└── biome.json                # Linting config
```

## Key Patterns

### API Calls with TanStack Query

```typescript
import { useQuery, useMutation } from '@tanstack/react-query';
import { api } from '@/api/client';

// Fetch data
const { data, isLoading } = useQuery({
  queryKey: ['users'],
  queryFn: () => api.users.list(),
});

// Mutate data
const createUser = useMutation({
  mutationFn: (data: UserCreate) => api.users.create(data),
  onSuccess: () => queryClient.invalidateQueries(['users']),
});
```

### Form Validation with Zod

```typescript
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';

const schema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100),
});

function UserForm() {
  const form = useForm({
    resolver: zodResolver(schema),
  });
  // ...
}
```

### Protected Routes

```typescript
import { useAuth } from '@/auth/context';
import { Navigate, Outlet } from 'react-router-dom';

function ProtectedRoute() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) return <LoadingSpinner />;
  if (!isAuthenticated) return <Navigate to="/login" />;

  return <Outlet />;
}
```

## Testing

### Unit Tests (Vitest + Testing Library)

```bash
# Run all tests
npm run test

# Watch mode
npm run test -- --watch

# Coverage
npm run test -- --coverage
```

### E2E Tests (Playwright)

```bash
# Run E2E tests
npm run test:e2e

# UI mode (interactive)
npx playwright test --ui

# Specific test file
npx playwright test tests/users.spec.ts
```

## Environment Variables

```bash
# .env.development
VITE_API_URL=http://localhost:8000
VITE_USE_MOCKS=false

# .env.development (for mock mode - set via npm run dev:mock)
VITE_USE_MOCKS=true

# .env.production
VITE_API_URL=/api

# Auth variables (when auth_enabled=true)
VITE_ORY_SDK_URL=https://your-kratos-instance.example
VITE_ORY_HOSTED_UI=true
VITE_AUTH0_DOMAIN=your-tenant.auth0.com
VITE_AUTH0_CLIENT_ID=your-client-id
```

For local Ory screens set `VITE_ORY_HOSTED_UI=false`. Configure Kratos login
and registration UI URLs as `<app-origin>/login` and
`<app-origin>/registration`, allow the app origin with credentialed CORS, and
use a same-site session cookie. The local forms support password flows with
server-provided labels, validation messages, and dotted identity-trait fields;
other methods are explained as unavailable. Registration without a session
offers a sign-in link. A production build must set `VITE_ORY_HOSTED_UI=false`
itself; the [configuration guide](./CONFIGURATION-GUIDE.md) covers one-step
registration and the production CSP.

<!-- template-only:start -->
## Updating from Template

When the template receives improvements:

```bash
cd my-new-app

# Preview changes
copier update --pretend

# Apply updates
copier update

# Review and resolve conflicts
git diff
git add -A && git commit -m "chore: update from template"
```
<!-- template-only:end -->

## Adding shadcn/ui Components

This project uses shadcn/ui for UI components:

```bash
# Add a new component
npx shadcn@latest add button
npx shadcn@latest add dialog
npx shadcn@latest add form

# Components are added to src/components/ui/
```

## Troubleshooting

### "CORS error when connecting to API"

Before changing CORS, confirm in browser DevTools that requests use same-origin
`/api/...` and Vite forwards the prefix-stripped path to the configured target.
CORS applies to direct cross-origin browser calls; configure it only for that
case:

```python
# FastAPI backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)
```

### "Types don't match backend"

Check the snapshot against the bundled specification:

```bash
npm run check:types
```

For an intentional local backend export, use the same path for both commands:

```bash
OPENAPI_FILE=../specs/openapi.json npm run generate:types
OPENAPI_FILE=../specs/openapi.json npm run check:types
```

After reviewing the intended contract change, regenerate from the selected spec:

```bash
npm run generate:types
```

### "MSW not intercepting requests"

Ensure MSW is started before your app renders. Check `src/main.tsx`:

```typescript
async function enableMocking() {
  if (import.meta.env.VITE_USE_MOCKS === 'true') {
    const { worker } = await import('./mocks/browser');
    return worker.start();
  }
}

enableMocking().then(() => {
  ReactDOM.createRoot(...).render(<App />);
});
```

## Next Steps

- Review [QUICKSTART.md](QUICKSTART.md) for detailed setup
- Check [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md) for advanced configuration
- See [TESTING_GUIDE.md](TESTING_GUIDE.md) for testing best practices

## License

This is free and unencumbered software released into the public domain.
