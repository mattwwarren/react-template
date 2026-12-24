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
MINIMAL_DESTINATION="${DESTINATION}-minimal"
CUSTOM_DESTINATION="${DESTINATION}-custom"
[[ ! -e "$MINIMAL_DESTINATION" && ! -L "$MINIMAL_DESTINATION" ]] || fail "minimal update destination already exists: $MINIMAL_DESTINATION"
[[ ! -e "$CUSTOM_DESTINATION" && ! -L "$CUSTOM_DESTINATION" ]] || fail "custom update destination already exists: $CUSTOM_DESTINATION"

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

copy_template() {
    GIT_CEILING_DIRECTORIES="$SOURCE_ROOT" copier copy "$@"
}

TEMPLATE_REPOSITORY="$TEMP_ROOT/template"
ANSWERS_TEMPLATE='{{ _copier_conf.answers_file }}.jinja'
BOOTSTRAP_MARKER=
BOOTSTRAP_TEMPLATE_FILE=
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
    TAG_DEMO_FILES=$(git -C "$SOURCE_ROOT" ls-tree -r --name-only "$tag" -- demo) \
        || fail "could not inspect demo tree in version tag $tag"
    if ! grep -qxF package.json.jinja <<< "$TAG_ROOT_FILES" && \
        ! grep -qxF demo/package.json.jinja <<< "$TAG_DEMO_FILES"; then
        continue
    fi
    TEMPLATE_TAGS+=("$tag")
done <<< "$TAGS"

if ((${#TEMPLATE_TAGS[@]} > 0)); then
    PREVIOUS_TAG=$(printf '%s\n' "${TEMPLATE_TAGS[@]}" | sort -V | tail -n 1)
    PREVIOUS_TAG_FILES=$(git -C "$SOURCE_ROOT" ls-tree -r --name-only "$PREVIOUS_TAG") \
        || fail "could not inspect selected template tag $PREVIOUS_TAG"
    if ! grep -qxF "$ANSWERS_TEMPLATE" <<< "$PREVIOUS_TAG_FILES" && \
        ! grep -qxF "demo/$ANSWERS_TEMPLATE" <<< "$PREVIOUS_TAG_FILES"; then
        fail "selected template tag $PREVIOUS_TAG is missing its answers template"
    fi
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
    if [[ -f "$TEMPLATE_REPOSITORY/index.html.jinja" ]]; then
        BOOTSTRAP_TEMPLATE_FILE="$TEMPLATE_REPOSITORY/index.html.jinja"
    elif [[ -f "$TEMPLATE_REPOSITORY/demo/index.html.jinja" ]]; then
        BOOTSTRAP_TEMPLATE_FILE="$TEMPLATE_REPOSITORY/demo/index.html.jinja"
    else
        fail "first-release template lacks demo index.html.jinja"
    fi
    BOOTSTRAP_MARKER="<!-- copier-update-test-bootstrap:${TEMP_ROOT##*/} -->"
    printf '\n%s\n' "$BOOTSTRAP_MARKER" >> "$BOOTSTRAP_TEMPLATE_FILE"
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

[[ -f "$TEMPLATE_REPOSITORY/$ANSWERS_TEMPLATE" || -f "$TEMPLATE_REPOSITORY/demo/$ANSWERS_TEMPLATE" ]] \
    || fail "HEAD missing profile answers template: $ANSWERS_TEMPLATE"

PREVIOUS_REVISION=$(git -C "$TEMPLATE_REPOSITORY" describe --tags --always "$PREVIOUS_TAG") \
    || fail "could not describe previous template ref $PREVIOUS_TAG"
HEAD_REVISION=$(git -C "$TEMPLATE_REPOSITORY" describe --tags --always HEAD) \
    || fail "could not describe current template HEAD"
[[ "$PREVIOUS_REVISION" != "$HEAD_REVISION" ]] || fail "previous template and HEAD revisions are not distinct"

FRESH_PROJECT="$TEMP_ROOT/fresh-project"
copy_template "$TEMPLATE_REPOSITORY" "$FRESH_PROJECT" \
    --quiet --defaults --trust --vcs-ref HEAD --data project_name="Test Project" \
    --data profile=demo --data auth_provider=mock \
    || fail "could not generate the fresh HEAD reference project"
copy_template "$TEMPLATE_REPOSITORY" "$DESTINATION" \
    --quiet --defaults --trust --vcs-ref "$PREVIOUS_TAG" --data project_name="Test Project" \
    || fail "could not generate the tagged project from $PREVIOUS_TAG"

check_answers() {
    local project=$1 template=$2 revision=$3 profile=${4:-demo} provider=${5:-mock}
    local name=${6:-Test Project} slug=${7:-test-project} description=${8:-A React frontend application}
    local port=${9:-5173} api_url=${10:-http://localhost:8000} mocks=${11:-true}
    node "$SOURCE_ROOT/scripts/test/template-output.mjs" --update-answers current \
        "$project" "$template" "$revision" "$profile" "$provider" \
        "$name" "$slug" "$description" "$port" "$api_url" "$mocks" \
        || fail "Copier answers did not match expected values for $project"
}

check_answers "$FRESH_PROJECT" "$TEMPLATE_REPOSITORY" "$HEAD_REVISION" demo mock

check_profile_answers() {
    local project=$1 template=$2 revision=$3 profile=$4 provider=$5 name=$6 slug=$7 description=$8 port=$9
    local api_url=${10} mocks=${11}
    check_answers "$project" "$template" "$revision" "$profile" "$provider" "$name" "$slug" \
        "$description" "$port" "$api_url" "$mocks"
}

check_previous_answers() {
    node "$SOURCE_ROOT/scripts/test/template-output.mjs" --update-answers previous "$1" "$2" \
        || fail "legacy Copier answer mapping was invalid for $1"
}

check_previous_answers "$DESTINATION" "$PREVIOUS_REVISION"

[[ "$(git -C "$DESTINATION" rev-parse --show-toplevel)" == "$DESTINATION" ]] \
    || fail "tagged project does not own its Git root"
git -C "$DESTINATION" ls-files --error-unmatch .copier-answers.yml >/dev/null 2>&1 \
    || fail "generated answers file is not tracked in the tagged project HEAD"
[[ -z "$(git -C "$DESTINATION" status --porcelain)" ]] \
    || fail "tagged project is not clean before Copier update"

if [[ -n "$BOOTSTRAP_MARKER" ]]; then
    grep -qF "$BOOTSTRAP_MARKER" "$DESTINATION/index.html" \
        || fail "first-release bootstrap marker was not rendered before update"
fi

ANSWERS_BEFORE="$TEMP_ROOT/answers-before.json"
node "$SOURCE_ROOT/scripts/test/template-output.mjs" --update-answers snapshot \
    "$DESTINATION/.copier-answers.yml" "$ANSWERS_BEFORE" || fail "could not snapshot saved answers before update"

(cd "$DESTINATION" && copier update --quiet --defaults --trust --vcs-ref HEAD) \
    || fail "copier update failed"
(cd "$DESTINATION" && npm install) || fail "npm install failed after updating the demo project"
check_answers "$DESTINATION" "$TEMPLATE_REPOSITORY" "$HEAD_REVISION" demo mock

node "$SOURCE_ROOT/scripts/test/template-output.mjs" --update-answers compare \
    "$DESTINATION/.copier-answers.yml" "$ANSWERS_BEFORE" || fail "saved Copier answers changed during update"

cmp -s "$DESTINATION/index.html" "$FRESH_PROJECT/index.html" \
    || fail "updated index.html does not match the fresh HEAD reference"
for managed in package.json .env.development .env.example vite.config.ts README.md src/App.tsx; do
    cmp -s "$DESTINATION/$managed" "$FRESH_PROJECT/$managed" \
        || fail "updated managed file does not match fresh output: $managed"
done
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
copy_template "$LEGACY_REPOSITORY" "$LEGACY_PROJECT" \
    --quiet --defaults --trust --vcs-ref v0.0.1 --data project_name="Test Project" \
    || fail "could not generate the legacy project"
(cd "$LEGACY_PROJECT" && copier update --quiet --defaults --trust --vcs-ref HEAD) \
    || fail "copier update from the legacy template output failed"
LEGACY_UNMERGED=$(git -C "$LEGACY_PROJECT" ls-files -u) || fail "could not inspect legacy project index"
[[ -z "$LEGACY_UNMERGED" ]] || fail "legacy update left unmerged index entries: $LEGACY_UNMERGED"
# A saved external provider must survive the legacy answer migration.
LEGACY_AUTH_PROJECT="$TEMP_ROOT/legacy-auth-project"
copy_template "$LEGACY_REPOSITORY" "$LEGACY_AUTH_PROJECT" \
    --quiet --defaults --trust --vcs-ref v0.0.1 --data project_name="Test Project" \
    --data auth_enabled=true --data auth_provider=auth0 \
    || fail "could not generate the legacy external-provider project"
grep -qxF 'auth_provider: auth0' "$LEGACY_AUTH_PROJECT/.copier-answers.yml" \
    || fail "legacy external-provider project did not save auth0"
(cd "$LEGACY_AUTH_PROJECT" && copier update --quiet --defaults --trust --vcs-ref HEAD) \
    || fail "copier update of the legacy external-provider project failed"
grep -qxF 'auth_provider: auth0' "$LEGACY_AUTH_PROJECT/.copier-answers.yml" \
    || fail "legacy update lost the saved auth0 provider"
grep -qxF 'profile: demo' "$LEGACY_AUTH_PROJECT/.copier-answers.yml" \
    || fail "legacy update did not map the project to the demo profile"
grep -qxF 'VITE_AUTH_PROVIDER=auth0' "$LEGACY_AUTH_PROJECT/.env.development" \
    || fail "legacy update lost VITE_AUTH_PROVIDER=auth0"

for maintainer_file in _tasks.py _post_copy.py .copier-config.json; do
    for project_directory in "$FRESH_PROJECT" "$LEGACY_PROJECT"; do
        [[ ! -e "$project_directory/$maintainer_file" ]] \
            || fail "$project_directory contains generator file: $maintainer_file"
    done
done

seed_update_fixture() {
    local repository="$1" tag="$2" profile="$3" marker="$4" index
    mkdir -p "$repository"
    git -C "$repository" init -q || fail "could not initialize $profile update template"
    rsync -a --delete --exclude='/.git/' "$TEMPLATE_SOURCE/" "$repository/" \
        || fail "could not seed $profile update template"
    index="$repository/$profile/index.html.jinja"
    [[ -f "$index" ]] || fail "$profile template lacks index.html.jinja"
    python3 - "$index" "$marker" <<'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
path.write_text(path.read_text(encoding="utf-8") + f"\n{sys.argv[2]}\n", encoding="utf-8")
PY
    git -C "$repository" add -A || fail "could not stage $profile update seed"
    git -C "$repository" commit -q -m "Seed $profile update fixture" \
        || fail "could not commit $profile update seed"
    git -C "$repository" tag -a "$tag" -m "$profile update fixture" \
        || fail "could not tag $profile update seed"
    rsync -a --delete --exclude='/.git/' "$TEMPLATE_SOURCE/" "$repository/" \
        || fail "could not stage current $profile template"
    git -C "$repository" add -A || fail "could not stage current $profile template"
    git -C "$repository" commit -q -m "Current $profile template" \
        || fail "could not commit current $profile template"
}

assert_matching_outputs() {
    local updated="$1" fresh="$2" profile="$3"
    local managed=(index.html package.json .env.development .env.example vite.config.ts README.md src/App.tsx)
    if [[ "$profile" == minimal ]]; then
        managed+=(src/mocks/handlers/index.ts)
    fi
    for rel in "${managed[@]}"; do
        cmp -s "$updated/$rel" "$fresh/$rel" || fail "$profile update differs from fresh output: $rel"
    done
}

assert_clean_conflicts() {
    local project="$1" unmerged rejects markers status
    unmerged=$(git -C "$project" ls-files -u) || fail "could not inspect updated project index: $project"
    [[ -z "$unmerged" ]] || fail "updated project has unmerged index entries: $unmerged"
    rejects=$(find "$project" \( -path "$project/.git" -o -path '*/node_modules' \) -prune -o \
        \( -name '*.rej' -o -name '*.orig' -o -name '*.conflict' \) -print) \
        || fail "could not inspect update reject files: $project"
    [[ -z "$rejects" ]] || fail "updated project has reject files: $rejects"
    if markers=$(grep -RInE --exclude-dir=.git --exclude-dir=node_modules '^(<<<<<<< |>>>>>>> )' "$project"); then
        fail "updated project has conflict markers: $markers"
    else
        status=$?
        [[ "$status" -eq 1 ]] || fail "could not scan updated project conflict markers"
    fi
}

# Preserve a selected minimal profile across a later Copier update.
MINIMAL_TEMPLATE="$TEMP_ROOT/minimal-template"
MINIMAL_FRESH="$TEMP_ROOT/minimal-fresh"
MINIMAL_MARKER="<!-- minimal-update-fixture:${TEMP_ROOT##*/} -->"
seed_update_fixture "$MINIMAL_TEMPLATE" v0.0.2 minimal "$MINIMAL_MARKER"
MINIMAL_HEAD=$(git -C "$MINIMAL_TEMPLATE" describe --tags --always HEAD) \
    || fail "could not resolve current minimal template revision"
copy_template "$MINIMAL_TEMPLATE" "$MINIMAL_FRESH" --quiet --defaults --trust --vcs-ref HEAD \
    --data project_name="Minimal Update Project" --data project_slug=minimal-update \
    --data profile=minimal --data description="Minimal Update Project" --data port=4300 \
    --data api_url=http://minimal.example:9000 --data use_mocks=false \
    || fail "could not generate fresh minimal update reference"
copy_template "$MINIMAL_TEMPLATE" "$MINIMAL_DESTINATION" --quiet --defaults --trust --vcs-ref v0.0.2 \
    --data project_name="Minimal Update Project" --data project_slug=minimal-update \
    --data profile=minimal --data description="Minimal Update Project" --data port=4300 \
    --data api_url=http://minimal.example:9000 --data use_mocks=false \
    || fail "could not generate previous minimal profile"
grep -qF "$MINIMAL_MARKER" "$MINIMAL_DESTINATION/index.html" \
    || fail "minimal update bootstrap marker did not render"
(cd "$MINIMAL_DESTINATION" && copier update --quiet --defaults --trust --vcs-ref HEAD) \
    || fail "minimal profile update failed"
(cd "$MINIMAL_DESTINATION" && npm install) || fail "npm install failed after minimal update"
check_profile_answers "$MINIMAL_DESTINATION" "$MINIMAL_TEMPLATE" "$MINIMAL_HEAD" minimal none \
    "Minimal Update Project" minimal-update "Minimal Update Project" 4300 http://minimal.example:9000 false
assert_matching_outputs "$MINIMAL_DESTINATION" "$MINIMAL_FRESH" minimal
if grep -qF "$MINIMAL_MARKER" "$MINIMAL_DESTINATION/index.html"; then
    fail "minimal update bootstrap marker remained"
fi
assert_clean_conflicts "$MINIMAL_DESTINATION"

# Keep an external demo provider, customized local env and downstream-owned file separate from default comparisons.
CUSTOM_TEMPLATE="$TEMP_ROOT/custom-template"
CUSTOM_FRESH="$TEMP_ROOT/custom-fresh"
CUSTOM_MARKER="<!-- custom-update-fixture:${TEMP_ROOT##*/} -->"
seed_update_fixture "$CUSTOM_TEMPLATE" v0.0.3 demo "$CUSTOM_MARKER"
CUSTOM_HEAD=$(git -C "$CUSTOM_TEMPLATE" describe --tags --always HEAD) \
    || fail "could not resolve current custom template revision"
copy_template "$CUSTOM_TEMPLATE" "$CUSTOM_FRESH" --quiet --defaults --trust --vcs-ref HEAD \
    --data project_name="External Provider Update" --data project_slug=external-update \
    --data profile=demo --data auth_provider=auth0 --data description="Saved provider update" \
    --data port=4000 --data api_url=http://auth-api.example:9000 --data use_mocks=false \
    || fail "could not generate fresh external-provider update reference"
copy_template "$CUSTOM_TEMPLATE" "$CUSTOM_DESTINATION" --quiet --defaults --trust --vcs-ref v0.0.3 \
    --data project_name="External Provider Update" --data project_slug=external-update \
    --data profile=demo --data auth_provider=auth0 --data description="Saved provider update" \
    --data port=4000 --data api_url=http://auth-api.example:9000 --data use_mocks=false \
    || fail "could not generate external-provider demo"
grep -qF "$CUSTOM_MARKER" "$CUSTOM_DESTINATION/index.html" \
    || fail "custom update bootstrap marker did not render"
python3 - "$CUSTOM_DESTINATION" <<'PY'
import sys
from pathlib import Path

root = Path(sys.argv[1])
(root / ".env.development.local").write_text(
    "VITE_API_URL=http://local.override.example:9001\nVITE_USE_MOCKS=false\nCUSTOM_SETTING=keep-me\n",
    encoding="utf-8",
)
(root / "src/downstream-owned.ts").write_text(
    "export const downstreamOwned = 'preserve this file'\n",
    encoding="utf-8",
)
PY
git -C "$CUSTOM_DESTINATION" add -f .env.development.local src/downstream-owned.ts \
    || fail "could not stage downstream-owned update fixtures"
git -C "$CUSTOM_DESTINATION" commit -q -m "Add downstream-owned files" \
    || fail "could not commit downstream-owned update fixtures"
CUSTOM_ENV_BEFORE=$(sha256sum "$CUSTOM_DESTINATION/.env.development.local" | cut -d ' ' -f 1)
(cd "$CUSTOM_DESTINATION" && copier update --quiet --defaults --trust --vcs-ref HEAD) \
    || fail "external-provider demo update failed"
(cd "$CUSTOM_DESTINATION" && npm install) || fail "npm install failed after external-provider update"
check_profile_answers "$CUSTOM_DESTINATION" "$CUSTOM_TEMPLATE" "$CUSTOM_HEAD" demo auth0 \
    "External Provider Update" external-update "Saved provider update" 4000 http://auth-api.example:9000 false
assert_matching_outputs "$CUSTOM_DESTINATION" "$CUSTOM_FRESH" demo
[[ -f "$CUSTOM_DESTINATION/src/downstream-owned.ts" ]] \
    || fail "Copier update removed the downstream-owned file"
grep -qF "preserve this file" "$CUSTOM_DESTINATION/src/downstream-owned.ts" \
    || fail "Copier update changed the downstream-owned file"
CUSTOM_ENV_AFTER=$(sha256sum "$CUSTOM_DESTINATION/.env.development.local" | cut -d ' ' -f 1)
[[ "$CUSTOM_ENV_AFTER" == "$CUSTOM_ENV_BEFORE" ]] \
    || fail "Copier update overwrote the customized local env file"
if grep -qF "$CUSTOM_MARKER" "$CUSTOM_DESTINATION/index.html"; then
    fail "external-provider update bootstrap marker remained"
fi
assert_clean_conflicts "$CUSTOM_DESTINATION"

# Switching profiles removes demo files, edited ones included, as the guides warn.
# Files the project added itself must survive.
SWITCH_PROJECT="$TEMP_ROOT/switch-project"
copy_template "$CUSTOM_TEMPLATE" "$SWITCH_PROJECT" --quiet --defaults --trust --skip-tasks --vcs-ref HEAD \
    --data project_name="Profile Switch" --data profile=demo --data auth_provider=mock \
    || fail "could not generate the profile-switch project"
printf '\n# local edit\n' >> "$SWITCH_PROJECT/docker/Dockerfile"
printf "export const mine = 'keep'\n" > "$SWITCH_PROJECT/src/features/mine.ts"
git -C "$SWITCH_PROJECT" init -q || fail "could not initialize the profile-switch project"
git -C "$SWITCH_PROJECT" add -A || fail "could not stage the profile-switch project"
git -C "$SWITCH_PROJECT" commit -q -m "Customize the demo" || fail "could not commit the profile-switch project"
(cd "$SWITCH_PROJECT" && copier update --quiet --defaults --trust --skip-tasks --vcs-ref HEAD --data profile=minimal) \
    || fail "profile switch update failed"
grep -qxF 'profile: minimal' "$SWITCH_PROJECT/.copier-answers.yml" || fail "profile switch was not saved"
[[ ! -e "$SWITCH_PROJECT/docker/Dockerfile" ]] || fail "profile switch kept the demo Dockerfile"
[[ -f "$SWITCH_PROJECT/src/features/mine.ts" ]] || fail "profile switch removed a downstream-owned file"
assert_clean_conflicts "$SWITCH_PROJECT"

printf 'Copier updates passed: %s -> HEAD (%s -> %s), plus minimal, external-provider and profile-switch fixtures\n' \
    "$PREVIOUS_TAG" "$PREVIOUS_REVISION" "$HEAD_REVISION"
