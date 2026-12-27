"""Equivalence fuzz and caching tests for precomputed lowercase tag sets."""

from __future__ import annotations

import random
from typing import Any, Dict

from py.services.model_cache import ModelCache
from py.services.model_query import FilterCriteria, ModelFilterSet


def _legacy_tag_pass(items: list[Dict[str, Any]], tag_filters: Any, tag_logic: str) -> list[Dict[str, Any]]:
    """Verbatim logic of the original tag comprehension implementation."""
    include_tags = set()
    exclude_tags = set()
    if isinstance(tag_filters, dict):
        for tag, state in tag_filters.items():
            if not tag:
                continue
            normalized = tag.strip().lower()
            if state == "exclude":
                exclude_tags.add(normalized)
            else:
                include_tags.add(normalized)
    else:
        include_tags = {tag.strip().lower() for tag in tag_filters if tag}

    if include_tags:
        def matches_include(item_tags):
            if not item_tags and "__no_tags__" in include_tags:
                return True
            if tag_logic == "all":
                non_special_tags = include_tags - {"__no_tags__"}
                if "__no_tags__" in include_tags:
                    if not item_tags:
                        return True
                    if non_special_tags:
                        normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
                        return all(tag in normalized_item_tags for tag in non_special_tags)
                    return True
                normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
                return all(tag in normalized_item_tags for tag in non_special_tags)
            normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
            return bool(normalized_item_tags & include_tags)

        items = [item for item in items if matches_include(item.get("tags"))]

    if exclude_tags:
        def matches_exclude(item_tags):
            if not item_tags and "__no_tags__" in exclude_tags:
                return True
            normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
            return bool(normalized_item_tags & exclude_tags)

        items = [item for item in items if not matches_exclude(item.get("tags"))]

    return items


async def test_lower_tags_fuzz_matches_legacy():
    rng = random.Random(1234)
    tag_pool = ["Anime", " anime ", "Style", "style", "photo", "__no_tags__", "", "R18", "中文 标签"]
    tag_filters_pool = [
        {"anime": "include"},
        {"anime": "include", "style": "include"},
        {"Anime": "exclude", "photo": "include"},
        {"__no_tags__": "include"},
        {"__no_tags__": "include", "anime": "include"},
        {"__no_tags__": "exclude", "style": "include"},
        ["anime", "photo"],
        ["ANIME"],
    ]

    raw_items = []
    for i in range(3000):
        tags = None if i % 17 == 0 else [rng.choice(tag_pool) for _ in range(rng.randint(0, 5))]
        raw_items.append({"file_path": f"/m/{i}", "tags": tags})

    settings = {"show_only_sfw": False}
    fs = ModelFilterSet(settings)
    cache = ModelCache(raw_data=[dict(x) for x in raw_items], folders=[])

    for case in range(400):
        tf = rng.choice(tag_filters_pool)
        logic = rng.choice(["any", "all"])
        expected = _legacy_tag_pass([dict(x) for x in raw_items], tf, logic)
        got_plain = fs.apply(raw_items, FilterCriteria(tags=tf, tag_logic=logic, search_options={"recursive": True}))
        got_pre = fs.apply(raw_items, FilterCriteria(tags=tf, tag_logic=logic, search_options={"recursive": True}, lower_tags_getter=cache.get_lower_tags_for_item))
        assert [x["file_path"] for x in got_plain] == [x["file_path"] for x in expected], f"plain mismatch case {case}"
        assert [x["file_path"] for x in got_pre] == [x["file_path"] for x in expected], f"precomputed mismatch case {case}"


async def test_lower_tags_cache_reuses_and_tracks_mutations():
    item_a = {"file_path": "/m/a", "tags": ["Anime", "Style"]}
    item_b = {"file_path": "/m/b", "tags": ["Photo"]}
    cache = ModelCache(raw_data=[item_a, item_b], folders=[])

    s1 = cache.get_lower_tags_for_item(item_a)
    s1_again = cache.get_lower_tags_for_item(item_a)
    assert s1 is s1_again and s1 == frozenset({"anime", "style"})
    # Raw item dict must not gain cache keys from side table.
    assert "lower_tags" not in item_a

    item_a["tags"] = ["Other"]
    s2 = cache.get_lower_tags_for_item(item_a)
    assert s2 == frozenset({"other"}) and s2 is not s1
