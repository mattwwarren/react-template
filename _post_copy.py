"""Post-generation tasks for React template.

This script runs automatically after copier generates a new project.
It handles initial setup tasks that would otherwise be manual.
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path


def log_step(message: str) -> None:
    """Print a step message with formatting."""
    print(f"\n{'=' * 60}")
    print(f"  {message}")
    print(f"{'=' * 60}\n")


def log_success(message: str) -> None:
    """Print a success message."""
    print(f"  {message}")


def log_error(message: str) -> None:
    """Print an error message."""
    print(f"  {message}", file=sys.stderr)


def log_warning(message: str) -> None:
    """Print a warning message."""
    print(f"  {message}")


def replace_placeholders(project_name: str) -> None:
    """Replace __PROJECT_NAME__ placeholders in source files."""
    log_step("Step 1/4: Replacing Placeholders")

    # Files that need placeholder replacement
    placeholder_files = [
        "src/components/layout/Header.tsx",
        "src/components/layout/Sidebar.tsx",
        "src/components/layout/MobileSidebar.tsx",
    ]

    replaced_count = 0
    for file_path in placeholder_files:
        path = Path(file_path)
        if not path.exists():
            continue

        content = path.read_text()
        if "__PROJECT_NAME__" in content:
            new_content = content.replace("__PROJECT_NAME__", project_name)
            path.write_text(new_content)
            replaced_count += 1
            log_success(f"Replaced placeholder in {file_path}")

    if replaced_count == 0:
        log_warning("No placeholders found to replace")
    else:
        log_success(f"Replaced placeholders in {replaced_count} files")


def copy_env_file() -> None:
    """Copy .env.example to .env.development.local if it doesn't exist."""
    log_step("Step 2/4: Environment Configuration")

    env_example = Path(".env.example")
    env_file = Path(".env.development.local")

    if not env_example.exists():
        log_warning(".env.example not found - skipping")
        return

    if env_file.exists():
        log_warning(".env.development.local already exists - skipping copy")
        return

    try:
        shutil.copy2(env_example, env_file)
        log_success("Created .env.development.local from .env.example")
        log_warning("Edit .env.development.local to configure your API URL")
    except OSError as exc:
        log_error(f"Failed to copy .env.example: {exc}")


def run_npm_install() -> bool:
    """Install dependencies and report whether npm completed successfully."""
    log_step("Step 3/4: Install Dependencies")

    npm_path = shutil.which("npm")
    if not npm_path:
        log_warning("npm not found - skipping dependency installation")
        log_warning("Install Node.js: https://nodejs.org/")
        log_warning("Then run: npm install")
        return False

    try:
        subprocess.run(
            [npm_path, "install"],
            check=True,
            capture_output=True,
            text=True,
        )
        log_success("Dependencies installed successfully")
        return True
    except subprocess.CalledProcessError as exc:
        log_error(f"Failed to install dependencies: {exc}")
        if exc.stderr:
            print(exc.stderr, file=sys.stderr)
        log_warning("You can manually install later with: npm install")
        return False
    except OSError as exc:
        log_error(f"Unexpected error during npm install: {exc}")
        return False


def init_git() -> None:
    """Initialize git repository if not already initialized."""
    log_step("Step 4/4: Git Repository")

    git_dir = Path(".git")
    if git_dir.exists():
        log_warning("Git repository already exists - skipping init")
        return

    git_path = shutil.which("git")
    if not git_path:
        log_warning("git not found - skipping repository initialization")
        return

    try:
        repository_check = subprocess.run(
            [git_path, "rev-parse", "--show-toplevel"],
            check=False,
            capture_output=True,
        )
        if repository_check.returncode == 0:
            log_warning("Git repository already exists - skipping init")
            return

        subprocess.run(
            [git_path, "init"],
            check=True,
            capture_output=True,
            text=True,
        )
        log_success("Initialized git repository")

        subprocess.run(
            [git_path, "add", "."],
            check=True,
            capture_output=True,
            text=True,
        )

        subprocess.run(
            [git_path, "commit", "-m", "Initial commit from react-template"],
            check=True,
            capture_output=True,
            text=True,
        )
        log_success("Created initial commit")
    except subprocess.CalledProcessError as exc:
        log_error(f"Failed to initialize git: {exc}")
        if exc.stderr:
            print(exc.stderr, file=sys.stderr)
    except OSError as exc:
        log_error(f"Unexpected error during git init: {exc}")


def main() -> int:
    """Run all post-generation tasks.

    Returns:
        0 after setup, 1 when strict validation requires npm installation and
        it fails, or 2 when the required project name is missing. Other setup
        failures remain informational and return 0.
    """
    if len(sys.argv) != 2 or not sys.argv[1].strip():
        log_error("Usage: _post_copy.py <project_name>")
        return 2

    project_name = sys.argv[1]
    print("\n" + "=" * 60)
    print("  React Template - Post-Generation Setup")
    print("=" * 60)

    replace_placeholders(project_name)
    copy_env_file()
    if (
        not run_npm_install()
        and os.environ.get("TEMPLATE_REQUIRE_NPM_INSTALL") == "1"
    ):
        log_error("Strict template validation requires a successful npm install")
        return 1
    init_git()

    print("\n" + "=" * 60)
    print("  Post-generation setup complete!")
    print("=" * 60)

    return 0


if __name__ == "__main__":
    sys.exit(main())
