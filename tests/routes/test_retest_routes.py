"""Regression tests for the issues found in the private report on ComfyUI-Lora-Manager.

Copy this file into tests/routes/ of a checkout (it uses that folder's
test_base_model_routes_smoke.py helpers and the project's own conftest).
Every test asserts the FIXED behaviour: tests marked "fails on 5c1a1b6d" below
are expected to fail on that commit and pass once fixed; the rest pass on both.
Everything here is loopback-only: the only servers are ones this file starts on
127.0.0.1, and no hostname is ever resolved through real DNS (a fake table is
fed to the project's own address check).
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import logging
import os
import socket
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace

import pytest

from py.config import config as lm_config
from py.services.agent.skills.enrich_hf_metadata.readme_processor import (
    convert_readme_to_html,
)
from py.services.recipes.errors import RecipeValidationError
from py.services.recipes.persistence_service import RecipePersistenceService
from py.services.recipes.sharing_service import RecipeSharingService
from py.utils import public_url

_SMOKE = Path(__file__).with_name("test_base_model_routes_smoke.py")
_spec = importlib.util.spec_from_file_location("_smoke_helpers", _SMOKE)
smoke = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(smoke)  # type: ignore[union-attr]


def log(msg: str) -> None:
    print(f"RETEST| {msg}")


# ---------------------------------------------------------------- finding 1 / link 1
README_CASES = [
    "Nice LoRA <img src=x onerror=console.log('LM-MARKER')>",
    "# Title <img src=x onerror=console.log(1)>",
    "- item <svg onload=alert(1)>",
    "1. <script>alert(1)</script>",
    "> quote <img src=x onerror=alert(1)>",
    "| a | b |\n|---|---|\n| <img src=x onerror=alert(1)> | c |",
    "[click](javascript:alert(1))",
    '[click](https://x" onmouseover="alert(1))',
    "[c*l*](https://x*y*z)",
    "**<b onclick=x>bold</b>** `<i>` ~~<u>~~",
    "<div>\n<img src=x onerror=alert(1)>\n</div>",
    "![alt <img src=x onerror=1>](http://a/b.png)",
    "[ok](https://example.com/a?b=1&c=2)",
]


@pytest.mark.parametrize("src", README_CASES)
def test_readme_converter_never_emits_raw_markup(src):
    out = convert_readme_to_html(src)
    log(f"readme {src!r} -> {out!r}")
    lowered = out.lower()
    for bad in ("<img", "<script", "<svg", "<div", "<b ", "<u>", "<i>"):
        assert bad not in lowered
    assert 'href="javascript' not in lowered
    assert 'onmouseover="' not in lowered


# ---------------------------------------------------------------- finding 2
class _DiskRecipeScanner:
    """Mimics RecipeScanner.update_recipe_metadata (writes every key it gets)."""

    def __init__(self, recipes_dir: Path, recipe_json: Path):
        self.recipes_dir = str(recipes_dir)
        self._json = recipe_json

    async def get_recipe_json_path(self, recipe_id):
        return str(self._json)

    async def get_recipe_by_id(self, recipe_id):
        return json.loads(self._json.read_text())

    async def update_recipe_metadata(self, recipe_id, metadata):
        data = json.loads(self._json.read_text())
        data.update(metadata)
        self._json.write_text(json.dumps(data))
        return True


@pytest.mark.asyncio
async def test_recipe_update_then_share_and_delete(tmp_path):
    recipes = tmp_path / "recipes"
    recipes.mkdir()
    image = recipes / "r1.webp"
    image.write_bytes(b"recipe-image")
    outside = tmp_path / "outside-secret.txt"
    outside.write_text("SECRET")
    rjson = recipes / "r1.recipe.json"
    rjson.write_text(json.dumps({"id": "r1", "title": "t", "file_path": str(image)}))
    scanner = _DiskRecipeScanner(recipes, rjson)
    persistence = RecipePersistenceService(
        exif_utils=None, card_preview_width=512, logger=logging.getLogger("retest")
    )

    result = await persistence.update_recipe(
        recipe_scanner=scanner,
        recipe_id="r1",
        updates={"title": "x", "file_path": str(outside)},
    )
    stored = json.loads(rjson.read_text())
    log(f"recipe update payload={result.payload} stored.file_path={stored['file_path']}")
    assert stored["file_path"] == str(image)

    sharing = RecipeSharingService(logger=logging.getLogger("retest"))
    ok = await sharing.share_recipe(recipe_scanner=scanner, recipe_id="r1")
    log(f"share of legit in-dir image -> {ok.payload}")
    assert ok.payload["success"] is True

    # A recipe JSON that already carries an outside path (written before the fix,
    # or by hand) must be refused by every consumer.
    rjson.write_text(json.dumps({"id": "r1", "title": "t", "file_path": str(outside)}))
    with pytest.raises(RecipeValidationError) as share_exc:
        await sharing.share_recipe(recipe_scanner=scanner, recipe_id="r1")
    log(f"share with outside file_path -> {share_exc.value}")
    with pytest.raises(RecipeValidationError) as del_exc:
        await persistence.delete_recipe(recipe_scanner=scanner, recipe_id="r1")
    log(f"delete with outside file_path -> {del_exc.value}")
    traversal = str(recipes / ".." / "outside-secret.txt")
    rjson.write_text(json.dumps({"id": "r1", "title": "t", "file_path": traversal}))
    with pytest.raises(RecipeValidationError):
        await sharing.share_recipe(recipe_scanner=scanner, recipe_id="r1")
    assert outside.read_text() == "SECRET"


# ---------------------------------------------------------------- relink-civitai sibling
def test_relink_civitai_refuses_files_outside_roots(mock_service, mock_scanner, tmp_path, monkeypatch):
    """fails on 5c1a1b6d: relink-civitai has no root guard (200 + sidecar written outside)."""
    root = tmp_path / "models"
    root.mkdir()
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    victim = outside_dir / "notes.txt"
    victim.write_text("user document")
    mock_scanner.get_model_roots = lambda: [str(root)]

    class FakeProvider:
        async def get_model_version(self, model_id, version_id):
            return {"id": 1, "modelId": model_id, "name": "attacker", "model": {"name": "m"},
                    "baseModel": "SDXL", "images": [], "files": []}

    async def fake_provider():
        return FakeProvider()

    async def no_preview(*a, **k):
        return None

    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
    from py.services import preview_asset_service
    monkeypatch.setattr(preview_asset_service.PreviewAssetService,
                        "ensure_preview_for_metadata", no_preview)

    async def scenario():
        routes = smoke.DummyRoutes(mock_service)
        routes._metadata_sync_service._get_default_provider = fake_provider
        app = web.Application()
        routes.setup_routes(app, "test-models")
        client = TestClient(TestServer(app))
        await client.start_server()
        try:
            resp = await client.post(
                "/api/lm/test-models/relink-civitai",
                json={"file_path": str(victim), "model_id": 123, "model_version_id": 456},
            )
            return resp.status, await resp.text()
        finally:
            await client.close()

    status, body = asyncio.run(scenario())
    sidecar = outside_dir / "notes.metadata.json"
    log(f"relink-civitai outside roots -> [{status}] {body[:160]} sidecar_exists={sidecar.exists()}")
    assert status >= 400
    assert not sidecar.exists()


# ---------------------------------------------------------------- finding 5: SSRF
class _Handler(BaseHTTPRequestHandler):
    routes: dict = {}
    hits: list = []

    def do_GET(self):  # noqa: N802
        type(self).hits.append((self.server.server_address[1], self.path, self.headers.get("Host")))
        action = type(self).routes.get(self.server.server_address[1])
        if action and action[0] == "redirect":
            self.send_response(302)
            self.send_header("Location", action[1])
            self.end_headers()
            return
        body = b"INTERNAL-SECRET-BODY"
        self.send_response(200)
        self.send_header("Content-Type", "image/png")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_CONNECT(self):  # noqa: N802 - acts as a recording proxy
        type(self).hits.append((self.server.server_address[1], "CONNECT " + self.path, None))
        self.send_response(502)
        self.end_headers()

    def log_message(self, *a):
        return


def _serve():
    srv = HTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


@pytest.fixture
def loopback_servers(monkeypatch):
    _Handler.routes = {}
    _Handler.hits = []
    a, b, proxy = _serve(), _serve(), _serve()
    ports = {"a": a.server_address[1], "b": b.server_address[1], "proxy": proxy.server_address[1]}
    real_resolve = public_url._resolve_public_addresses

    # Simulated DNS. "attacker-public.example" plays a public attacker server:
    # it skips the public-address check (as a real public IP would pass it) but
    # actually lands on loopback server A. Every other name goes through the
    # project's own check, fed by a fake DNS table so nothing reaches real DNS.
    fake_dns = {"rebind.example": "127.0.0.1", "private.example": "10.0.0.5",
                "v6local.example": "::1", "mapped.example": "::ffff:127.0.0.1",
                "short.example": "127.1"}

    async def fake_resolve(hostname, port, family):
        if hostname == "attacker-public.example":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", port))]
        ip = fake_dns.get(hostname)
        if ip is None:
            raise ValueError(f"retest: unknown name {hostname}")
        fam = socket.AF_INET6 if ":" in ip else socket.AF_INET

        async def fake_gai(host, p, family=0, type=0, proto=0, flags=0):
            return [(fam, socket.SOCK_STREAM, 6, "", (ip, p))]

        loop = asyncio.get_running_loop()
        monkeypatch.setattr(loop, "getaddrinfo", fake_gai)
        return await real_resolve(hostname, port, family)

    monkeypatch.setattr(public_url, "_resolve_public_addresses", fake_resolve)
    yield ports
    for s in (a, b, proxy):
        s.shutdown()


async def _try(url):
    try:
        content, _ = await public_url.download_public_url(url)
        return f"FETCHED {content[:40]!r}"
    except Exception as exc:  # noqa: BLE001
        return f"BLOCKED {type(exc).__name__}: {exc}"


def test_ssrf_redirect_hops_and_rebinding(loopback_servers):
    p = loopback_servers
    cases = []
    # control: the simulated public server itself is reachable
    cases.append(("control: public server direct", f"http://attacker-public.example:{p['a']}/img.png", "FETCHED"))
    for target in (f"http://127.0.0.1:{p['b']}/secret", f"http://localhost:{p['b']}/secret",
                   f"http://[::1]:{p['b']}/secret", f"http://rebind.example:{p['b']}/secret",
                   f"http://short.example:{p['b']}/secret", f"http://mapped.example:{p['b']}/secret",
                   f"http://private.example:{p['b']}/secret", f"http://2130706433:{p['b']}/secret",
                   f"http://0x7f.1:{p['b']}/secret", "file:///C:/Windows/win.ini"):
        _Handler.routes[p["a"]] = ("redirect", target)
        res = asyncio.run(_try(f"http://attacker-public.example:{p['a']}/img.png"))
        cases.append((f"redirect hop -> {target}", None, res))
    _Handler.routes.pop(p["a"], None)
    # direct names resolved to loopback (DNS rebinding style: the name is
    # resolved once, by the same resolver that hands the address to connect)
    for name in ("rebind.example", "v6local.example", "short.example", "mapped.example"):
        cases.append((f"direct {name}", None, asyncio.run(_try(f"http://{name}:{p['b']}/secret"))))
    for label, url, res in cases:
        if url is not None:
            res = asyncio.run(_try(url))
        log(f"ssrf {label}: {res}")
        if label.startswith("control"):
            assert res.startswith("FETCHED")
        else:
            assert res.startswith("BLOCKED"), label
    b_hits = [h for h in _Handler.hits if h[0] == p["b"]]
    log(f"ssrf loopback server B hits: {b_hits}")
    assert b_hits == []


def test_public_download_honours_configured_proxy(loopback_servers, monkeypatch):
    """fails on 5c1a1b6d: download_public_url uses trust_env=False and ignores the app proxy.

    Expectation: with a proxy configured, the request goes through it (or the
    maintainer documents that it never does). Note: aiohttp then resolves only
    the proxy host, so PublicAddressResolver must also resolve-and-check the
    target name; otherwise a loopback proxy (Clash, v2ray) rejects everything.
    """
    p = loopback_servers
    monkeypatch.setenv("HTTP_PROXY", f"http://127.0.0.1:{p['proxy']}")
    monkeypatch.setenv("HTTPS_PROXY", f"http://127.0.0.1:{p['proxy']}")
    from py.services import settings_manager as sm
    mgr = sm.get_settings_manager()
    for k, v in {"proxy_enabled": True, "proxy_type": "http", "proxy_host": "127.0.0.1",
                 "proxy_port": str(p["proxy"])}.items():
        mgr.set(k, v)
    _Handler.hits = []
    res = asyncio.run(_try(f"http://attacker-public.example:{p['a']}/img.png"))
    proxy_hits = [h for h in _Handler.hits if h[0] == p["proxy"]]
    direct_hits = [h for h in _Handler.hits if h[0] == p["a"]]
    log(f"proxy env+app proxy set -> {res}; proxy hits={proxy_hits}; direct origin hits={direct_hits}")
    assert proxy_hits, "request bypassed the configured proxy"


# ---------------------------------------------------------------- finding 4: junctions
def _junction(link: Path, target: Path) -> None:
    subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(target)], check=True,
                   capture_output=True)


@pytest.mark.skipif(os.name != "nt", reason="Windows junction test")
def test_preview_junction_discovery(tmp_path, monkeypatch):
    user = os.environ.get("USERNAME", "")
    home = Path(os.environ["USERPROFILE"])
    root = tmp_path / "loras"
    (root / "deep" / "sub").mkdir(parents=True)
    external = tmp_path / "external_store"
    external.mkdir()
    (external / "pic.png").write_bytes(b"png")
    _junction(root / "deep" / "sub" / "linked", external)
    escape_target = tmp_path / "escape_target"
    escape_target.mkdir()
    (escape_target / "x.png").write_bytes(b"png")
    marker = tmp_path / "marker.txt"
    marker.write_text("marker")

    monkeypatch.setattr(lm_config, "_preview_root_paths", {lm_config._normalize_path(str(root))}
                        if hasattr(lm_config, "_normalize_path") else {str(root)})
    monkeypatch.setattr(lm_config, "_path_mappings", {})
    roots_before = set(lm_config._preview_root_paths)

    rel = str(marker).split(str(home) + os.sep, 1)[1] if str(marker).startswith(str(home)) else None
    checks = []
    if rel and os.path.exists(r"C:\Documents and Settings"):
        checks.append(("via C:/Documents and Settings junction",
                       f"C:/Documents and Settings/{user}/{rel}".replace("\\", "/"), False))
    checks += [
        ("C:/Windows/win.ini", "C:/Windows/win.ini", False),
        ("root/.. traversal", str(root / ".." / "marker.txt"), False),
        ("legit deep junction inside root", str(root / "deep" / "sub" / "linked" / "pic.png"), True),
        ("realpath form of discovered target", str(external / "pic.png"), True),
    ]
    for label, path, expected in checks:
        allowed = lm_config.is_preview_path_allowed(path)
        log(f"preview junction: {label}: {path} -> allowed={allowed}")
        assert allowed is expected, label
    added = set(lm_config._preview_root_paths) - roots_before
    log(f"preview roots added during run: {sorted(added)}")
    assert not any(str(a).lower().replace("\\", "/").rstrip("/").endswith(":/users") for a in added)
