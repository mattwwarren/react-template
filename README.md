# React Template

React UI project for consuming FastAPI backends.

## Overview

This project provides a production-ready React frontend that integrates with the [FastAPI backend](../fastapi-template). It demonstrates:

- Type-safe API consumption (generated from OpenAPI)
- Authentication UI (Ory, Auth0, Keycloak, Cognito)
- Mock-first development (MSW + Faker.js)
- Modern React patterns (TanStack Query, React Router 6)
- Full DevOps (Docker, DevSpace)

## Quick Start

```bash
# Development with mocks (no backend needed)
npm install
npm run dev:mock

# Development with real API
VITE_USE_MOCKS=false npm run dev
```

Vite proxies same-origin `/api` to `VITE_API_URL`; edit `.env.development.local` and restart for overrides.
See [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md) for precedence and production settings.

The repository includes a generated API type snapshot, so `npm run build` works without a running
backend or a sibling checkout. `npm run check:types` verifies the snapshot against the bundled,
backend-derived OpenAPI subset. `npm run generate:types` refreshes the snapshot from that specification.

For a project using a local backend export, pass the same file to generation and verification:

```bash
OPENAPI_FILE=../specs/openapi.json npm run generate:types
OPENAPI_FILE=../specs/openapi.json npm run check:types
```

A full backend export may generate additional schemas and API paths. Projects that adopt those generated
types should select that same export consistently in development and CI. Without that choice, the
bundled subset stays in use. Updating that subset is a separate maintenance change: compare a
newer backend export's wire shapes, review intended schema changes, update the fixture, regenerate the
snapshot with the default command, and commit both reviewed files together. Routine generation and CI
never refresh the fixture from a backend.

## Technology Stack

| Layer | Technology |
|-------|------------|
| Build | Vite 8 |
| Framework | React 19 + TypeScript |
| Styling | Tailwind CSS + shadcn/ui |
| State | TanStack Query |
| Forms | React Hook Form + Zod |
| Testing | Vitest + Playwright |
| Container | Docker (multi-stage) |
| Orchestration | DevSpace |

---

<!-- template-only:start -->
## Create New Project from Template

Use [Copier](https://copier.readthedocs.io/) to generate a new project:

### Quick Start

Use Node.js 24 and the npm version pinned in `package.json`'s `packageManager`
field. The Copier post-copy task creates an initial Git commit, so configure a
Git author identity before generating the project:

```bash
# Check Node.js and npm
node --version
npm --version

# Configure Git identity if you have not already
git config --global user.name "Your Name"
git config --global user.email "you@example.com"

# Install Copier
pipx install copier

# Generate a standalone project; project_name is required
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-project \
  --data project_name="My Project"
cd my-project

# Install dependencies and Playwright browsers, then run the generated project's full gate
npm install
npx playwright install --with-deps
CI=1 scripts/ci-local.sh

# Generate with custom options
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust another-project \
  --data project_name="My Dashboard" \
  --data auth_enabled=true \
  --data auth_provider=ory
```

`--trust` lets Copier run post-copy code from the selected template revision,
including its setup task. Use it only with a template revision you have
reviewed and trust. The default command writes a separate `my-project`
directory with its own Git repository.

### Available Variables

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `project_name` | string | required | Project name (e.g., "User Dashboard") |
| `project_slug` | string | auto | Package name (lowercase with hyphens) |
| `description` | string | "A React frontend application" | Brief project description |
| `port` | int | 5173 | Development server port |
| `api_url` | string | "http://localhost:8000" | Backend API URL |
| `auth_enabled` | bool | false | Enable authentication |
| `auth_provider` | choice | none | Auth provider: none, ory, auth0, keycloak, cognito |
| `ory_hosted_ui` | bool | true | Use hosted Ory login; false adds local Kratos login and registration screens |
| `use_mocks` | bool | true | Include MSW mocks for standalone development |

### Troubleshooting Template Generation

**"Invalid template" error:**
- Ensure you're using `--vcs-ref copier` to pull from the template branch

**npm install fails:**
- Ensure you use Node.js 24 or later and the npm version pinned in
  `package.json`'s `packageManager` field

**API type check reports a stale snapshot:**
- Review the selected specification and intended contract change, then run `npm run generate:types`.
  When updating the bundled subset, commit the reviewed fixture and snapshot changes together.
- For an integrated project using a local backend export, set `OPENAPI_FILE` to that export for both `npm run generate:types` and `npm run check:types`.
<!-- template-only:end -->

---

## Deployment Options

This project supports two deployment modes:

### Option A: Independent Deployment (Default)

Run the frontend standalone with its own k3d cluster. Best for:
- Frontend-only development with MSW mocks
- CI/CD pipelines testing frontend in isolation
- Teams working primarily on UI

```bash
cd react-template

# Start local k3d cluster with frontend only
devspace dev

# Access at http://localhost:5173
```

**Configuration:**
- Cluster and namespace default to the same DNS-safe label derived from the project slug.
- The label is lowercase; dots and underscores become hyphens, unsupported characters are removed, and the result is capped at 32 characters because k3d rejects longer cluster names.
- Set `CLUSTER_NAME` and `NAMESPACE` explicitly for a shared cluster or when another project resolves to the same label.
- `devspace.yaml` sets the default `API_URL`; set the environment variable to point at another backend.
<!-- template-only:start -->
- The runnable checkout points `API_URL` at its sibling API service in the checkout namespace. Generated projects use the Copier `api_url` answer instead, defaulting to `http://localhost:8000`.
<!-- template-only:end -->
- Set `VITE_USE_MOCKS=true` for mock data

### Option B: Full-Stack Deployment

Run alongside the backend in a shared cluster. Best for:
- Integration testing
- E2E development
- Staging/production environments

**Method 1: Shared Cluster (Manual)**
```bash
# Terminal 1: Start backend
cd fastapi-template
CLUSTER_NAME=fullstack devspace dev

# Terminal 2: Start frontend (same cluster)
cd react-template
CLUSTER_NAME=fullstack API_URL=http://fastapi-template.backend.svc.cluster.local devspace dev
# Replace "backend" with the namespace containing the API service if needed.
```

**Method 2: Workspace DevSpace (Recommended)**
```bash
# From workspace root
cd meta-work
devspace dev

# Starts both services in coordinated cluster
# Frontend: http://localhost:5173
# Backend: http://localhost:8000
```

See [Workspace DevSpace Configuration](#workspace-devspace-configuration) below.

---

## DevSpace Commands

| Command | Description |
|---------|-------------|
| `devspace dev` | Start development with hot reload |
| `devspace run build-prod` | Build production Docker image |
| `devspace run k3d-down` | Delete local k3d cluster |

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `CLUSTER_NAME` | `react-template` | DNS-safe label derived from the project slug |
| `NAMESPACE` | `react-template` | Same DNS-safe label as `CLUSTER_NAME` |
| `API_URL` | Set in `devspace.yaml` | Backend API URL |
| `VITE_USE_MOCKS` | `false` | Enable MSW mock handlers |

---

## Docker Builds

### Development Build
```bash
docker build -f docker/Dockerfile --target dev -t react-template:dev .
docker run -p 5173:5173 -v $(pwd)/src:/app/src react-template:dev
```

### Production Build
```bash
docker build -f docker/Dockerfile --target prod -t react-template:prod .
docker run -p 8080:80 -e API_URL=http://api.example.com react-template:prod
```

The production build:
- Multi-stage: builds static assets, serves via nginx
- Runtime API_URL configuration via nginx environment substitution
- Health check endpoint at `/health`
- Gzipped assets with proper cache headers

---

## Workspace DevSpace Configuration

For full-stack development, use the workspace-level `devspace.yaml` at the repository root:

```yaml
# meta-work/devspace.yaml
version: v2beta1
name: "meta_workspace"

# Orchestrates both frontend and backend
# See workspace root for full configuration
```

**Features:**
- Single `devspace dev` command starts both services
- Shared k3d cluster with proper networking
- Coordinated port mapping (5173 for UI, 8000 for API)
- Frontend auto-configured to reach backend via in-cluster DNS

---

## Testing

```bash
# Unit tests with Vitest
npm test

# E2E tests with Playwright
npm run test:e2e

# Coverage report
npm run test:coverage
```

The required coverage check is the `gate` job in the `CI` workflow. It enforces a global minimum of 80% for lines, functions, branches and statements; `image-smoke` is the companion job.
<!-- template-only:start -->
After `CI` is green on `main`, an operator must add `gate` and `image-smoke` to the required status checks in branch protection.
<!-- template-only:end -->

## Documentation

- [CLAUDE.md](./CLAUDE.md) - Development patterns and conventions

## License

MIT
