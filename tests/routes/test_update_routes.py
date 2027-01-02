import asyncio
import logging
import os
import shutil
import subprocess
from aiohttp import ClientError
from aiohttp import web
import pytest

from py.routes import update_routes


def _fake_request(body=None, query_params=None, app=None):
    from multidict import MultiDict

    q = MultiDict(query_params or {})

    req = type("Req", (), {
        "has_body": body is not None,
        "match_info": {},
        "rel_url": type("U", (), {"query": q})(),
        "query": q,
        "app": app if app is not None else {},
    })()

    async def _json():
        return body or {}

    req.json = _json  # pyright: ignore[reportAttributeAccessIssue]
    return req


class OfflineDownloader:
    async def make_request(self, *_, **__):
        return False, "Cannot connect to host"


class RaisingDownloader:
    async def make_request(self, *_, **__):
        raise ClientError("offline")


async def _stub_downloader(instance):
    return instance


@pytest.mark.asyncio
async def test_get_remote_version_offline_logs_without_traceback(monkeypatch, caplog):
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(OfflineDownloader()))

    version, changelog, releases = await update_routes.UpdateRoutes._get_remote_version()

    assert version == "v0.0.0"
    assert changelog == []
    assert releases == []
    assert "Failed to fetch GitHub releases" in caplog.text
    assert "Cannot connect to host" in caplog.text
    assert "Traceback" not in caplog.text


@pytest.mark.asyncio
async def test_get_remote_version_network_error_logs_warning(monkeypatch, caplog):
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(RaisingDownloader()))

    version, changelog, releases = await update_routes.UpdateRoutes._get_remote_version()

    assert version == "v0.0.0"
    assert changelog == []
    assert releases == []
    assert "Unable to reach GitHub for release info" in caplog.text
    assert "Traceback" not in caplog.text


@pytest.mark.asyncio
async def test_get_nightly_version_network_error_logs_warning(monkeypatch, caplog):
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(RaisingDownloader()))

    version, changelog, behind_by, commit_date, compare_ok = await update_routes.UpdateRoutes._get_nightly_version()

    assert version == "main"
    assert changelog == []
    assert behind_by == 0
    assert commit_date == ""
    assert compare_ok is False
    assert "Unable to reach GitHub for nightly version" in caplog.text
    assert "Traceback" not in caplog.text


def test_clean_excludes_covers_user_data_dirs():
    """git clean must receive -e excludes for every user-managed dir."""
    excludes = update_routes._clean_excludes()
    assert "-e" in excludes  # at least one exclude flag present
    for name in update_routes._PRESERVE_DIRS:
        assert name in excludes
        assert f"{name}/**" in excludes


@pytest.mark.asyncio
async def test_perform_git_update_preserves_user_dirs(monkeypatch, tmp_path):
    """``git clean`` must be called with -e excludes for user data dirs.

    Regression test for portable-mode updates wiping wildcards/, stats/,
    backups/, etc. because ``git clean -fd`` removed untracked, non-ignored
    directories.
    """
    calls = []

    class FakeGit:
        def reset(self, *args, **kwargs):
            calls.append(("reset", args))

        def clean(self, *args, **kwargs):
            calls.append(("clean", args))

        def checkout(self, *args, **kwargs):
            calls.append(("checkout", args))

    class FakeRemote:
        def fetch(self, *args, **kwargs):
            calls.append(("fetch", kwargs))

        def pull(self, *args, **kwargs):
            calls.append(("pull", args))

    class FakeRemotes:
        origin = FakeRemote()

    class FakeCommit:
        hexsha = "abcdef123456"

    class FakeHeads:
        def __getitem__(self, name):
            class Head:
                def checkout(self):
                    calls.append(("head-checkout", (name,)))
            return Head()

    class FakeBranches:
        names = ["main"]

        def __iter__(self):
            class B:
                name = "main"
            return iter([B()])

    class FakeRepo:
        def __init__(self, path):
            calls.append(("repo", (path,)))

        git = FakeGit()
        remotes = FakeRemotes()
        head = type("H", (), {"commit": FakeCommit()})()
        branches = FakeBranches()
        heads = FakeHeads()

        def create_head(self, name, ref):
            calls.append(("create_head", (name, ref)))

    class FakeGitModule:
        class Repo:
            def __new__(cls, path):
                return FakeRepo(path)

        class exc:
            class GitError(Exception):
                pass

    import builtins

    real_import = builtins.__import__

    def fake_import(name, *args, **kwargs):
        if name == "git":
            return FakeGitModule
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", fake_import)

    success, version = await update_routes.UpdateRoutes._perform_git_update(
        str(tmp_path), nightly=True
    )

    assert success is True
    clean_calls = [c for c in calls if c[0] == "clean"]
    assert len(clean_calls) == 1
    clean_args = clean_calls[0][1]
    # Every preserved dir must be excluded via -e
    for name in update_routes._PRESERVE_DIRS:
        assert name in clean_args, f"{name} missing from git clean excludes"
        assert f"{name}/**" in clean_args, f"{name}/** missing from git clean excludes"
        # Ensure there's an -e before each name occurrence
        idx = clean_args.index(name)
        assert clean_args[idx - 1] == "-e"

    # The fetch must be bounded, same as the bootstrap path.
    fetch_calls = [c for c in calls if c[0] == "fetch"]
    assert fetch_calls[0][1] == {"kill_after_timeout": update_routes._GIT_NETWORK_TIMEOUT}


@pytest.mark.asyncio
async def test_perform_git_update_stable_preserves_user_dirs(monkeypatch, tmp_path):
    """Stable (tag) update path must also pass -e excludes to git clean."""
    calls = []

    class FakeGit:
        def reset(self, *args, **kwargs):
            calls.append(("reset", args))

        def clean(self, *args, **kwargs):
            calls.append(("clean", args))

        def checkout(self, *args, **kwargs):
            calls.append(("checkout", args))

    class FakeRemote:
        def fetch(self, *args, **kwargs):
            calls.append(("fetch", kwargs))

    class FakeRemotes:
        origin = FakeRemote()

    class FakeCommit:
        committed_datetime = "2026-01-01"

    class FakeTag:
        name = "v9.9.9"
        commit = FakeCommit()

    class FakeRepo:
        def __init__(self, path):
            calls.append(("repo", (path,)))

        git = FakeGit()
        remotes = FakeRemotes()
        tags = [FakeTag()]

    class FakeGitModule:
        class Repo:
            def __new__(cls, path):
                return FakeRepo(path)

        class exc:
            class GitError(Exception):
                pass

    import builtins

    real_import = builtins.__import__

    def fake_import(name, *args, **kwargs):
        if name == "git":
            return FakeGitModule
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", fake_import)

    success, version = await update_routes.UpdateRoutes._perform_git_update(
        str(tmp_path), nightly=False
    )

    assert success is True
    assert version == "v9.9.9"
    clean_calls = [c for c in calls if c[0] == "clean"]
    assert len(clean_calls) == 1
    clean_args = clean_calls[0][1]
    for name in update_routes._PRESERVE_DIRS:
        assert name in clean_args, f"{name} missing from git clean excludes (stable)"


def _run_git(*args, cwd):
    """Run git in *cwd* with a throwaway identity (CI runners configure none)."""
    return subprocess.run(
        ["git", "-c", "user.name=Test", "-c", "user.email=test@example.com", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
    )


def test_init_git_repo_creates_valid_repo(tmp_path, monkeypatch):
    if not shutil.which("git"):
        pytest.skip("git executable not found")

    # A local repository stands in for the GitHub remote. Everything exercised
    # here is plain git, so a network round trip buys nothing: the old version
    # fetched the real repository (~140 MiB of history), took seconds even on a
    # good connection, and could hang the whole suite on a stalled one.
    upstream = tmp_path / "upstream"
    upstream.mkdir()
    _run_git("init", "-b", "main", cwd=upstream)
    (upstream / "pyproject.toml").write_text("[project]\nname = 'test'\n")
    (upstream / "README.md").write_text("upstream\n")
    _run_git("add", ".", cwd=upstream)
    _run_git("commit", "-m", "init", cwd=upstream)
    head_sha = _run_git("rev-parse", "HEAD", cwd=upstream).stdout.strip()

    plugin_root = tmp_path / "plugin"
    plugin_root.mkdir()
    (plugin_root / ".tracking").write_text("pyproject.toml")
    (plugin_root / "settings.json").write_text('{"some": "value"}')
    preserved_dirs = [
        name for name in update_routes._PRESERVE_DIRS if name != "settings.json"
    ]
    for name in preserved_dirs:
        (plugin_root / name).mkdir()
        (plugin_root / name / "user-file.txt").write_text("keep me")

    monkeypatch.setattr(update_routes, "_GIT_REMOTE_URL", str(upstream))

    success, version = update_routes.UpdateRoutes._init_git_repo(str(plugin_root))

    assert success is True
    assert version == f"main-{head_sha[:7]}"
    assert (plugin_root / ".git").is_dir()
    assert not (plugin_root / ".tracking").exists()
    # Tracked content is checked out from the remote ...
    assert (plugin_root / "pyproject.toml").exists()
    assert (plugin_root / "README.md").exists()
    # ... while user data survives ``git clean -fd``. This is the behaviour that
    # needs a real git binary; asserting the ``-e`` arguments on a fake repo
    # (as the other tests do) cannot prove the files really stay.
    assert (plugin_root / "settings.json").read_text() == '{"some": "value"}'
    for name in preserved_dirs:
        assert (plugin_root / name / "user-file.txt").exists(), f"{name} was cleaned"


def test_init_git_repo_fetch_is_bounded(tmp_path, monkeypatch):
    """The bootstrap fetch must carry a timeout: git has none by default, so a
    stalled connection otherwise hangs the update endpoint forever."""
    fetch_kwargs = {}
    clean_args = ()

    class FakeRemote:
        refs = type("Refs", (), {"main": "refs/heads/main"})()

        def fetch(self, **kwargs):
            fetch_kwargs.update(kwargs)

    class FakeGit:
        def checkout(self, *args, **kwargs):
            pass

        def reset(self, *args, **kwargs):
            pass

        def clean(self, *args, **kwargs):
            nonlocal clean_args
            clean_args = args

    class FakeHead:
        class commit:
            hexsha = "0" * 40

    class FakeRepo:
        git = FakeGit()
        head = FakeHead()

        def create_remote(self, name, url):
            return FakeRemote()

        def create_head(self, *args, **kwargs):
            pass

    class FakeGitModule:
        class Repo:
            @staticmethod
            def init(path):
                return FakeRepo()

        class exc:
            class GitError(Exception):
                pass

    import builtins

    real_import = builtins.__import__

    def fake_import(name, *args, **kwargs):
        if name == "git":
            return FakeGitModule
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", fake_import)

    success, version = update_routes.UpdateRoutes._init_git_repo(str(tmp_path))

    assert success is True
    assert version == "main-0000000"
    assert fetch_kwargs == {"kill_after_timeout": update_routes._GIT_NETWORK_TIMEOUT}
    for name in update_routes._PRESERVE_DIRS:
        assert name in clean_args, f"{name} missing from git clean excludes (init)"


def test_init_git_repo_reports_failure_instead_of_raising(tmp_path, monkeypatch):
    """A failed fetch surfaces as ``(False, "")``; callers branch on it.

    This is also why the old network-backed test *failed* instead of skipping
    on a bad connection: ``_init_git_repo`` catches its own exceptions, so a
    ``try/except: pytest.skip`` around the call never fires.
    """
    if not shutil.which("git"):
        pytest.skip("git executable not found")

    plugin_root = tmp_path / "plugin"
    plugin_root.mkdir()
    monkeypatch.setattr(
        update_routes, "_GIT_REMOTE_URL", str(tmp_path / "missing-repository")
    )

    assert update_routes.UpdateRoutes._init_git_repo(str(plugin_root)) == (False, "")


@pytest.mark.asyncio
async def test_switch_channel_invalid_channel_returns_error():
    req = _fake_request({"channel": "bad_channel"})
    resp = await update_routes.UpdateRoutes.switch_channel(req)

    data = _raw_body(resp)
    assert not data["success"]
    assert "Invalid channel" in data["error"]


@pytest.mark.asyncio
async def test_switch_channel_to_nightly_without_git_inits_repo(monkeypatch, tmp_path):
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    monkeypatch.setattr(update_routes, "ensure_settings_file", lambda logger: str(tmp_path / "settings.json"))
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_init_git_repo",
        staticmethod(lambda plugin_root: (True, "main-fedcba9")),
    )

    req = _fake_request({"channel": "nightly"})
    resp = await update_routes.UpdateRoutes.switch_channel(req)
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["channel"] == "nightly"
    assert data["new_version"] == "main-fedcba9"


@pytest.mark.asyncio
async def test_switch_channel_to_nightly_with_git_calls_git_update(monkeypatch, tmp_path):
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    monkeypatch.setattr(update_routes, "ensure_settings_file", lambda logger: str(tmp_path / "settings.json"))

    (tmp_path / ".git").mkdir()

    async def _fake_git_update(*args, **kwargs):
        return True, "main-1111111"

    monkeypatch.setattr(
        update_routes.UpdateRoutes, "_perform_git_update", _fake_git_update
    )

    req = _fake_request({"channel": "nightly"})
    resp = await update_routes.UpdateRoutes.switch_channel(req)
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["channel"] == "nightly"
    assert data["new_version"] == "main-1111111"


@pytest.mark.asyncio
async def test_switch_channel_to_release_with_git_calls_git_update(monkeypatch, tmp_path):
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    monkeypatch.setattr(update_routes, "ensure_settings_file", lambda logger: str(tmp_path / "settings.json"))

    (tmp_path / ".git").mkdir()

    async def _fake_git_update(*args, **kwargs):
        return True, "v9.9.9"

    monkeypatch.setattr(
        update_routes.UpdateRoutes, "_perform_git_update", _fake_git_update
    )

    req = _fake_request({"channel": "release"})
    resp = await update_routes.UpdateRoutes.switch_channel(req)
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["channel"] == "release"
    assert data["new_version"] == "v9.9.9"


@pytest.mark.asyncio
async def test_switch_channel_to_release_without_git_still_downloads_zip(monkeypatch, tmp_path):
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    monkeypatch.setattr(update_routes, "ensure_settings_file", lambda logger: str(tmp_path / "settings.json"))

    async def _fake_zip(*args, **kwargs):
        return True, "v2.0.0"

    monkeypatch.setattr(
        update_routes.UpdateRoutes, "_download_and_replace_zip", _fake_zip
    )

    req = _fake_request({"channel": "release"})
    resp = await update_routes.UpdateRoutes.switch_channel(req)
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["channel"] == "release"
    assert data["new_version"] == "v2.0.0"


class _NightlyDownloader:
    """Returns a fake main-branch commit AND a compare response."""

    commit_sha = "7777777"
    commit_msg = "test: add nightly feature"
    commit_date = "2026-07-27T12:00:00Z"
    behind_by = 5

    async def make_request(self, method, url, **kwargs):
        if "/compare/" in url:
            return True, {
                "status": "ahead",
                "ahead_by": self.behind_by,
                "behind_by": 0,
                "commits": [
                    {"commit": {"message": "feat: oldest pending\n\nbody"}},
                    {"commit": {"message": "chore(webui): rebuild static bundle"}},
                    {"commit": {"message": "fix: newest pending"}},
                ],
            }
        return True, {
            "sha": self.commit_sha,
            "commit": {
                "message": self.commit_msg,
                "committer": {"date": self.commit_date},
            },
        }


@pytest.mark.asyncio
async def test_get_nightly_version_parses_behind_by(monkeypatch):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_NightlyDownloader()))

    version, changelog, behind_by, commit_date, compare_ok = await update_routes.UpdateRoutes._get_nightly_version(
        local_hash="abc1234"
    )

    assert version == "main-7777777"
    assert behind_by == 5
    assert commit_date == "2026-07-27"
    assert compare_ok is True
    # Pending commits newest-first, artifact rebuild commits filtered out.
    assert changelog == ["fix: newest pending", "feat: oldest pending"]


class _BundleOnlyDownloader:
    commit_sha = "6666666"
    commit_date = "2026-07-27T12:00:00Z"

    async def make_request(self, method, url, **kwargs):
        if "/compare/" in url:
            return True, {
                "status": "ahead",
                "ahead_by": 2,
                "behind_by": 0,
                "commits": [
                    {"commit": {"message": "chore(webui): rebuild static bundle"}},
                    {"commit": {"message": "chore(webui): rebuild static bundle\n\nfor push"}},
                ],
            }
        return True, {
            "sha": self.commit_sha,
            "commit": {
                "message": "chore(webui): rebuild static bundle",
                "committer": {"date": self.commit_date},
            },
        }


@pytest.mark.asyncio
async def test_get_nightly_version_filters_bundle_only_commits(monkeypatch):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_BundleOnlyDownloader()))

    _, changelog, behind_by, _, compare_ok = await update_routes.UpdateRoutes._get_nightly_version(
        local_hash="abc1234"
    )

    assert behind_by == 2
    assert changelog == []
    assert compare_ok is True


class _RecentCommitsDownloader:
    """Returns recent main commits plus a tip commit payload."""

    commit_sha = "8888888"
    commit_date = "2026-07-28T12:00:00Z"

    def __init__(self):
        self.urls = []

    async def make_request(self, method, url, **kwargs):
        self.urls.append(url)
        if "/commits?" in url:
            return True, [
                {
                    "sha": "abcdef1234567890",
                    "commit": {
                        "message": "fix: newest change\n\nbody",
                        "committer": {"date": "2026-07-29T12:00:00Z"},
                    },
                },
                {
                    "sha": "1111111234567890",
                    "commit": {
                        "message": "chore(webui): rebuild static bundle",
                        "committer": {"date": "2026-07-29T11:00:00Z"},
                    },
                },
                {
                    "sha": "2222222234567890",
                    "commit": {
                        "message": "feat: earlier change",
                        "committer": {"date": "2026-07-28T12:00:00Z"},
                    },
                },
            ]
        if "/releases" in url:
            return True, []
        if "/compare/" in url:
            return True, {"status": "identical", "ahead_by": 0, "behind_by": 0}
        return True, {
            "sha": self.commit_sha,
            "commit": {
                "message": "chore(webui): rebuild static bundle",
                "committer": {"date": self.commit_date},
            },
        }


@pytest.mark.asyncio
async def test_get_recent_main_commits_filters_bundle_rebuilds(monkeypatch):
    downloader = _RecentCommitsDownloader()
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(downloader))

    commits = await update_routes.UpdateRoutes._get_recent_main_commits()

    assert commits == [
        {"hash": "abcdef1", "subject": "fix: newest change", "date": "2026-07-29"},
        {"hash": "2222222", "subject": "feat: earlier change", "date": "2026-07-28"},
    ]
    assert any("sha=main" in url and "per_page=20" in url for url in downloader.urls)


@pytest.mark.asyncio
async def test_get_recent_main_commits_failure_returns_empty(monkeypatch, caplog):
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(OfflineDownloader()))

    commits = await update_routes.UpdateRoutes._get_recent_main_commits()

    assert commits == []
    assert "Failed to fetch recent GitHub commits" in caplog.text


@pytest.mark.asyncio
async def test_check_updates_nightly_up_to_date_includes_recent_commits(monkeypatch, tmp_path):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_RecentCommitsDownloader()))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_local_version", staticmethod(lambda: "v1.0.0"))
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_git_info",
        staticmethod(lambda: {
            "commit_hash": "abcdef1234567890",
            "short_hash": "abcdef1",
            "branch": "main",
            "commit_date": "2026-07-29",
        }),
    )
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    (tmp_path / ".git").mkdir()

    resp = await update_routes.UpdateRoutes.check_updates(_fake_request(query_params={"nightly": "true"}))
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["update_available"] is False
    assert data["behind_by"] == 0
    assert data["recent_commits"] == [
        {"hash": "abcdef1", "subject": "fix: newest change", "date": "2026-07-29"},
        {"hash": "2222222", "subject": "feat: earlier change", "date": "2026-07-28"},
    ]


class _LocalAheadDownloader:
    commit_sha = "5555555"
    commit_date = "2026-07-27T12:00:00Z"

    async def make_request(self, method, url, **kwargs):
        if "/releases" in url:
            return True, [
                {
                    "tag_name": "v3.0.0",
                    "body": "- Feature A",
                    "published_at": "2026-07-20T00:00:00Z",
                }
            ]
        if "/compare/" in url:
            return True, {
                "status": "behind",
                "ahead_by": 0,
                "behind_by": 2,
                "commits": [],
            }
        return True, {
            "sha": self.commit_sha,
            "commit": {
                "message": "remote tip",
                "committer": {"date": self.commit_date},
            },
        }


@pytest.mark.asyncio
async def test_get_nightly_version_treats_local_ahead_as_not_behind(monkeypatch):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_LocalAheadDownloader()))

    _, changelog, behind_by, _, compare_ok = await update_routes.UpdateRoutes._get_nightly_version(
        local_hash="abc1234"
    )

    assert behind_by == 0
    assert changelog == []
    assert compare_ok is True


class _AheadCompareDownloader:
    """Fake compare API response with status='ahead' (main is ahead of local)."""

    commit_sha = "9999999"
    commit_msg = "latest commit"
    commit_date = "2026-07-28T00:00:00Z"
    ahead_by = 3

    async def make_request(self, method, url, **kwargs):
        if "/compare/" in url:
            return True, {"status": "ahead", "ahead_by": self.ahead_by, "behind_by": 0}
        return True, {
            "sha": self.commit_sha,
            "commit": {
                "message": self.commit_msg,
                "committer": {"date": self.commit_date},
            },
        }


@pytest.mark.asyncio
async def test_get_nightly_version_reads_ahead_by_when_ahead(monkeypatch):
    """compare/{local}...main returns status='ahead' → read ahead_by."""
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_AheadCompareDownloader()))

    version, changelog, behind_by, commit_date, compare_ok = await update_routes.UpdateRoutes._get_nightly_version(
        local_hash="oldhash"
    )

    assert version == "main-9999999"
    assert behind_by == 3
    assert commit_date == "2026-07-28"
    assert compare_ok is True
    # Compare payload without a commits list falls back to the tip subject.
    assert changelog == ["latest commit"]


class _DivergedCompareDownloader:
    """Fake compare API response with status='diverged' (both have unique commits)."""

    commit_sha = "aaaaaaa"
    commit_msg = "diverged test"
    commit_date = "2026-07-29T00:00:00Z"

    async def make_request(self, method, url, **kwargs):
        if "/compare/" in url:
            return True, {"status": "diverged", "ahead_by": 5, "behind_by": 2}
        return True, {
            "sha": self.commit_sha,
            "commit": {
                "message": self.commit_msg,
                "committer": {"date": self.commit_date},
            },
        }


@pytest.mark.asyncio
async def test_get_nightly_version_reads_ahead_by_when_diverged(monkeypatch):
    """compare/{local}...main returns status='diverged' → read ahead_by (remote ahead)."""
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_DivergedCompareDownloader()))

    version, changelog, behind_by, commit_date, compare_ok = await update_routes.UpdateRoutes._get_nightly_version(
        local_hash="divhash"
    )

    assert behind_by == 5
    assert compare_ok is True


class _CheckUpdatesDownloader:
    """Fake downloader returning both a release list and a nightly commit + compare."""

    commit_sha = "8888888"
    commit_date = "2026-07-28T00:00:00Z"

    async def make_request(self, method, url, **kwargs):
        if "/releases" in url:
            return True, [
                {
                    "tag_name": "v3.0.0",
                    "body": "- Feature A\n- Feature B",
                    "published_at": "2026-07-20T00:00:00Z",
                }
            ]
        if "/compare/" in url:
            return True, {
                "status": "ahead",
                "ahead_by": 3,
                "behind_by": 0,
                "commits": [
                    {"commit": {"message": "feat: first"}},
                    {"commit": {"message": "chore(webui): rebuild static bundle"}},
                    {"commit": {"message": "fix: latest"}},
                ],
            }
        return True, {
            "sha": self.commit_sha + "0" * 33,
            "commit": {
                "message": "latest commit",
                "committer": {"date": self.commit_date},
            },
        }


@pytest.mark.asyncio
async def test_check_updates_nightly_response_includes_behind_and_date(monkeypatch, tmp_path):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_CheckUpdatesDownloader()))

    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_local_version",
        staticmethod(lambda: "v1.0.0"),
    )
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_git_info",
        staticmethod(lambda: {
            "commit_hash": "abc1234",
            "short_hash": "abc1234",
            "branch": "main",
            "commit_date": "2026-01-01",
        }),
    )

    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    (tmp_path / ".git").mkdir()

    req = _fake_request(query_params={"nightly": "true"})
    resp = await update_routes.UpdateRoutes.check_updates(req)
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["nightly"] is True
    assert data["has_git"] is True
    assert data["behind_by"] == 3
    assert data["commit_date"] == "2026-07-28"
    assert data["latest_version"] == "main-8888888"
    assert data["update_available"] is True
    assert data["changelog"] == ["fix: latest", "feat: first"]
    assert isinstance(data["releases"], list)
    assert len(data["releases"]) == 1
    assert data["releases"][0]["version"] == "v3.0.0"


@pytest.mark.asyncio
async def test_check_updates_nightly_local_ahead_is_not_update_available(monkeypatch, tmp_path):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_LocalAheadDownloader()))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_local_version", staticmethod(lambda: "v1.0.0"))
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_git_info",
        staticmethod(lambda: {
            "commit_hash": "79f7eecb4",
            "short_hash": "79f7eec",
            "branch": "main",
            "commit_date": "2026-12-28",
        }),
    )
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    (tmp_path / ".git").mkdir()

    resp = await update_routes.UpdateRoutes.check_updates(_fake_request(query_params={"nightly": "true"}))
    data = _raw_body(resp)

    assert data["latest_version"] == "main-5555555"
    assert data["behind_by"] == 0
    assert data["changelog"] == []
    assert data["update_available"] is False


class _CompareFailDownloader:
    async def make_request(self, method, url, **kwargs):
        if "/compare/" in url:
            return False, "compare unavailable"
        if "/releases" in url:
            return True, []
        return True, {
            "sha": "4444444",
            "commit": {
                "message": "remote tip",
                "committer": {"date": "2026-07-27T12:00:00Z"},
            },
        }


@pytest.mark.asyncio
async def test_check_updates_nightly_unpushed_local_ahead_is_up_to_date(monkeypatch, tmp_path):
    """GitHub compare 404s for unpushed local commits; local ancestry still proves we are ahead."""
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_CompareFailDownloader()))
    monkeypatch.setattr(update_routes, "_local_checkout_contains_remote", lambda sha: sha == "4444444")
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_local_version", staticmethod(lambda: "v1.0.0"))
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_git_info",
        staticmethod(lambda: {
            "commit_hash": "local1234567",
            "short_hash": "local123",
            "branch": "main",
            "commit_date": "2026-12-28",
        }),
    )
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    (tmp_path / ".git").mkdir()

    resp = await update_routes.UpdateRoutes.check_updates(_fake_request(query_params={"nightly": "true"}))
    data = _raw_body(resp)

    assert data["latest_version"] == "main-4444444"
    assert data["behind_by"] == 0
    assert data["update_available"] is False


@pytest.mark.asyncio
async def test_check_updates_nightly_compare_failure_falls_back_to_hash_compare(monkeypatch, tmp_path):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(_CompareFailDownloader()))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_local_version", staticmethod(lambda: "v1.0.0"))
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_git_info",
        staticmethod(lambda: {
            "commit_hash": "abc1234",
            "short_hash": "abc1234",
            "branch": "main",
            "commit_date": "2026-01-01",
        }),
    )
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    (tmp_path / ".git").mkdir()

    resp = await update_routes.UpdateRoutes.check_updates(_fake_request(query_params={"nightly": "true"}))
    data = _raw_body(resp)

    assert data["latest_version"] == "main-4444444"
    assert data["update_available"] is True
    assert data["behind_by"] == 0


def _raw_body(response):
    import json
    return json.loads(response._body.decode())


# ---------------------------------------------------------------------------
# Self-update development checkout guard tests
# ---------------------------------------------------------------------------


def _init_real_repo(tmp_path, branch="main"):
    import git

    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True, exist_ok=True)
    routes_file.write_text("# updater route stub")
    repo = git.Repo.init(tmp_path, initial_branch=branch)
    with repo.config_writer() as cw:
        cw.set_value("user", "name", "Test")
        cw.set_value("user", "email", "test@example.com")
    tracked = tmp_path / "tracked.txt"
    tracked.write_text("clean")
    repo.index.add(["tracked.txt"])
    repo.index.commit("initial")
    return repo


def _wire_fake_plugin_root(monkeypatch, tmp_path):
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True, exist_ok=True)
    routes_file.write_text("# stub")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    monkeypatch.setattr(update_routes, "ensure_settings_file", lambda logger: str(tmp_path / "settings.json"))
    monkeypatch.delenv("LORA_MANAGER_DISABLE_SELF_UPDATE", raising=False)


@pytest.mark.asyncio
async def test_self_update_guard_blocks_env_opt_out(monkeypatch, tmp_path):
    _wire_fake_plugin_root(monkeypatch, tmp_path)
    monkeypatch.setenv("LORA_MANAGER_DISABLE_SELF_UPDATE", "1")

    def _forbidden(*args, **kwargs):
        raise AssertionError("git update must never be called when self-update is blocked")

    monkeypatch.setattr(update_routes.UpdateRoutes, "_perform_git_update", staticmethod(_forbidden))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_init_git_repo", staticmethod(_forbidden))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_download_and_replace_zip", staticmethod(_forbidden))

    r1 = await update_routes.UpdateRoutes.perform_update(_fake_request({"nightly": True}))
    r2 = await update_routes.UpdateRoutes.switch_channel(_fake_request({"channel": "nightly"}))
    assert r1.status == 403 and r2.status == 403
    assert "Self-update is disabled" in _raw_body(r1)["error"]
    assert "Self-update is disabled" in _raw_body(r2)["error"]


@pytest.mark.asyncio
async def test_perform_update_returns_previous_version(monkeypatch, tmp_path):
    _wire_fake_plugin_root(monkeypatch, tmp_path)
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_installed_version_label",
        staticmethod(lambda: "v1.3.4"),
    )

    async def _fake_zip(*args, **kwargs):
        return True, "v1.4.0"

    monkeypatch.setattr(update_routes.UpdateRoutes, "_download_and_replace_zip", staticmethod(_fake_zip))

    resp = await update_routes.UpdateRoutes.perform_update(_fake_request({"nightly": False}))
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["new_version"] == "v1.4.0"
    assert data["previous_version"] == "v1.3.4"


@pytest.mark.asyncio
async def test_switch_channel_returns_previous_version(monkeypatch, tmp_path):
    _wire_fake_plugin_root(monkeypatch, tmp_path)
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_installed_version_label",
        staticmethod(lambda: "main-abcdef1"),
    )

    async def _fake_zip(*args, **kwargs):
        return True, "v2.0.0"

    monkeypatch.setattr(update_routes.UpdateRoutes, "_download_and_replace_zip", staticmethod(_fake_zip))

    resp = await update_routes.UpdateRoutes.switch_channel(_fake_request({"channel": "release"}))
    data = _raw_body(resp)

    assert data["success"] is True
    assert data["channel"] == "release"
    assert data["new_version"] == "v2.0.0"
    assert data["previous_version"] == "main-abcdef1"


@pytest.mark.asyncio
async def test_self_update_guard_blocks_feature_branch(monkeypatch, tmp_path):
    repo = _init_real_repo(tmp_path, branch="main")
    repo.create_head("feature/webui-rewrite")
    repo.head.reference = repo.heads["feature/webui-rewrite"]
    repo.head.reset(index=True, working_tree=True)
    _wire_fake_plugin_root(monkeypatch, tmp_path)

    calls = []

    async def _spy(*args, **kwargs):
        calls.append(args)
        return True, "x"

    monkeypatch.setattr(update_routes.UpdateRoutes, "_perform_git_update", staticmethod(_spy))
    r1 = await update_routes.UpdateRoutes.perform_update(_fake_request({"nightly": False}))
    r2 = await update_routes.UpdateRoutes.switch_channel(_fake_request({"channel": "nightly"}))
    assert r1.status == 403 and r2.status == 403
    assert "feature/webui-rewrite" in _raw_body(r1)["error"]
    assert calls == []
    assert repo.head.commit.tree is not None


@pytest.mark.asyncio
async def test_self_update_guard_blocks_dirty_tracked_and_allows_clean_main_and_detached(monkeypatch, tmp_path):
    repo = _init_real_repo(tmp_path, branch="main")
    _wire_fake_plugin_root(monkeypatch, tmp_path)

    async def _fake_git_update(*args, **kwargs):
        return True, "1.4.0"

    monkeypatch.setattr(update_routes.UpdateRoutes, "_perform_git_update", staticmethod(_fake_git_update))

    # Dirty tracked file -> blocked
    (tmp_path / "tracked.txt").write_text("modified by developer")
    r_dirty = await update_routes.UpdateRoutes.perform_update(_fake_request({"nightly": False}))
    assert r_dirty.status == 403
    assert "uncommitted" in _raw_body(r_dirty)["error"]

    # Restore clean main -> allowed and executes normal update flow
    (tmp_path / "tracked.txt").write_text("clean")
    r_clean = await update_routes.UpdateRoutes.perform_update(_fake_request({"nightly": False}))
    assert r_clean.status == 200 and _raw_body(r_clean)["success"] is True

    # Detached HEAD (release tag install) clean -> allowed
    repo.head.reset(commit="HEAD", index=False, working_tree=False)
    repo.git.checkout("--detach", "HEAD")
    assert repo.head.is_detached
    r_det = await update_routes.UpdateRoutes.switch_channel(_fake_request({"channel": "release"}))
    assert r_det.status == 200 and _raw_body(r_det)["success"] is True


@pytest.mark.asyncio
async def test_self_update_guard_ignores_zip_and_placeholder_git_dirs(monkeypatch, tmp_path):
    _wire_fake_plugin_root(monkeypatch, tmp_path)
    assert update_routes.UpdateRoutes._self_update_block_reason(str(tmp_path)) is None
    (tmp_path / ".git").mkdir()
    assert update_routes.UpdateRoutes._self_update_block_reason(str(tmp_path)) is None


@pytest.mark.asyncio
async def test_check_updates_failure_still_returns_local_context_and_block_info(monkeypatch, tmp_path):
    repo = _init_real_repo(tmp_path, branch="main")
    _wire_fake_plugin_root(monkeypatch, tmp_path)
    (tmp_path / "tracked.txt").write_text("dirty source")
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_local_version", staticmethod(lambda: "v1.3.4"))
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_git_info",
        staticmethod(lambda: {"short_hash": "abc1234", "branch": "main", "commit_date": "2026-01-01"}),
    )

    async def _fail_remote(*args, **kwargs):
        raise update_routes._UpdateCheckFetchError("GitHub rate limit exceeded")

    monkeypatch.setattr(update_routes.UpdateRoutes, "_fetch_remote_update_info", staticmethod(_fail_remote))
    data = _raw_body(await update_routes.UpdateRoutes.check_updates(
        _fake_request(query_params={"nightly": "false"}, app={})
    ))

    assert data["success"] is False
    assert "rate limit" in data["error"]
    assert "latest_version" not in data
    assert data["current_version"] == "v1.3.4"
    assert data["has_git"] is True
    assert data["git_info"]["short_hash"] == "abc1234"
    assert data["self_update_block"]["code"] == "dirty"
    assert repo.head.commit is not None


@pytest.mark.asyncio
async def test_perform_and_switch_surface_git_update_failure_detail(monkeypatch, tmp_path):
    _init_real_repo(tmp_path, branch="main")
    _wire_fake_plugin_root(monkeypatch, tmp_path)

    async def _fail_git(*args, **kwargs):
        return False, "git fetch failed: simulated network timeout"

    monkeypatch.setattr(update_routes.UpdateRoutes, "_perform_git_update", staticmethod(_fail_git))

    update_resp = _raw_body(await update_routes.UpdateRoutes.perform_update(_fake_request({"nightly": True})))
    switch_resp = _raw_body(await update_routes.UpdateRoutes.switch_channel(_fake_request({"channel": "nightly"})))

    assert update_resp["success"] is False
    assert update_resp["error"] == "git fetch failed: simulated network timeout"
    assert switch_resp["success"] is False
    assert switch_resp["error"] == "git fetch failed: simulated network timeout"


@pytest.mark.asyncio
async def test_perform_git_update_giterror_returns_detail(monkeypatch, tmp_path):
    import sys
    import types

    class GitError(Exception):
        pass

    class _Remote:
        def fetch(self, **kwargs):
            raise GitError("stderr: could not read from remote repository")

    class _Repo:
        def __init__(self, path):
            self.remotes = types.SimpleNamespace(origin=_Remote())

    fake_git = types.SimpleNamespace(
        Repo=_Repo,
        exc=types.SimpleNamespace(GitError=GitError),
    )
    monkeypatch.setitem(sys.modules, "git", fake_git)

    success, detail = await update_routes.UpdateRoutes._perform_git_update(str(tmp_path), nightly=False)

    assert success is False
    assert "could not read from remote repository" in detail


@pytest.mark.asyncio
async def test_guard_403_includes_structured_self_update_block(monkeypatch, tmp_path):
    _wire_fake_plugin_root(monkeypatch, tmp_path)
    monkeypatch.setenv("LORA_MANAGER_DISABLE_SELF_UPDATE", "1")
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_download_and_replace_zip",
        staticmethod(lambda *args, **kwargs: pytest.fail("blocked update must not download")),
    )

    resp = await update_routes.UpdateRoutes.perform_update(_fake_request({"nightly": False}))
    data = _raw_body(resp)

    assert resp.status == 403
    assert data["self_update_block"]["code"] == "env"

class _ForbiddenGithubDownloader:
    def __init__(self):
        self.urls = []

    async def make_request(self, method, url, **kwargs):
        self.urls.append(url)
        return False, "Access forbidden"


class _ReleaseOnlyForbiddenDownloader:
    def __init__(self):
        self.urls = []

    async def make_request(self, method, url, **kwargs):
        self.urls.append(url)
        if "/releases" in url:
            return False, "Access forbidden"
        if "/compare/" in url:
            return True, {"status": "identical", "ahead_by": 0}
        return True, {
            "sha": "1234567890abcdef",
            "commit": {
                "message": "tip commit",
                "committer": {"date": "2026-12-29T01:00:00Z"},
            },
        }


def _wire_remote_cache_test(monkeypatch, downloader):
    monkeypatch.setattr(update_routes, "get_downloader", lambda: _stub_downloader(downloader))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_local_version", staticmethod(lambda: "v1.0.0"))
    monkeypatch.setattr(
        update_routes.UpdateRoutes,
        "_get_git_info",
        staticmethod(lambda: {
            "commit_hash": "abcdef1234567",
            "short_hash": "abcdef1",
            "branch": "main",
            "commit_date": "2026-12-28",
        }),
    )


@pytest.mark.asyncio
async def test_check_updates_release_failure_is_cached_and_coalesced(monkeypatch, caplog):
    downloader = _ForbiddenGithubDownloader()
    _wire_remote_cache_test(monkeypatch, downloader)
    app = {}
    caplog.set_level("WARNING", logger="py.routes.update_routes")

    responses = await asyncio.gather(*[
        update_routes.UpdateRoutes.check_updates(
            _fake_request(query_params={"nightly": "false"}, app=app)
        )
        for _ in range(8)
    ])
    # Even explicit rechecks cannot bypass an active upstream failure cooldown.
    for _ in range(5):
        responses.append(await update_routes.UpdateRoutes.check_updates(
            _fake_request(query_params={"nightly": "false", "force": "true"}, app=app)
        ))

    payloads = [_raw_body(resp) for resp in responses]
    assert all(p["success"] is False and "Access forbidden" in p["error"] for p in payloads)
    assert all("latest_version" not in p for p in payloads)
    assert len(downloader.urls) == 1
    assert len([r for r in caplog.records if "Failed to fetch GitHub releases" in r.message]) == 1

    # After the cooldown expires, a later check retries GitHub.
    cache = app[update_routes._UPDATE_CHECK_CACHE_KEY]
    cache[False]["checked_at"] -= update_routes._UPDATE_CHECK_FAILURE_COOLDOWN_SECONDS + 1
    await update_routes.UpdateRoutes.check_updates(
        _fake_request(query_params={"nightly": "false"}, app=app)
    )
    assert len(downloader.urls) == 2


@pytest.mark.asyncio
async def test_check_updates_nightly_failure_dedupes_fetches_and_force_bursts(monkeypatch, caplog):
    downloader = _ForbiddenGithubDownloader()
    _wire_remote_cache_test(monkeypatch, downloader)
    app = {}
    caplog.set_level("WARNING", logger="py.routes.update_routes")

    for force in (False, False, True, True):
        resp = await update_routes.UpdateRoutes.check_updates(
            _fake_request(query_params={"nightly": "true", "force": str(force)}, app=app)
        )
        assert _raw_body(resp)["success"] is False

    # One commit request plus one release-list request; nothing after the cooldown starts.
    assert len(downloader.urls) == 2
    warnings = [
        r for r in caplog.records
        if "Failed to fetch GitHub commit" in r.message or "Failed to fetch GitHub releases" in r.message
    ]
    assert len(warnings) == 2


@pytest.mark.asyncio
async def test_check_updates_success_cache_and_force_min_interval(monkeypatch):
    calls = []

    class _ReleaseDownloader:
        async def make_request(self, method, url, **kwargs):
            calls.append(url)
            return True, [{
                "tag_name": "v1.2.3",
                "body": "- fix: thing",
                "published_at": "2026-12-20T00:00:00Z",
            }]

    _wire_remote_cache_test(monkeypatch, _ReleaseDownloader())
    app = {}

    first = _raw_body(await update_routes.UpdateRoutes.check_updates(
        _fake_request(query_params={"nightly": "false"}, app=app)
    ))
    second = _raw_body(await update_routes.UpdateRoutes.check_updates(
        _fake_request(query_params={"nightly": "false", "force": "true"}, app=app)
    ))
    assert first["success"] is True and first["latest_version"] == "v1.2.3"
    assert second["latest_version"] == "v1.2.3"
    assert len(calls) == 1

    entry = app[update_routes._UPDATE_CHECK_CACHE_KEY][False]
    entry["checked_at"] -= update_routes._UPDATE_CHECK_FORCE_MIN_INTERVAL_SECONDS + 1
    third = _raw_body(await update_routes.UpdateRoutes.check_updates(
        _fake_request(query_params={"nightly": "false", "force": "true"}, app=app)
    ))
    assert third["latest_version"] == "v1.2.3"
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_nightly_check_tolerates_release_notes_failure(monkeypatch, tmp_path):
    downloader = _ReleaseOnlyForbiddenDownloader()
    _wire_remote_cache_test(monkeypatch, downloader)
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    (tmp_path / ".git").mkdir()

    data = _raw_body(await update_routes.UpdateRoutes.check_updates(
        _fake_request(query_params={"nightly": "true"}, app={})
    ))

    assert data["success"] is True
    assert data["latest_version"] == "main-1234567"
    assert data["releases"] == []
    assert data["update_available"] is False


@pytest.mark.asyncio
async def test_local_git_context_runs_in_thread_and_caches_bursts(monkeypatch, tmp_path):
    routes_file = tmp_path / "py" / "routes" / "update_routes.py"
    routes_file.parent.mkdir(parents=True)
    routes_file.write_text("")
    monkeypatch.setattr(update_routes, "__file__", str(routes_file))
    (tmp_path / ".git").mkdir()

    # Verify the computation runs off the event loop thread and coalesces.
    import threading
    main_thread = threading.current_thread().name
    computed_threads = []

    def _fake_compute(plugin_root):
        computed_threads.append(threading.current_thread().name)
        return {
            "current_version": "v1.0.0",
            "git_info": {"short_hash": "abc1234", "branch": "main", "commit_date": "2026-01-01"},
            "has_git": True,
            "self_update_block": None,
        }

    monkeypatch.setattr(update_routes.UpdateRoutes, "_compute_local_git_context", staticmethod(_fake_compute))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_git_info", staticmethod(lambda: {"short_hash": "abc1234"}))
    monkeypatch.setattr(update_routes.UpdateRoutes, "_get_local_version", staticmethod(lambda: "v1.0.0"))

    async def _remote_ok(nightly, local_hash):
        return {
            "remote_version": "v1.0.0",
            "changelog": [],
            "releases": [],
            "behind_by": 0,
            "commit_date": "",
            "compare_ok": False,
            "recent_commits": [],
        }

    monkeypatch.setattr(update_routes.UpdateRoutes, "_fetch_remote_update_info", staticmethod(_remote_ok))
    app = {}
    results = await asyncio.gather(*[
        update_routes.UpdateRoutes.check_updates(_fake_request(query_params={"nightly": "false"}, app=app))
        for _ in range(5)
    ])
    assert all(_raw_body(r)["success"] is True for r in results)
    assert len(computed_threads) == 1
    assert computed_threads[0] != main_thread

    # A subsequent request within TTL reuses the cached local context.
    await update_routes.UpdateRoutes.check_updates(_fake_request(query_params={"nightly": "false"}, app=app))
    assert len(computed_threads) == 1

    # Expiring the cache recomputes, and perform_update clears the cache entry.
    app[update_routes._LOCAL_GIT_CONTEXT_CACHE_KEY]["computed_at"] -= update_routes._LOCAL_GIT_CONTEXT_TTL_SECONDS + 1
    await update_routes.UpdateRoutes.check_updates(_fake_request(query_params={"nightly": "false"}, app=app))
    assert len(computed_threads) == 2
