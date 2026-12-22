import pytest

from py.utils.constants import NSFW_LEVELS
from py.utils.preview_selection import (
    normalize_preview_source,
    preview_source_for_url,
    resolve_mature_threshold,
    select_preview_media,
    select_preview_media_with_index,
)


def test_select_preview_returns_first_when_blur_disabled():
    images = [
        {"url": "nsfw", "type": "image", "nsfwLevel": 32},
        {"url": "safe", "type": "image", "nsfwLevel": 1},
    ]

    selected, level = select_preview_media(images, blur_mature_content=False)

    assert selected is not None
    assert selected["url"] == "nsfw"
    assert level == 32


@pytest.mark.parametrize(
    ("threshold_name", "expected_url"),
    [
        ("PG13", "pg"),
        ("R", "pg13"),
        ("X", "r"),
        ("XXX", "x"),
    ],
)
def test_select_preview_respects_configurable_threshold(threshold_name, expected_url):
    images = [
        {"url": "xxx", "type": "image", "nsfwLevel": NSFW_LEVELS["XXX"]},
        {"url": "x", "type": "image", "nsfwLevel": NSFW_LEVELS["X"]},
        {"url": "r", "type": "image", "nsfwLevel": NSFW_LEVELS["R"]},
        {"url": "pg13", "type": "image", "nsfwLevel": NSFW_LEVELS["PG13"]},
        {"url": "pg", "type": "image", "nsfwLevel": NSFW_LEVELS["PG"]},
    ]

    selected, level = select_preview_media(
        images,
        blur_mature_content=True,
        mature_threshold=NSFW_LEVELS[threshold_name],
    )

    assert selected is not None
    assert selected["url"] == expected_url
    assert level == next(item["nsfwLevel"] for item in images if item["url"] == expected_url)


def test_resolve_mature_threshold_falls_back_to_r_for_invalid_value():
    assert resolve_mature_threshold({"mature_blur_level": "invalid"}) == NSFW_LEVELS["R"]
    assert resolve_mature_threshold({}) == NSFW_LEVELS["R"]


def test_select_preview_media_with_index_preserves_original_index():
    images = [
        {"url": "nsfw", "type": "image", "nsfwLevel": 8},
        "not-a-mapping",
        {"url": "safe", "type": "image", "nsfwLevel": 1},
        {"url": "also-safe", "type": "image", "nsfwLevel": 2},
    ]

    selected, level, index = select_preview_media_with_index(
        images, blur_mature_content=True, mature_threshold=NSFW_LEVELS["R"]
    )

    assert selected is not None and selected["url"] == "safe"
    assert level == 1
    assert index == 2
    assert select_preview_media(
        images, blur_mature_content=True, mature_threshold=NSFW_LEVELS["R"]
    ) == (selected, level)


def test_select_preview_media_with_index_blur_disabled_skips_non_mapping():
    images = [
        None,
        {"url": "first-mapping", "type": "image", "nsfwLevel": 32},
        {"url": "second-mapping", "type": "image", "nsfwLevel": 1},
    ]

    selected, level, index = select_preview_media_with_index(
        images, blur_mature_content=False
    )

    assert selected is not None and selected["url"] == "first-mapping"
    assert level == 32
    assert index == 1
    assert select_preview_media(images, blur_mature_content=False) == (selected, level)


def test_select_preview_media_with_index_all_above_threshold_picks_lowest():
    images = [
        {"url": "high", "type": "image", "nsfwLevel": 16},
        {"url": "mid", "type": "image", "nsfwLevel": 12},
        {"url": "lowest", "type": "image", "nsfwLevel": 8},
    ]

    selected, level, index = select_preview_media_with_index(
        images, blur_mature_content=True, mature_threshold=NSFW_LEVELS["R"]
    )

    assert selected is not None and selected["url"] == "lowest"
    assert level == 8
    assert index == 2
    assert select_preview_media(
        images, blur_mature_content=True, mature_threshold=NSFW_LEVELS["R"]
    ) == (selected, level)


@pytest.mark.parametrize("images", [None, [], ["bad", None]])
def test_select_preview_media_with_index_empty_candidates(images):
    assert select_preview_media_with_index(
        images, blur_mature_content=True
    ) == (None, 0, None)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ({"type": "civitai", "index": 0}, {"type": "civitai", "index": 0}),
        (
            {"type": "civitai", "index": 3, "url": "https://example.com/a.jpg", "extra": 1},
            {"type": "civitai", "index": 3, "url": "https://example.com/a.jpg"},
        ),
        ({"type": "custom", "id": "abc"}, {"type": "custom", "id": "abc"}),
        (
            {"type": "custom", "id": "abc", "url": "https://example.com/c.jpg"},
            {"type": "custom", "id": "abc", "url": "https://example.com/c.jpg"},
        ),
        ({"type": "upload", "extra": "drop-me"}, {"type": "upload"}),
        ({"type": "external", "url": "https://example.com/x.jpg"}, {"type": "external", "url": "https://example.com/x.jpg"}),
        ({"type": "external"}, {"type": "external"}),
        ({"type": "civitai", "index": 1, "url": ""}, {"type": "civitai", "index": 1}),
    ],
)
def test_normalize_preview_source_valid(raw, expected):
    assert normalize_preview_source(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        None,
        "upload",
        42,
        [],
        {},
        {"type": "unknown"},
        {"type": 123},
        {"type": "civitai"},
        {"type": "civitai", "index": True},
        {"type": "civitai", "index": False},
        {"type": "civitai", "index": -1},
        {"type": "civitai", "index": "1"},
        {"type": "custom"},
        {"type": "custom", "id": ""},
        {"type": "custom", "id": 99},
    ],
)
def test_normalize_preview_source_invalid(raw):
    assert normalize_preview_source(raw) is None


def test_preview_source_for_url_exact_match_civitai_index_two():
    civitai = {
        "images": [
            {"url": "https://example.com/0.jpg"},
            {"url": "https://example.com/1.jpg"},
            {"url": "https://example.com/2.jpg"},
        ]
    }

    assert preview_source_for_url(civitai, "https://example.com/2.jpg") == {
        "type": "civitai",
        "index": 2,
        "url": "https://example.com/2.jpg",
    }


def test_preview_source_for_url_rewritten_url_match():
    original = "https://image.civitai.com/container/abc/original=true/pic.jpeg"
    rewritten = "https://image.civitai.com/container/abc/width=450,optimized=true/pic.jpeg"
    civitai = {"images": [{"url": original}]}

    assert preview_source_for_url(civitai, rewritten) == {
        "type": "civitai",
        "index": 0,
        "url": original,
    }


def test_preview_source_for_url_custom_images_match():
    civitai = {
        "images": [],
        "customImages": [
            {"id": "custom-1", "url": "https://example.com/custom.jpg"}
        ],
    }

    assert preview_source_for_url(civitai, "https://example.com/custom.jpg") == {
        "type": "custom",
        "id": "custom-1",
        "url": "https://example.com/custom.jpg",
    }


@pytest.mark.parametrize("civitai", [None, "bad", [], {"images": "not-a-list"}])
def test_preview_source_for_url_fallback_external(civitai):
    assert preview_source_for_url(civitai, "https://example.com/other.jpg") == {
        "type": "external",
        "url": "https://example.com/other.jpg",
    }
