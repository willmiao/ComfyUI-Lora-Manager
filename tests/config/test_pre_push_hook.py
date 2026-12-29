from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
HOOK_PATH = REPO_ROOT / ".githooks" / "pre-push"
BUILD_CHECK_SCRIPT = REPO_ROOT / "scripts" / "check_webui_build.mjs"
BASH = shutil.which("bash")
NODE = shutil.which("node")

pytestmark = pytest.mark.skipif(BASH is None, reason="bash is required to run the pre-push hook")


def _git(repo: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        check=check,
    )


@pytest.fixture
def hook_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.name", "Test User")
    _git(repo, "config", "user.email", "test@example.com")
    _git(repo, "config", "core.autocrlf", "false")
    (repo / "webui" / "src").mkdir(parents=True)
    (repo / "static" / "webui").mkdir(parents=True)
    (repo / "scripts").mkdir(parents=True)
    (repo / "webui" / "src" / "app.ts").write_text("export const v = 1\n", encoding="utf-8")
    (repo / "static" / "webui" / "index.html").write_text("<script src='a.js'></script>\n", encoding="utf-8")
    (repo / "scripts" / "check_webui_build.mjs").write_text("// marker for hook payload\n", encoding="utf-8")
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "initial")
    return repo


def _run_hook(repo: Path, remote_sha: str | None = None) -> SimpleNamespace:
    local_sha = _git(repo, "rev-parse", "HEAD").stdout.strip()
    base_sha = remote_sha or _git(repo, "rev-list", "--max-parents=0", "HEAD").stdout.strip()
    stdin = f"refs/heads/main {local_sha} refs/heads/main {base_sha}\n"
    env = dict(os.environ)
    env["TMPDIR"] = str(repo).replace("\\", "/")
    # Pass raw bytes so Windows text-mode newline translation cannot turn the
    # line endings into CRLF (which bash `read -r` keeps as trailing \r).
    completed = subprocess.run(
        [BASH, str(HOOK_PATH).replace("\\", "/")],
        cwd=str(repo),
        input=stdin.encode("utf-8"),
        capture_output=True,
        env=env,
    )
    return SimpleNamespace(
        returncode=completed.returncode,
        stdout=completed.stdout.decode("utf-8", errors="replace"),
        stderr=completed.stderr.decode("utf-8", errors="replace"),
    )


def test_dirty_static_webui_from_local_build_is_allowed(hook_repo: Path) -> None:
    (hook_repo / "static" / "webui" / "index.html").write_text("dirty local build\n", encoding="utf-8")
    (hook_repo / "webui" / "src" / "app.ts").write_text("export const v = 2\n", encoding="utf-8")
    _git(hook_repo, "add", "webui/src/app.ts")
    _git(hook_repo, "commit", "-q", "-m", "feat(webui): source change")

    result = _run_hook(hook_repo)
    assert result.returncode == 0, result.stderr


def test_dirty_webui_source_is_rejected(hook_repo: Path) -> None:
    (hook_repo / "webui" / "src" / "app.ts").write_text("uncommitted source\n", encoding="utf-8")
    result = _run_hook(hook_repo)
    assert result.returncode != 0
    assert "uncommitted changes under webui/" in result.stderr


def test_commit_touching_static_webui_with_source_is_rejected(hook_repo: Path) -> None:
    (hook_repo / "webui" / "src" / "app.ts").write_text("export const v = 2\n", encoding="utf-8")
    (hook_repo / "static" / "webui" / "index.html").write_text("bundle\n", encoding="utf-8")
    _git(hook_repo, "add", "webui/src/app.ts", "static/webui/index.html")
    _git(hook_repo, "commit", "-q", "-m", "feat(webui): change")

    result = _run_hook(hook_repo)
    assert result.returncode != 0
    assert "touches static/webui/" in result.stderr


def test_nonstandard_artifact_only_commit_is_rejected(hook_repo: Path) -> None:
    (hook_repo / "static" / "webui" / "index.html").write_text("bundle\n", encoding="utf-8")
    _git(hook_repo, "add", "static/webui/index.html")
    _git(hook_repo, "commit", "-q", "-m", "chore: my custom bundle commit")

    result = _run_hook(hook_repo)
    assert result.returncode != 0
    assert "Ubuntu CI builds and commits static/webui/" in result.stderr


def test_ci_artifact_commits_do_not_need_to_be_single_or_at_tip(hook_repo: Path) -> None:
    # Two CI bundle commits with a source commit on top (tip is not an artifact commit)
    # are relayed cleanly without invoking any local Node build.
    (hook_repo / "static" / "webui" / "index.html").write_text("bundle 1\n", encoding="utf-8")
    _git(hook_repo, "add", "static/webui")
    _git(hook_repo, "commit", "-q", "-m", "chore(webui): rebuild static bundle")
    (hook_repo / "static" / "webui" / "index.html").write_text("bundle 2\n", encoding="utf-8")
    _git(hook_repo, "add", "static/webui")
    _git(hook_repo, "commit", "-q", "-m", "chore(webui): rebuild static bundle")
    (hook_repo / "webui" / "src" / "app.ts").write_text("export const v = 3\n", encoding="utf-8")
    _git(hook_repo, "add", "webui/src/app.ts")
    _git(hook_repo, "commit", "-q", "-m", "fix(webui): after rebase")

    result = _run_hook(hook_repo)
    assert result.returncode == 0, result.stderr


def test_hook_skips_cleanly_without_payload_script(hook_repo: Path) -> None:
    _git(hook_repo, "rm", "-q", "scripts/check_webui_build.mjs")
    _git(hook_repo, "commit", "-q", "-m", "remove payload script")
    (hook_repo / "webui" / "src" / "app.ts").write_text("dirty source allowed when skipped\n", encoding="utf-8")

    result = _run_hook(hook_repo)
    assert result.returncode == 0, result.stderr


@pytest.mark.skipif(NODE is None, reason="node is required to test check_webui_build.mjs")
def test_staged_guard_rejects_staged_static_webui_only(hook_repo: Path) -> None:
    (hook_repo / "static" / "webui" / "index.html").write_text("staged bundle\n", encoding="utf-8")
    (hook_repo / "webui" / "src" / "app.ts").write_text("export const v = 4\n", encoding="utf-8")
    _git(hook_repo, "add", "static/webui/index.html")

    staged_bundle = subprocess.run(
        [NODE, str(BUILD_CHECK_SCRIPT), "--staged", "--root", str(hook_repo)],
        capture_output=True,
        text=True,
    )
    assert staged_bundle.returncode == 1
    assert "staged changes include static/webui/" in staged_bundle.stderr

    _git(hook_repo, "add", "webui/src/app.ts")
    staged_source_only = subprocess.run(
        [NODE, str(BUILD_CHECK_SCRIPT), "--staged", "--root", str(hook_repo)],
        capture_output=True,
        text=True,
    )
    # static/webui is still staged, so even adding source keeps it rejected.
    assert staged_source_only.returncode == 1

    _git(hook_repo, "restore", "--staged", "static/webui")
    staged_source_only_ok = subprocess.run(
        [NODE, str(BUILD_CHECK_SCRIPT), "--staged", "--root", str(hook_repo)],
        capture_output=True,
        text=True,
    )
    assert staged_source_only_ok.returncode == 0, staged_source_only_ok.stderr
    assert "no static/webui files staged" in staged_source_only_ok.stdout
