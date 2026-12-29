#!/usr/bin/env python3
"""Sync the current branch and rebuild the local Studio Console bundle.

Local verification builds write into the git-tracked ``static/webui`` directory
so the running plugin serves the latest local code. Ubuntu CI also commits its
own Linux builds of ``static/webui`` to ``main``, which would otherwise conflict
with local dirty build output on ``git pull --rebase``.

This script:
1. Adds ``static/webui/`` to the local-only ``.git/info/exclude`` (never the
   tracked ``.gitignore``, which CI needs for committing new hash chunks).
2. Resets only ``static/webui`` (index, worktree, and untracked/ignored chunks).
3. Runs ``git pull --rebase --autostash``.
4. Runs ``npm run build`` inside ``webui/`` to restore the local latest bundle.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

WEBUI_BUILD_REL = Path("static/webui")
EXCLUDE_PATTERN = "static/webui/"


def run(cmd: list[str], *, cwd: Path) -> subprocess.CompletedProcess[str]:
    print(f"+ {' '.join(cmd)}", flush=True)
    result = subprocess.run(cmd, cwd=cwd, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"Command failed with exit code {result.returncode}: {' '.join(cmd)}")
    return result


def git_output(repo_root: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", *args],
        cwd=repo_root,
        text=True,
        capture_output=True,
        check=True,
    )
    return result.stdout.strip()


def find_repo_root() -> Path:
    common = git_output(Path.cwd(), "rev-parse", "--show-toplevel")
    return Path(common).resolve()


def ensure_local_exclude(repo_root: Path) -> Path:
    git_common = Path(git_output(repo_root, "rev-parse", "--git-common-dir"))
    if not git_common.is_absolute():
        git_common = (repo_root / git_common).resolve()
    exclude_path = git_common / "info" / "exclude"
    exclude_path.parent.mkdir(parents=True, exist_ok=True)

    existing = exclude_path.read_text(encoding="utf-8") if exclude_path.exists() else ""
    accepted = {EXCLUDE_PATTERN, "/static/webui/", "static/webui", "/static/webui"}
    for line in existing.splitlines():
        stripped = line.strip()
        if not stripped.startswith("#") and stripped in accepted:
            return exclude_path

    separator = "" if (not existing or existing.endswith("\n")) else "\n"
    with exclude_path.open("a", encoding="utf-8") as handle:
        handle.write(f"{separator}# Local webui build output; CI owns tracked bundles on main.\n{EXCLUDE_PATTERN}\n")
    return exclude_path


def reset_build_output(repo_root: Path) -> None:
    rel = WEBUI_BUILD_REL.as_posix()
    # Never touch anything outside static/webui. Unstage accidental `git add -A`
    # entries and restore tracked files from HEAD before removing leftovers.
    tracked = git_output(repo_root, "ls-files", "-z", "--", rel)
    if tracked:
        run(["git", "restore", "--source=HEAD", "--staged", "--worktree", "--", rel], cwd=repo_root)
    # -x is required because .git/info/exclude ignores untracked chunks for status.
    run(["git", "clean", "-fdx", "--", rel], cwd=repo_root)


def npm_executable() -> str:
    candidates = ["npm.cmd", "npm"] if os.name == "nt" else ["npm"]
    for name in candidates:
        found = shutil.which(name)
        if found:
            return found
    if os.name == "nt":
        fallback = Path.home() / "AppData" / "Local" / "Programs" / "nodejs" / "npm.cmd"
        if fallback.is_file():
            return str(fallback)
    raise RuntimeError("npm was not found on PATH. Install Node.js or add its directory to PATH.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--no-pull", action="store_true", help="Only reset static/webui and rebuild locally.")
    parser.add_argument(
        "pull_args",
        nargs=argparse.REMAINDER,
        help="Extra arguments for `git pull` (put them after `--`, e.g. `-- origin main`).",
    )
    args = parser.parse_args(argv)

    repo_root = find_repo_root()
    webui_dir = repo_root / "webui"
    if not (webui_dir / "package.json").is_file():
        raise RuntimeError(f"webui/package.json not found under {repo_root}")

    exclude_path = ensure_local_exclude(repo_root)
    print(f"Local exclude ready: {exclude_path} ({EXCLUDE_PATTERN})", flush=True)

    reset_build_output(repo_root)

    if not args.no_pull:
        pull_args = list(args.pull_args)
        if pull_args and pull_args[0] == "--":
            pull_args = pull_args[1:]
        run(["git", "pull", "--rebase", "--autostash", *pull_args], cwd=repo_root)

    run([npm_executable(), "run", "build"], cwd=webui_dir)

    manifest = repo_root / WEBUI_BUILD_REL / "manifest.json"
    if not manifest.is_file():
        raise RuntimeError(f"Build finished without producing {manifest}")

    print("\nLocal static/webui rebuilt for current HEAD. Non-artifact status:", flush=True)
    subprocess.run(
        ["git", "status", "--short", "--", ".", ":(exclude)static/webui"],
        cwd=repo_root,
        check=True,
    )
    print("(Tip: `git st` hides static/webui in status once the alias is configured.)", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
