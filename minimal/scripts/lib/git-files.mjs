import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Exit code for "the check itself could not run" (never a pass). */
export const EXIT_CANNOT_RUN = 2;

/** Print a message and stop with the fail-closed exit code. */
export function cannotRun(message) {
  console.error(message);
  process.exit(EXIT_CANNOT_RUN);
}

/**
 * Tracked and untracked-but-not-ignored files matching the pathspecs, read from disk.
 * Fails closed (exit 2) when git cannot list the tree. Files deleted from disk but still
 * in the index are skipped: there is nothing there to check.
 * @param {string[]} pathspecs
 * @param {(path: string) => boolean} [keep]
 * @returns {{path: string, text: string}[]}
 */
export function readTree(pathspecs, keep = () => true) {
  let listing = "";
  try {
    listing = execFileSync(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...pathspecs],
      {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  } catch (err) {
    cannotRun(`cannot list files with git (${err.message.split("\n")[0]}); refusing to call the tree clean`);
  }
  const paths = [...new Set(listing.split("\0").filter(Boolean))].filter(keep).sort();
  const files = [];
  for (const path of paths) {
    try {
      files.push({ path, text: readFileSync(path, "utf8") });
    } catch (err) {
      if (err.code !== "ENOENT") cannotRun(`cannot read ${path}: ${err.message}`);
    }
  }
  return files;
}

const git = (/** @type {string[]} */ ...args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

let selectedBaseline = null;

// <remote>/<branch> or refs/remotes/<remote>/<branch>: every segment starts with a letter, digit or underscore, so
// there is no empty segment, no leading "-" or ".", and no ":", "~", "^", "@{" or whitespace anywhere.
const REMOTE_REF = /^(?:refs\/remotes\/)?([A-Za-z0-9_][A-Za-z0-9._-]*)\/([A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*)$/;

/**
 * Why `ref` cannot be the ref the merge base is taken against, or null when it can. Only a remote-tracking ref
 * qualifies: with HEAD, HEAD~n or a local branch the merge base is the change itself and every ratchet file
 * would be compared with itself.
 * @param {unknown} ref
 * @returns {string | null}
 */
export function baseRefProblem(ref) {
  const hint = `must be a remote-tracking ref such as "origin/main" or "refs/remotes/origin/main" (HEAD, HEAD~n and local branches would compare the ratchet files with themselves)`;
  if (typeof ref !== "string" || ref === "") return `"baseRef" ${hint}`;
  const m = REMOTE_REF.exec(ref);
  const segments = ref.split("/");
  if (!m || m[1] === "refs" || ref.includes("..") || segments.some((s) => s.endsWith(".") || s.endsWith(".lock")))
    return `"baseRef" "${ref}" ${hint}`;
  return null;
}

/** The full refs/remotes/... name, so a local branch or tag of the same short name can never shadow it. */
export const remoteTrackingRef = (/** @type {string} */ baseRef) =>
  baseRef.startsWith("refs/remotes/") ? baseRef : `refs/remotes/${baseRef}`;

/**
 * Select the committed baseline for one read. A missing ref permits first-run mode only in a complete,
 * remote-free repository with no remote-tracking refs and a committed HEAD. Existing refs always require
 * a usable merge base; their failures never fall through to first-run mode.
 * @param {string} path project-relative path of the file being compared
 * @param {string} full normalized remote-tracking ref
 * @param {string} baseRef configured ref, for diagnostics
 * @returns {{full: string, mode: "merge-base" | "first-run", sha: string}}
 */
function selectBaseline(path, full, baseRef) {
  let refExists = true;
  try {
    git("show-ref", "--verify", "--quiet", full);
  } catch (err) {
    if (err.status !== 1) {
      return cannotRun(
        `cannot verify remote-tracking ref ${full} while checking ${path}: ${err.message.split("\n")[0]}`,
      );
    }
    refExists = false;
  }

  if (refExists) {
    let sha = "";
    try {
      sha = git("merge-base", "HEAD", full).trim();
    } catch (err) {
      return cannotRun(
        `cannot find the merge base to check ${path} against ${full}: no usable merge base; fetch ${baseRef} and confirm the checkout has complete history (CI needs fetch-depth: 0): ${err.message.split("\n")[0]}`,
      );
    }
    if (!sha) {
      return cannotRun(
        `cannot find the merge base to check ${path} against ${full}: no usable merge base; fetch ${baseRef} and confirm the checkout has complete history (CI needs fetch-depth: 0)`,
      );
    }
    return { full, mode: "merge-base", sha };
  }

  let remotes = "";
  let trackingRefs = "";
  let shallow = "";
  try {
    remotes = git("remote").trim();
    trackingRefs = git("for-each-ref", "--count=1", "--format=%(refname)", "refs/remotes/").trim();
    shallow = git("rev-parse", "--is-shallow-repository").trim();
  } catch (err) {
    return cannotRun(
      `cannot establish first-run mode while checking ${path} against missing ${full}: could not verify repository state (${err.message.split("\n")[0]})`,
    );
  }
  if (remotes || trackingRefs || shallow !== "false") {
    return cannotRun(
      `cannot find the merge base to check ${path} against: ${full} is missing; first-run mode requires no configured remotes, no remote-tracking refs, and complete history; fetch ${baseRef} (CI needs fetch-depth: 0)`,
    );
  }

  let sha = "";
  try {
    sha = git("rev-parse", "--verify", "HEAD^{commit}").trim();
  } catch (err) {
    return cannotRun(
      `cannot establish first-run baseline for ${path}: HEAD must name a committed, readable commit (${err.message.split("\n")[0]})`,
    );
  }
  if (!sha) return cannotRun(`cannot establish first-run baseline for ${path}: HEAD did not resolve to a commit`);
  return { full, mode: "first-run", sha };
}

/**
 * Read a JSON file from the invocation's immutable committed baseline; null when the file did not exist
 * there yet (bootstrap). Every call reselects the normalized ref, mode and full commit SHA, then requires
 * them to match the first read for this working directory. A first-run selection is allowed only in a
 * complete repository with no configured remotes or remote-tracking refs. Each production gate runs in
 * its own process; the working-directory key also keeps direct reader tests isolated when they change cwd.
 * @param {string} path project-relative path of the file
 * @param {string} [baseRef] configured remote-tracking ref (default origin/main)
 * @returns {any}
 */
export function readJsonAtMergeBase(path, baseRef = "origin/main") {
  const problem = baseRefProblem(baseRef);
  if (problem) return cannotRun(problem);
  const full = remoteTrackingRef(baseRef);
  const current = selectBaseline(path, full, baseRef);
  const cwd = process.cwd();

  if (selectedBaseline?.cwd === cwd) {
    const original = selectedBaseline.selection;
    if (current.full !== original.full || current.mode !== original.mode || current.sha !== original.sha) {
      return cannotRun(
        `baseline changed while checking ${path}: originally ref ${original.full}, mode ${original.mode}, commit ${original.sha}; now ref ${current.full}, mode ${current.mode}, commit ${current.sha}; rerun the gate after Git activity finishes`,
      );
    }
  } else {
    selectedBaseline = { cwd, selection: current };
  }

  const baseline = selectedBaseline.selection;
  if (baseline.mode === "first-run") {
    console.error(
      `first-run baseline: ${baseline.full} is missing while checking ${path}; comparing with committed HEAD ${baseline.sha}`,
    );
  }

  try {
    if (!git("ls-tree", baseline.sha, "--", path).trim()) return null;
    // A revision:path is repo-root-relative unless the path starts with ./.
    return JSON.parse(git("show", `${baseline.sha}:./${path}`));
  } catch (err) {
    return cannotRun(
      `cannot read ${path} at ${baseline.mode} baseline ${baseline.sha}: ${err.message.split("\n")[0]}`,
    );
  }
}
