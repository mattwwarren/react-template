"""Tests for post-generation tasks."""

import contextlib
import importlib
import io
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
init_git = importlib.import_module("_tasks").init_git


class InitGitTests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
