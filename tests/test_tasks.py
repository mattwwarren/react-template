"""Tests for post-generation tasks."""

import contextlib
import importlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
tasks = importlib.import_module("_post_copy")
init_git = tasks.init_git


class PostGenerationTaskTests(unittest.TestCase):
    def setUp(self) -> None:
        self.original_cwd = Path.cwd()
        self.original_environment = os.environ.copy()
        self.temporary_root = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_root.cleanup)
        self.addCleanup(os.chdir, self.original_cwd)
        self.addCleanup(self._restore_environment)

        temp_path = Path(self.temporary_root.name).resolve()
        for name in tuple(os.environ):
            if name.startswith("GIT_"):
                del os.environ[name]
        os.environ.pop("TEMPLATE_REQUIRE_NPM_INSTALL", None)

        os.environ.update(
            {
                "HOME": str(temp_path / "home"),
                "GIT_CEILING_DIRECTORIES": str(temp_path),
                "GIT_CONFIG_NOSYSTEM": "1",
                "GIT_AUTHOR_NAME": "Test User",
                "GIT_AUTHOR_EMAIL": "test@example.invalid",
                "GIT_COMMITTER_NAME": "Test User",
                "GIT_COMMITTER_EMAIL": "test@example.invalid",
            }
        )
        Path(os.environ["HOME"]).mkdir()

    def _restore_environment(self) -> None:
        os.environ.clear()
        os.environ.update(self.original_environment)

    def run_git(self, *args: str, cwd: Path) -> str:
        result = subprocess.run(
            ["git", *args],
            cwd=cwd,
            check=True,
            capture_output=True,
            text=True,
        )
        return result.stdout.strip()

    def create_project(self, name: str, *, preinstall: str | None = None) -> Path:
        project = Path(self.temporary_root.name) / name
        project.mkdir()
        package = {
            "name": "generated-test-project",
            "version": "1.0.0",
            "private": True,
        }
        if preinstall is not None:
            package["scripts"] = {"preinstall": preinstall}
        (project / "package.json").write_text(
            json.dumps(package), encoding="utf-8"
        )
        return project

    def run_main(self, project: Path) -> tuple[int, str, str]:
        os.chdir(project)
        output = io.StringIO()
        errors = io.StringIO()
        with (
            patch.object(tasks.sys, "argv", ["_post_copy.py", "Test Project"]),
            contextlib.redirect_stdout(output),
            contextlib.redirect_stderr(errors),
        ):
            status = tasks.main()
        return status, output.getvalue(), errors.getvalue()

    def test_skips_nested_repository_and_leaves_parent_index_unchanged(self) -> None:
        root = Path(self.temporary_root.name)
        parent = root / "parent"
        parent.mkdir()
        (parent / "tracked.txt").write_text("parent content\n", encoding="utf-8")
        self.run_git("init", "-q", cwd=parent)
        self.run_git("add", "tracked.txt", cwd=parent)
        staged_before = self.run_git("ls-files", "--stage", cwd=parent)

        child = parent / "generated"
        child.mkdir()
        (child / "generated.txt").write_text("generated content\n", encoding="utf-8")
        os.chdir(child)

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            init_git()

        self.assertFalse((child / ".git").exists())
        self.assertIn(
            "Git repository already exists - skipping init", output.getvalue()
        )
        self.assertEqual(staged_before, self.run_git("ls-files", "--stage", cwd=parent))

    def test_initializes_repository_outside_existing_worktree(self) -> None:
        standalone = Path(self.temporary_root.name) / "standalone"
        standalone.mkdir()
        (standalone / "generated.txt").write_text(
            "generated content\n", encoding="utf-8"
        )
        os.chdir(standalone)

        init_git()

        self.assertTrue((standalone / ".git").is_dir())
        self.assertIn(
            "generated.txt",
            self.run_git("ls-tree", "--name-only", "HEAD", cwd=standalone),
        )

    def test_missing_project_name_exits_with_usage_error(self) -> None:
        for argv in (["_post_copy.py"], ["_post_copy.py", "  "]):
            errors = io.StringIO()
            with (
                self.subTest(argv=argv),
                patch.object(tasks.sys, "argv", argv),
                contextlib.redirect_stderr(errors),
            ):
                self.assertEqual(tasks.main(), 2)
                self.assertIn("<project_name>", errors.getvalue())

    def test_failed_install_is_fatal_in_strict_validation_mode(self) -> None:
        project = self.create_project(
            "strict-failure", preinstall='node -e "process.exit(23)"'
        )
        os.environ["TEMPLATE_REQUIRE_NPM_INSTALL"] = "1"

        status, _, errors = self.run_main(project)

        self.assertEqual(status, 1)
        self.assertIn("Failed to install dependencies", errors)
        self.assertIn("npm install", errors)
        self.assertFalse((project / ".git").exists())

    def test_failed_install_is_informational_without_strict_validation(self) -> None:
        project = self.create_project(
            "informational-failure", preinstall='node -e "process.exit(23)"'
        )

        status, output, errors = self.run_main(project)

        self.assertEqual(status, 0)
        self.assertIn("Failed to install dependencies", errors)
        self.assertIn("Created initial commit", output)
        self.assertTrue((project / ".git").is_dir())

    def test_successful_install_passes_strict_validation(self) -> None:
        project = self.create_project("successful-install")
        os.environ["TEMPLATE_REQUIRE_NPM_INSTALL"] = "1"

        status, output, errors = self.run_main(project)

        self.assertEqual(status, 0)
        self.assertIn("Dependencies installed successfully", output)
        self.assertEqual(errors, "")
        self.assertGreater((project / "package-lock.json").stat().st_size, 0)
        self.assertTrue((project / ".git").is_dir())

    def test_missing_npm_is_fatal_in_strict_validation_mode(self) -> None:
        project = self.create_project("missing-npm")
        os.environ["TEMPLATE_REQUIRE_NPM_INSTALL"] = "1"

        with patch.object(tasks.shutil, "which", return_value=None):
            status, output, _ = self.run_main(project)

        self.assertEqual(status, 1)
        self.assertIn("npm not found", output)
        self.assertFalse((project / ".git").exists())

    def test_npm_launch_error_is_fatal_in_strict_validation_mode(self) -> None:
        project = self.create_project("npm-launch-error")
        os.environ["TEMPLATE_REQUIRE_NPM_INSTALL"] = "1"

        with (
            patch.object(tasks.shutil, "which", return_value="/test/npm"),
            patch.object(
                tasks.subprocess, "run", side_effect=OSError("process denied")
            ),
        ):
            status, _, errors = self.run_main(project)

        self.assertEqual(status, 1)
        self.assertIn("Unexpected error during npm install: process denied", errors)
        self.assertFalse((project / ".git").exists())


if __name__ == "__main__":
    unittest.main()
