# Demo Deployment and Template Updates

This document applies to the protected demo profile. The minimal profile does not include Docker, DevSpace or this file.

<!-- template-only:start -->

## Generate an Instance

Create a project from the published `copier` branch or from a local staged source. The runnable checkout itself is not a Copier source.

```bash
# Published Copier template
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-frontend \
  --data project_name="My Frontend" \
  --data profile=demo

# Local staged template
./scripts/templatize.sh
copier copy .templatized my-local-frontend --trust \
  --data project_name="My Local Frontend" \
  --data profile=demo
```

`--trust` allows the reviewed post-copy setup task to create an initial Git commit and install dependencies. The generated project saves its answers in `.copier-answers.yml`.

<!-- template-only:end -->

## Update from the Template

Run `copier update --trust` after choosing the intended template revision. Updates respect the saved answers and keep files you added. Switching profiles is the exception: `--data profile=minimal` deletes the demo and deployment files, including ones you edited. Commit first and review `git status` for deletions.

Switching from `minimal` to `demo` (`--data profile=demo`) fails the size budget and import cycle gates in `scripts/ci-local.sh` and CI. The update adds demo's recorded entries to `scripts/size-budget.json` and `scripts/import-cycles.json`, and both gates reject entries that are not present at the merge base with `origin/main`. Instead, generate a new `demo` project and move your own code into it.

Change an answer with `copier update --trust --data <answer>=<value>`, for example `--data auth_provider=keycloak`.

`.env.development.local` is never overwritten and takes precedence over `.env.development`. After changing `api_url`, `use_mocks` or `auth_provider`, edit or remove the matching `VITE_*` keys there. See [CONFIGURATION-GUIDE.md](CONFIGURATION-GUIDE.md) for the legacy answer mapping.

## DevSpace Deployment

```bash
npm install
devspace dev
```

The local frontend forwards on `http://localhost:5173`. DevSpace keeps the Kubernetes service on port 80. `API_URL` and the mock setting are sourced from the selected environment, with DevSpace env overrides taking precedence.

For the complete stack, start the backend in the shared cluster and set `API_URL` to its in-cluster service URL. Do not put credentials in Copier answers or committed `.env` files.

## Docker Builds

```bash
# Development image uses the generated Vite port
npm run docker:dev

# Production image keeps nginx on container port 8080
npm run docker:prod
```

Production keeps `/api` runtime proxy configuration and the `/health` probe. It does not enable MSW.

## Verification Steps

```bash
npm install
npx playwright install --with-deps
CI=1 scripts/ci-local.sh
```

The full gate checks this project's own inventory.

<!-- template-only:start -->
Template validation also builds the production image, checks Docker health, runs `nginx -t`, and probes `/health`.
<!-- template-only:end -->
