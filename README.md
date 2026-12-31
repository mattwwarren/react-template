# React Template (Copier Branch)

This branch contains the Copier template version of react-template.

## Usage

Create a new project from this template:

```bash
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-demo-project \
  --data project_name="My Demo Project" --data profile=demo
```

Choose the public minimal profile explicitly:

```bash
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-minimal-project \
  --data project_name="My Minimal Project" --data profile=minimal
```

`--trust` allows the reviewed template's post-copy setup code to run.
Use it only with a template revision you trust. The runnable main checkout
is not a Copier source; stage a local source with `./scripts/templatize.sh`.

For a protected demo with an external development provider:

```bash
copier copy gh:mattwwarren/react-template --vcs-ref copier --trust my-demo-project \
  --data project_name="My Dashboard" --data profile=demo \
  --data auth_provider=ory
```

## Template Variables

See `copier.yaml` for all available configuration options.

## Source

This branch is auto-generated from the main branch.
Do not edit this branch directly - make changes in main and they will be
published here automatically after validation passes. A published release
also adds its version tag.

See the [main branch](https://github.com/mattwwarren/react-template) for
development instructions and contribution guidelines.
