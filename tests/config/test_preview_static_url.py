from __future__ import annotations

import urllib.parse

from py.config import Config


def test_get_preview_static_url_is_idempotent(tmp_path) -> None:
    preview_file = tmp_path / "preview image.webp"
    preview_file.write_bytes(b"preview")

    cfg = Config()
    static_url = cfg.get_preview_static_url(str(preview_file))
    assert static_url.startswith("/api/lm/previews?path=")

    # Calling it a second time must not wrap the URL again or drop its query string.
    assert cfg.get_preview_static_url(static_url) == static_url

    parsed = urllib.parse.urlsplit(cfg.get_preview_static_url(static_url))
    params = urllib.parse.parse_qs(parsed.query)
    assert params["path"] == [str(preview_file).replace("\\", "/")]


def test_get_preview_static_url_preserves_remote_and_data_urls() -> None:
    cfg = Config()
    for value in (
        "https://image.civitai.com/example/image.jpeg",
        "http://127.0.0.1:8188/api/lm/previews?path=%2Ftmp%2Fa.webp",
        "data:image/webp;base64,AAAA",
        "blob:https://example.com/uuid",
    ):
        assert cfg.get_preview_static_url(value) == value
