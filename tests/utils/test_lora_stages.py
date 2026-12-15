import pytest

from py.utils.lora_stages import (
    DEFAULT_STAGES,
    MAX_STAGES,
    parse_stages,
    stage_keyframes,
    stages_are_flat,
    stages_from_row_config,
)


def test_empty_value_keeps_the_default_flat_schedule():
    assert parse_stages(None) == [tuple(point) for point in DEFAULT_STAGES]
    assert parse_stages("") == [tuple(point) for point in DEFAULT_STAGES]


def test_points_are_sorted_clamped_and_anchored_at_zero():
    stages = parse_stages("[[0.5, 2], [0.2, -12]]")
    assert stages == [(0.0, -10.0), (0.2, -10.0), (0.5, 2.0)]


def test_later_point_at_same_start_wins_and_end_point_is_dropped():
    stages = parse_stages([[0, 0.1], [0.4, 0.2], [0.4, 0.8], [1.0, 1.0]])
    assert stages == [(0.0, 0.1), (0.4, 0.8)]


def test_dict_entries_use_start_strength_or_x_y():
    stages = parse_stages([
        {"start": 0.0, "strength": 0.1},
        {"x": 0.6, "y": 0.9},
    ])
    assert stages == [(0.0, 0.1), (0.6, 0.9)]


def test_row_config_requires_enabled_stages_and_rejects_bad_json():
    assert stages_from_row_config(None) is None
    assert stages_from_row_config({"enabled": False, "points": [[0, 1]]}) is None
    assert stages_from_row_config({"enabled": True}) is None
    assert stages_from_row_config({"enabled": True, "points": [[0, 0], [0.5, 1]]}) == [
        (0.0, 0.0),
        (0.5, 1.0),
    ]
    with pytest.raises(ValueError):
        stages_from_row_config({"enabled": True, "points": "not json"})
    with pytest.raises(ValueError):
        stages_from_row_config({"enabled": True, "points": [[1.0, 1.0]]})


def test_stage_count_is_capped():
    points = [[index / (MAX_STAGES + 1), 0.5] for index in range(MAX_STAGES + 1)]
    with pytest.raises(ValueError):
        parse_stages(points)


def test_keyframe_guarantees_only_the_first_stage():
    assert stage_keyframes([(0.0, 0.0), (0.4, 1.0), (0.7, 0.2)]) == [
        (0.0, 0.0, 1),
        (0.4, 1.0, 0),
        (0.7, 0.2, 0),
    ]


def test_flat_detection():
    assert stages_are_flat([(0.0, 1.0)])
    assert stages_are_flat([(0.0, 0.5), (0.5, 0.5), (0.8, 0.5)])
    assert not stages_are_flat([(0.0, 0.5), (0.5, 0.6)])
