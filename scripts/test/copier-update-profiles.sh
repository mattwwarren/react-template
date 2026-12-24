# shellcheck shell=bash
# copier-update-profiles.sh - Update fixtures for saved profiles, providers and local files.
# Sourced by copier-update.sh, which provides fail, copy_template, check_answers,
# TEMP_ROOT, TEMPLATE_SOURCE and the minimal and custom destinations.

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
