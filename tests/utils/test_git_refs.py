"""Tests for pure-file git HEAD metadata readers."""

from __future__ import annotations

from pathlib import Path

import git
import pytest

from py.utils.git_refs import read_git_head


def test_read_git_head_loose_branch_ref(tmp_path: Path) -> None:
    sha = "a" * 40
    git_dir = tmp_path / ".git"
    ref_file = git_dir / "refs" / "heads" / "feature"
    ref_file.parent.mkdir(parents=True)
    (git_dir / "HEAD").write_text("ref: refs/heads/feature\n", encoding="utf-8")
    ref_file.write_text(sha.upper() + "\n", encoding="utf-8")

    assert read_git_head(str(tmp_path)) == (sha, "feature")


def test_read_git_head_packed_ref(tmp_path: Path) -> None:
    sha = "1234567890abcdef1234567890abcdef12345678"
    git_dir = tmp_path / ".git"
    git_dir.mkdir()
    (git_dir / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
    (git_dir / "packed-refs").write_text(
        f"# pack-refs with: peeled fully-peeled sorted\n{sha} refs/heads/main\n"
        f"{'b' * 40} refs/heads/other\n^{'c' * 40}\n",
        encoding="utf-8",
    )

    assert read_git_head(str(tmp_path)) == (sha, "main")


def test_read_git_head_detached(tmp_path: Path) -> None:
    sha = "d" * 40
    git_dir = tmp_path / ".git"
    git_dir.mkdir()
    (git_dir / "HEAD").write_text(sha + "\n", encoding="utf-8")

    assert read_git_head(str(tmp_path)) == (sha, None)


def test_read_git_head_linked_worktree_with_commondir(tmp_path: Path) -> None:
    sha = "e" * 40
    common = tmp_path / "main_repo" / ".git"
    wt_git = common / "worktrees" / "wt1"
    wt_git.mkdir(parents=True)
    (wt_git / "HEAD").write_text("ref: refs/heads/feat/wt\n", encoding="utf-8")
    (wt_git / "commondir").write_text("../..\n", encoding="utf-8")
    branch_ref = common / "refs" / "heads" / "feat"
    branch_ref.mkdir(parents=True)
    (branch_ref / "wt").write_text(sha + "\n", encoding="utf-8")

    worktree = tmp_path / "wt-checkout"
    worktree.mkdir()
    rel_gitdir = "../main_repo/.git/worktrees/wt1"
    (worktree / ".git").write_text(f"gitdir: {rel_gitdir}\n", encoding="utf-8")

    assert read_git_head(str(worktree)) == (sha, "feat/wt")


def test_read_git_head_matches_gitpython_real_repo(tmp_path: Path) -> None:
    repo = git.Repo.init(str(tmp_path), initial_branch="main")
    (tmp_path / "f.txt").write_text("hello", encoding="utf-8")
    repo.index.add(["f.txt"])
    commit = repo.index.commit("init")

    full_sha, branch = read_git_head(str(tmp_path))
    assert full_sha == commit.hexsha
    assert branch == "main"

    repo.head.set_reference(commit)
    detached_sha, detached_branch = read_git_head(str(tmp_path))
    assert detached_sha == commit.hexsha
    assert detached_branch is None


def test_read_git_head_missing_repo(tmp_path: Path) -> None:
    assert read_git_head(str(tmp_path)) == (None, None)
    assert read_git_head(str(tmp_path / "does-not-exist")) == (None, None)


def test_get_git_info_uses_fast_head_reader(monkeypatch: pytest.MonkeyPatch) -> None:
    from py.routes import update_routes

    sha = "cd3e9843e5b3cb9fde4220b265702963faf120f5"
    monkeypatch.setattr(update_routes, "read_git_head", lambda _root: (sha, "main"))
    monkeypatch.setattr(
        update_routes, "_commit_date_for_sha", lambda _root, _sha: "2027-01-02"
    )

    info = update_routes.UpdateRoutes._get_git_info()
    assert info == {
        "commit_hash": sha,
        "short_hash": "cd3e984",
        "branch": "main",
        "commit_date": "2027-01-02",
    }
