#!/usr/bin/env bash
set -euo pipefail

fail() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

if [[ $# -ne 2 ]]; then
    fail "usage: $0 <templatized-output> <generated-project-destination>"
fi

TEMPLATE_OUTPUT_INPUT=$1
DESTINATION_INPUT=$2
[[ -d "$TEMPLATE_OUTPUT_INPUT" ]] || fail "templatized output directory not found: $TEMPLATE_OUTPUT_INPUT"
TEMPLATE_SOURCE=$(cd "$TEMPLATE_OUTPUT_INPUT" && pwd -P) || fail "could not resolve templatized output: $TEMPLATE_OUTPUT_INPUT"
SOURCE_ROOT=$(git -C "$TEMPLATE_SOURCE" rev-parse --show-toplevel) || fail "templatized output is not inside a Git worktree: $TEMPLATE_SOURCE"
SOURCE_ROOT=$(cd "$SOURCE_ROOT" && pwd -P) || fail "could not resolve source Git root"

SHALLOW_REPOSITORY=$(git -C "$SOURCE_ROOT" rev-parse --is-shallow-repository) || fail "could not inspect source Git history"
[[ "$SHALLOW_REPOSITORY" == false ]] || fail "source Git history is shallow; fetch full history and tags before running this test"

DESTINATION_PARENT_INPUT=$(dirname -- "$DESTINATION_INPUT")
DESTINATION_NAME=$(basename -- "$DESTINATION_INPUT")
[[ "$DESTINATION_NAME" != . && "$DESTINATION_NAME" != / ]] || fail "destination must name a new directory"
[[ -d "$DESTINATION_PARENT_INPUT" ]] || fail "destination parent directory not found: $DESTINATION_PARENT_INPUT"
DESTINATION_PARENT=$(cd "$DESTINATION_PARENT_INPUT" && pwd -P) || fail "could not resolve destination parent"
DESTINATION="$DESTINATION_PARENT/$DESTINATION_NAME"
[[ ! -e "$DESTINATION" && ! -L "$DESTINATION" ]] || fail "destination already exists: $DESTINATION"

TEMP_ROOT=$(mktemp -d "${TMPDIR:-/tmp}/copier-update.XXXXXXXX") || fail "could not create temporary directory"
cleanup() {
    rm -rf -- "$TEMP_ROOT"
}
trap cleanup EXIT

export HOME="$TEMP_ROOT/home"
export XDG_CONFIG_HOME="$HOME/.config"
export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL="$HOME/.gitconfig"
export GIT_TERMINAL_PROMPT=0
export GIT_AUTHOR_NAME="Copier update test"
export GIT_AUTHOR_EMAIL="copier-update-test@example.invalid"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME"
export GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
mkdir -p "$HOME" "$XDG_CONFIG_HOME"
git config --global init.defaultBranch main
git config --global user.name "$GIT_AUTHOR_NAME"
git config --global user.email "$GIT_AUTHOR_EMAIL"

TEMPLATE_REPOSITORY="$TEMP_ROOT/template"
ANSWERS_TEMPLATE='{{ _copier_conf.answers_file }}.jinja'
BOOTSTRAP_MARKER=
mkdir -p "$TEMPLATE_REPOSITORY"

TAGS=$(git -C "$SOURCE_ROOT" tag --list) || fail "could not list source tags"
TEMPLATE_TAGS=()
while IFS= read -r tag; do
    [[ "$tag" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+$ ]] || continue
    git -C "$SOURCE_ROOT" cat-file -e "${tag}^{commit}" 2>/dev/null \
        || fail "could not resolve version tag $tag"
    TAG_ROOT_FILES=$(git -C "$SOURCE_ROOT" ls-tree --name-only "$tag") \
        || fail "could not inspect version tag $tag"
    grep -qxF copier.yaml <<< "$TAG_ROOT_FILES" || continue
    grep -qxF package.json.jinja <<< "$TAG_ROOT_FILES" || continue
    TEMPLATE_TAGS+=("$tag")
done <<< "$TAGS"

if ((${#TEMPLATE_TAGS[@]} > 0)); then
    PREVIOUS_TAG=$(printf '%s\n' "${TEMPLATE_TAGS[@]}" | sort -V | tail -n 1)
    PREVIOUS_TAG_FILES=$(git -C "$SOURCE_ROOT" ls-tree --name-only "$PREVIOUS_TAG") \
        || fail "could not inspect selected template tag $PREVIOUS_TAG"
    grep -qxF "$ANSWERS_TEMPLATE" <<< "$PREVIOUS_TAG_FILES" \
        || fail "selected template tag $PREVIOUS_TAG is missing answers template: $ANSWERS_TEMPLATE"
    git -C "$TEMPLATE_REPOSITORY" init -q || fail "could not initialize temporary template repository"
    git -C "$TEMPLATE_REPOSITORY" fetch --no-tags "$SOURCE_ROOT" \
        "refs/tags/$PREVIOUS_TAG:refs/tags/$PREVIOUS_TAG" \
        || fail "could not import selected template tag $PREVIOUS_TAG"
    git -C "$TEMPLATE_REPOSITORY" checkout -q -b template-test "$PREVIOUS_TAG" \
        || fail "could not check out selected template tag $PREVIOUS_TAG"
    printf 'Using previous published template tag: %s\n' "$PREVIOUS_TAG"
else
    printf '%s\n' 'No stable version tag contains published Copier output; exercising first-release coverage.'
    git -C "$TEMPLATE_REPOSITORY" init -q || fail "could not initialize temporary template repository"
    rsync -a --delete --exclude='/.git/' "$TEMPLATE_SOURCE/" "$TEMPLATE_REPOSITORY/" \
        || fail "could not seed first-release template fixture"
    [[ -f "$TEMPLATE_REPOSITORY/index.html.jinja" ]] || fail "first-release template lacks index.html.jinja"
    BOOTSTRAP_MARKER="<!-- copier-update-test-bootstrap:${TEMP_ROOT##*/} -->"
    printf '\n%s\n' "$BOOTSTRAP_MARKER" >> "$TEMPLATE_REPOSITORY/index.html.jinja"
    git -C "$TEMPLATE_REPOSITORY" add -A || fail "could not stage first-release template fixture"
    git -C "$TEMPLATE_REPOSITORY" commit -q -m "Seed first-release Copier update fixture" \
        || fail "could not commit first-release template fixture"
    PREVIOUS_TAG=v0.0.1
    git -C "$TEMPLATE_REPOSITORY" tag -a "$PREVIOUS_TAG" -m "First-release Copier update fixture" \
        || fail "could not tag first-release template fixture"
fi

rsync -a --delete --exclude='/.git/' "$TEMPLATE_SOURCE/" "$TEMPLATE_REPOSITORY/" \
    || fail "could not mirror current templatized output"
git -C "$TEMPLATE_REPOSITORY" add -A || fail "could not stage current template output"
git -C "$TEMPLATE_REPOSITORY" commit -q --allow-empty -m "Prepare current template HEAD for update test" \
    || fail "could not commit current template HEAD"

[[ -f "$TEMPLATE_REPOSITORY/$ANSWERS_TEMPLATE" ]] \
    || fail "HEAD missing literal answers template: $ANSWERS_TEMPLATE"

PREVIOUS_REVISION=$(git -C "$TEMPLATE_REPOSITORY" describe --tags --always "$PREVIOUS_TAG") \
    || fail "could not describe previous template ref $PREVIOUS_TAG"
HEAD_REVISION=$(git -C "$TEMPLATE_REPOSITORY" describe --tags --always HEAD) \
    || fail "could not describe current template HEAD"
[[ "$PREVIOUS_REVISION" != "$HEAD_REVISION" ]] || fail "previous template and HEAD revisions are not distinct"

FRESH_PROJECT="$TEMP_ROOT/fresh-project"
copier copy "$TEMPLATE_REPOSITORY" "$FRESH_PROJECT" \
    --quiet --defaults --trust --vcs-ref HEAD --data project_name="Test Project" \
    || fail "could not generate the fresh HEAD reference project"
copier copy "$TEMPLATE_REPOSITORY" "$DESTINATION" \
    --quiet --defaults --trust --vcs-ref "$PREVIOUS_TAG" --data project_name="Test Project" \
    || fail "could not generate the tagged project from $PREVIOUS_TAG"

check_answers() {
    local project_directory=$1
    local expected_revision=$2
    (cd "$TEMP_ROOT" && uv run --with pyyaml python - "$project_directory" "$TEMPLATE_REPOSITORY" "$expected_revision" <<'PY'
import json
import sys
from pathlib import Path

import yaml

project = Path(sys.argv[1])
template = str(Path(sys.argv[2]).resolve())
expected_revision = sys.argv[3]
answers_path = project / ".copier-answers.yml"
answers = yaml.safe_load(answers_path.read_text(encoding="utf-8"))
if not isinstance(answers, dict):
    raise SystemExit(f"{answers_path} did not contain a YAML mapping")

expected = {
    "_src_path": template,
    "_commit": expected_revision,
    "project_name": "Test Project",
    "description": "A React frontend application",
    "port": 5173,
    "api_url": "http://localhost:8000",
    "auth_enabled": False,
    "use_mocks": True,
}
for key, value in expected.items():
    if answers.get(key) != value:
        raise SystemExit(f"{answers_path}: expected {key}={value!r}, got {answers.get(key)!r}")

if type(answers.get("port")) is not int:
    raise SystemExit(f"{answers_path}: port must be an integer")
for key in ("auth_enabled", "use_mocks"):
    if type(answers.get(key)) is not bool:
        raise SystemExit(f"{answers_path}: {key} must be a boolean")
if answers.get("project_slug", "test-project") != "test-project":
    raise SystemExit(f"{answers_path}: project_slug did not resolve to test-project")

package = json.loads((project / "package.json").read_text(encoding="utf-8"))
if package.get("name") != "test-project":
    raise SystemExit(f"{project / 'package.json'}: project slug is not test-project")
if package.get("description") != expected["description"]:
    raise SystemExit(f"{project / 'package.json'}: description does not match saved answer")
PY
    ) || fail "Copier answers did not match expected values for $project_directory"
}

check_answers "$FRESH_PROJECT" "$HEAD_REVISION"
check_answers "$DESTINATION" "$PREVIOUS_REVISION"

DESTINATION_ROOT=$(git -C "$DESTINATION" rev-parse --show-toplevel) \
    || fail "tagged project has no Git root"
[[ "$(cd "$DESTINATION_ROOT" && pwd -P)" == "$DESTINATION" ]] \
    || fail "tagged project does not own its Git root: $DESTINATION_ROOT"
git -C "$DESTINATION" ls-files --error-unmatch .copier-answers.yml >/dev/null 2>&1 \
    || fail "generated answers file is not tracked in the tagged project HEAD"
[[ -z "$(git -C "$DESTINATION" status --porcelain)" ]] \
    || fail "tagged project is not clean before Copier update"

if [[ -n "$BOOTSTRAP_MARKER" ]]; then
    grep -qF "$BOOTSTRAP_MARKER" "$DESTINATION/index.html" \
        || fail "first-release bootstrap marker was not rendered before update"
fi

ANSWERS_BEFORE="$TEMP_ROOT/answers-before.json"
(cd "$TEMP_ROOT" && uv run --with pyyaml python - "$DESTINATION/.copier-answers.yml" "$ANSWERS_BEFORE" <<'PY'
import json
import sys
from pathlib import Path

import yaml

answers = yaml.safe_load(Path(sys.argv[1]).read_text(encoding="utf-8"))
answers.pop("_commit", None)
Path(sys.argv[2]).write_text(json.dumps(answers, sort_keys=True), encoding="utf-8")
PY
) || fail "could not snapshot saved answers before update"

(cd "$DESTINATION" && copier update --quiet --defaults --trust --vcs-ref HEAD) \
    || fail "copier update failed"
check_answers "$DESTINATION" "$HEAD_REVISION"

(cd "$TEMP_ROOT" && uv run --with pyyaml python - "$DESTINATION/.copier-answers.yml" "$ANSWERS_BEFORE" <<'PY'
import json
import sys
from pathlib import Path

import yaml

answers = yaml.safe_load(Path(sys.argv[1]).read_text(encoding="utf-8"))
answers.pop("_commit", None)
before = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
if answers != before:
    raise SystemExit("saved Copier answers changed during update")
PY
) || fail "saved Copier answers changed during update"

cmp -s "$DESTINATION/index.html" "$FRESH_PROJECT/index.html" \
    || fail "updated index.html does not match the fresh HEAD reference"
if [[ -n "$BOOTSTRAP_MARKER" ]] && grep -qF "$BOOTSTRAP_MARKER" "$DESTINATION/index.html"; then
    fail "first-release bootstrap marker remained after Copier update"
fi

UNMERGED=$(git -C "$DESTINATION" ls-files -u) || fail "could not inspect generated project index"
[[ -z "$UNMERGED" ]] || fail "Copier update left unmerged index entries: $UNMERGED"
REJECT_FILES=$(find "$DESTINATION" \( -path "$DESTINATION/.git" -o -path '*/node_modules' \) -prune -o \
    \( -name '*.rej' -o -name '*.orig' -o -name '*.conflict' \) -print) \
    || fail "could not search for reject files"
[[ -z "$REJECT_FILES" ]] || fail "Copier update left reject files: $REJECT_FILES"
if CONFLICT_MARKERS=$(grep -RInE --exclude-dir=.git --exclude-dir=node_modules '^(<<<<<<< |>>>>>>> )' "$DESTINATION"); then
    fail "Copier update left inline conflict markers: $CONFLICT_MARKERS"
else
    GREP_STATUS=$?
    [[ "$GREP_STATUS" -eq 1 ]] || fail "could not scan generated project for conflict markers"
fi

# Projects generated before the generator moved out of the template run
# `python3 _tasks.py` again while Copier re-renders their old revision under the
# current `_exclude` list, so an update from that output has to keep working.
LEGACY_REVISION=c7cb617
git -C "$SOURCE_ROOT" cat-file -e "${LEGACY_REVISION}^{commit}" 2>/dev/null \
    || fail "legacy template revision $LEGACY_REVISION is not in the source Git history"
LEGACY_SOURCE="$TEMP_ROOT/legacy-source"
LEGACY_OUTPUT="$TEMP_ROOT/legacy-output"
LEGACY_REPOSITORY="$TEMP_ROOT/legacy-template"
LEGACY_PROJECT="$TEMP_ROOT/legacy-project"
mkdir -p "$LEGACY_SOURCE" "$LEGACY_REPOSITORY"
git -C "$SOURCE_ROOT" archive "$LEGACY_REVISION" | tar -x -C "$LEGACY_SOURCE" \
    || fail "could not export legacy revision $LEGACY_REVISION"
bash "$LEGACY_SOURCE/scripts/templatize.sh" "$LEGACY_OUTPUT" >/dev/null \
    || fail "could not templatize legacy revision $LEGACY_REVISION"
git -C "$LEGACY_REPOSITORY" init -q || fail "could not initialize legacy template repository"
rsync -a --exclude='/.git/' "$LEGACY_OUTPUT/" "$LEGACY_REPOSITORY/" || fail "could not seed legacy template"
git -C "$LEGACY_REPOSITORY" add -A || fail "could not stage legacy template"
git -C "$LEGACY_REPOSITORY" commit -q -m "Legacy template output" || fail "could not commit legacy template"
git -C "$LEGACY_REPOSITORY" tag -a v0.0.1 -m "Legacy template output" || fail "could not tag legacy template"
rsync -a --delete --exclude='/.git/' "$TEMPLATE_SOURCE/" "$LEGACY_REPOSITORY/" \
    || fail "could not mirror current templatized output over the legacy template"
git -C "$LEGACY_REPOSITORY" add -A || fail "could not stage current template over legacy"
git -C "$LEGACY_REPOSITORY" commit -q -m "Current template output" || fail "could not commit current template over legacy"
copier copy "$LEGACY_REPOSITORY" "$LEGACY_PROJECT" \
    --quiet --defaults --trust --vcs-ref v0.0.1 --data project_name="Test Project" \
    || fail "could not generate the legacy project"
(cd "$LEGACY_PROJECT" && copier update --quiet --defaults --trust --vcs-ref HEAD) \
    || fail "copier update from the legacy template output failed"
LEGACY_UNMERGED=$(git -C "$LEGACY_PROJECT" ls-files -u) || fail "could not inspect legacy project index"
[[ -z "$LEGACY_UNMERGED" ]] || fail "legacy update left unmerged index entries: $LEGACY_UNMERGED"
for maintainer_file in _tasks.py _post_copy.py .copier-config.json; do
    for project_directory in "$FRESH_PROJECT" "$LEGACY_PROJECT"; do
        [[ ! -e "$project_directory/$maintainer_file" ]] \
            || fail "$project_directory contains generator file: $maintainer_file"
    done
done

printf 'Copier update passed: %s -> HEAD (%s -> %s)\n' \
    "$PREVIOUS_TAG" "$PREVIOUS_REVISION" "$HEAD_REVISION"
