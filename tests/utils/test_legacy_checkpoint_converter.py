"""Tests for the torch-free legacy checkpoint converter.

Fixtures are assembled opcode by opcode so the suite needs no torch.
"""

from __future__ import annotations

import collections
import json
import os
import pickle
import struct
import sys
import time
import tracemalloc
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from safetensors.numpy import load_file

from py.utils import legacy_checkpoint_converter as converter
from py.utils.legacy_checkpoint_converter import (
    LegacyCheckpointError,
    convert_legacy_checkpoint,
)

MAGIC = 0x1950A86A20F9469CFC6C


class _Global:
    """Pickles as a reference to ``module.name``."""

    def __init__(self, module: str, name: str) -> None:
        self.path = (module, name)


class _Pid:
    def __init__(self, value) -> None:
        self.value = value


class _Call:
    def __init__(self, function: _Global, args: tuple) -> None:
        self.function, self.args = function, args


class _Build:
    """Emits BUILD, which updates the attributes of an existing object."""

    def __init__(self, target, state) -> None:
        self.target, self.state = target, state


class _Raw:
    """Instructions written as they are."""

    def __init__(self, data: bytes) -> None:
        self.data = data


class _Pickler(pickle._Pickler):  # type: ignore[name-defined]
    """Pure-Python pickler able to emit names that are not importable here."""

    def save(self, obj, save_persistent_id=True):
        if isinstance(obj, _Raw):
            self.write(obj.data)
        elif isinstance(obj, _Global):
            self.write(b"c" + "\n".join(obj.path).encode() + b"\n")
        elif isinstance(obj, _Pid):
            self.save(obj.value)
            self.write(pickle.BINPERSID)
        elif isinstance(obj, _Call) and id(obj) in self.memo:
            self.write(self.get(self.memo[id(obj)][0]))
        elif isinstance(obj, _Call):
            self.save(obj.function)
            self.save(obj.args)
            self.write(pickle.REDUCE)
            self.memoize(obj)
        elif isinstance(obj, _Build):
            self.save(obj.target)
            self.save(obj.state)
            self.write(pickle.BUILD)
        else:
            super().save(obj, save_persistent_id)


def tensor(key, array, *, size=None, stride=None, offset=0, storage="FloatStorage"):
    size = array.shape if size is None else size
    if stride is None:
        stride = tuple(int(np.prod(size[i + 1:])) for i in range(len(size)))
    pid = _Pid(("storage", _Global("torch", storage), key, "cpu", array.size, None))
    return _Call(
        _Global("torch._utils", "_rebuild_tensor_v2"),
        (pid, offset, size, stride, False, collections.OrderedDict()),
    )


def write_legacy(path: Path, obj, storages: dict) -> Path:
    with open(path, "wb") as handle:
        for item in (MAGIC, 1001, {"little_endian": True}, obj, list(storages)):
            _Pickler(handle, 2).dump(item)
        for array in storages.values():
            handle.write(struct.pack("<q", array.size))
            handle.write(array.tobytes())
    return path


@pytest.fixture
def weights():
    return np.arange(6, dtype="<f4").reshape(2, 3)


def test_converts_plain_state_dict(tmp_path, weights):
    source = write_legacy(tmp_path / "m.pth", {"w": tensor("0", weights)}, {"0": weights})
    before = source.read_bytes()

    result = convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))

    assert result.tensor_count == 1
    np.testing.assert_array_equal(load_file(tmp_path / "m.safetensors")["w"], weights)
    assert source.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["m.pth", "m.safetensors"]


def test_views_transposes_and_empty_tensors(tmp_path, weights):
    state = {
        "t": tensor("0", weights, size=(3, 2), stride=(1, 3)),
        "row": tensor("0", weights, size=(3,), stride=(1,), offset=3),
        "empty": tensor("0", weights, size=(0, 3), stride=(3, 1)),
        "scalar": tensor("0", weights, size=(), stride=(), offset=5),
    }
    source = write_legacy(tmp_path / "m.pth", state, {"0": weights})
    convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))

    loaded = load_file(tmp_path / "m.safetensors")
    np.testing.assert_array_equal(loaded["t"], weights.T)
    np.testing.assert_array_equal(loaded["row"], weights[1])
    assert loaded["empty"].shape == (0, 3)
    assert loaded["scalar"].shape == () and loaded["scalar"] == 5


def test_keeps_dtypes(tmp_path):
    arrays = {
        "HalfStorage": np.array([1.5, -2], "<f2"),
        "LongStorage": np.array([2**40, -1], "<i8"),
        "BFloat16Storage": np.array([0x3F80, 0x4000], "<u2"),
    }
    state = {name: tensor(name, a, storage=name) for name, a in arrays.items()}
    source = write_legacy(tmp_path / "m.pth", state, arrays)
    target = tmp_path / "m.safetensors"
    convert_legacy_checkpoint(str(source), str(target))

    raw = target.read_bytes()
    (length,) = struct.unpack("<Q", raw[:8])
    header = json.loads(raw[8:8 + length])
    assert [header[name]["dtype"] for name in arrays] == ["F16", "I64", "BF16"]
    start, end = header["BFloat16Storage"]["data_offsets"]
    assert raw[8 + length + start:8 + length + end] == arrays["BFloat16Storage"].tobytes()


def test_prefers_ema_weights_and_ignores_training_state(tmp_path, weights):
    ema = weights + 100
    state = {
        "params": {"w": tensor("0", weights)},
        "params_ema": {"w": tensor("1", ema), "epoch": 3},
    }
    source = write_legacy(tmp_path / "m.pth", state, {"0": weights, "1": ema})
    result = convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))

    np.testing.assert_array_equal(load_file(tmp_path / "m.safetensors")["w"], ema)
    assert result.skipped_count == 1


def test_refuses_to_drop_nested_weights(tmp_path, weights):
    state = {"w": tensor("0", weights), "string_to_param": {"*": tensor("0", weights)}}
    source = write_legacy(tmp_path / "m.pt", state, {"0": weights})
    with pytest.raises(LegacyCheckpointError, match="nested layout"):
        convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))


@pytest.mark.parametrize(
    "module, name",
    [("os", "system"), ("builtins", "eval"), ("torch", "load"), ("collections", "Counter")],
)
def test_never_resolves_foreign_names(tmp_path, weights, module, name):
    marker = tmp_path / "executed"
    state = {
        "w": tensor("0", weights),
        "x": _Call(_Global(module, name), (f"touch {marker}",)),
    }
    source = write_legacy(tmp_path / "m.pth", state, {"0": weights})
    with pytest.raises(LegacyCheckpointError, match=f"{module}.{name}"):
        convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))
    assert not marker.exists()
    assert [p.name for p in tmp_path.iterdir()] == ["m.pth"]


def test_does_not_import_modules_named_in_the_file(tmp_path, weights, monkeypatch):
    package = tmp_path / "path"
    package.mkdir()
    (package / "lm_evil_module.py").write_text("raise SystemExit('imported')")
    monkeypatch.syspath_prepend(str(package))
    source = write_legacy(
        tmp_path / "m.pth", {"x": _Global("lm_evil_module", "thing")}, {"0": weights}
    )
    with pytest.raises(LegacyCheckpointError):
        convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))
    assert "lm_evil_module" not in sys.modules


@pytest.mark.parametrize(
    "size, stride, offset",
    [
        ((3, 3), (3, 1), 0),
        ((2, 3), (3, 1), 1),
        ((10**9,), (0,), 0),
        ((2, 3), (-3, 1), 3),
        ((2**2000,) * 9, (0,) * 9, 0),
        ((1,) * 17, (1,) * 17, 0),
        ((2, 3), (3,), 0),
        ((True,), (1,), 0),
    ],
)
def test_rejects_tensors_outside_their_storage(tmp_path, weights, size, stride, offset):
    state = {"w": tensor("0", weights, size=size, stride=stride, offset=offset)}
    source = write_legacy(tmp_path / "m.pth", state, {"0": weights})
    with pytest.raises(LegacyCheckpointError):
        convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))


@pytest.mark.parametrize("cut", [1, 20, 60])
def test_rejects_truncated_files(tmp_path, weights, cut):
    source = write_legacy(tmp_path / "m.pth", {"w": tensor("0", weights)}, {"0": weights})
    source.write_bytes(source.read_bytes()[:-cut])
    with pytest.raises(LegacyCheckpointError):
        convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))
    assert [p.name for p in tmp_path.iterdir()] == ["m.pth"]


@pytest.mark.parametrize("target", ["storage type", "storage", "tensor", "function"])
def test_descriptions_cannot_be_modified(tmp_path, weights, target):
    storage_type = _Global("torch", "FloatStorage")
    storage = _Pid(("storage", storage_type, "1", "cpu", 6, None))
    value, state = {
        "storage type": (storage_type, {"numpy_dtype": "O"}),
        "storage": (storage, {"numel": 10**9, "data_offset": 0}),
        "tensor": (tensor("0", weights), {"size": (10**6,)}),
        "function": (_Global("torch._utils", "_rebuild_tensor_v2"), (None, {"x": 1})),
    }[target]
    state_dict = {"w": tensor("0", weights), "x": _Build(value, state)}
    source = write_legacy(tmp_path / "m.pth", state_dict, {"0": weights})
    with pytest.raises(LegacyCheckpointError):
        convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))


#: The only instructions the reader knows, see ``_StructureReader.load``.
SUPPORTED = b"\x80.N\x88\x89KMJ\x8aGXU()\x85\x86\x87t]ae}suqrhjcRQb"
#: Nested pairs of the previous pair: 2**64 values described in 0.3 KB.
NESTED = _Raw(b"K\x01q\xf0" + b"h\xf0\x86q\xf0" * 64)


def convert(tmp_path, obj, weights):
    source = write_legacy(tmp_path / "m.pth", obj, {"0": weights})
    return convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))


@pytest.mark.parametrize("op", sorted(set(range(256)) - set(SUPPORTED)))
def test_other_instructions_are_refused(tmp_path, weights, op):
    with pytest.raises(LegacyCheckpointError, match=f"instruction {op:02x}"):
        convert(tmp_path, {"w": tensor("0", weights), "x": _Raw(bytes([op]))}, weights)


@pytest.mark.parametrize("op", SUPPORTED)
def test_instructions_without_operands_are_refused(tmp_path, weights, op):
    with pytest.raises(LegacyCheckpointError):
        convert(tmp_path, _Raw(bytes([op])), weights)


@pytest.mark.parametrize(
    "instructions",
    [
        pytest.param(b"]K\x01K\x02s", id="set an item of a list"),
        pytest.param(b"](K\x01K\x02u", id="set items of a list"),
        pytest.param(b"}K\x01a", id="append to a dict"),
        pytest.param(b"ctorch._utils\n_rebuild_tensor_v2\nK\x01K\x02s", id="set an item of a function"),
        pytest.param(b"K\x01)R", id="call a number"),
        pytest.param(b"ctorch\nFloatStorage\n)R", id="call a storage type"),
    ],
)
def test_instructions_check_what_they_work_on(tmp_path, weights, instructions):
    with pytest.raises(LegacyCheckpointError, match="damaged"):
        convert(tmp_path, {"w": tensor("0", weights), "x": _Raw(instructions)}, weights)


def test_nested_keys_are_refused(tmp_path, weights):
    """Hashing this key would never finish."""
    with pytest.raises(LegacyCheckpointError):
        convert(tmp_path, {"w": tensor("0", weights), "x": _Raw(b"}" + NESTED.data + b"Ns")}, weights)


def test_shared_values_are_searched_once(tmp_path, weights):
    result = convert(tmp_path, {"x": NESTED, "w": tensor("0", weights)}, weights)
    assert (result.tensor_count, result.skipped_count) == (1, 1)


def test_repeated_lists_count_every_time(tmp_path, weights, monkeypatch):
    monkeypatch.setattr(converter, "_MAX_STRUCTURE_BYTES", 300_000)
    pairs = b"](" + b"X\x01\x00\x00\x00aN\x86q\xf1" + b"h\xf1" * 20_000 + b"eq\xf2"
    repeat = b"(" + b"ccollections\nOrderedDict\nh\xf2\x85R" * 100 + b"t"
    with pytest.raises(LegacyCheckpointError, match="too much besides weights"):
        convert(tmp_path, {"w": tensor("0", weights), "x": _Raw(pairs), "y": _Raw(repeat)}, weights)


def test_memory_follows_the_file_and_not_its_claims(tmp_path, weights):
    state = {"w": tensor("0", weights), "x": _Raw(b"K\x01r\xff\xff\xff\x03")}
    tracemalloc.start()
    try:
        convert(tmp_path, state, weights)
        assert tracemalloc.get_traced_memory()[1] < 20_000_000
    finally:
        tracemalloc.stop()


@pytest.mark.parametrize(
    ("start", "each", "end"),
    [
        pytest.param(b"(N", b"r%b", b"t", id="memo"),
        pytest.param(b"}(", b"J%bN", b"u", id="keys"),
    ],
)
def test_chosen_numbers_do_not_slow_down_lookups(tmp_path, weights, start, each, end):
    """As dict keys, these numbers make every access check most of the entries."""
    slots, numbers = 2**19, [1]
    while len(numbers) < 310_000:
        numbers.append((5 * numbers[-1] + 1) % slots)
    numbers += [1 + slots * (i + 1) for i in range(1000)] * 300

    def cpu_time(name, values):
        directory = tmp_path / name
        directory.mkdir()
        raw = start + b"".join(each % struct.pack("<i", n) for n in values) + end
        started = time.process_time()
        result = convert(directory, {"w": tensor("0", weights), "x": _Raw(raw)}, weights)
        elapsed = time.process_time() - started
        assert (result.tensor_count, result.skipped_count) == (1, 1)
        return elapsed

    # Relative, so that a slow machine cannot fail it. Unprotected, it is 25x.
    ordinary = cpu_time("ordinary", range(len(numbers)))
    assert cpu_time("crafted", numbers) < 5 * ordinary


def test_numbers_as_keys_do_not_replace_text(tmp_path, weights):
    result = convert(tmp_path, {"0": tensor("0", weights), 0: 1, 1: 2}, weights)
    assert (result.tensor_count, result.skipped_count) == (1, 2)


def test_long_descriptions_count_as_output(tmp_path, weights):
    empty = tensor("0", weights, size=(0,) + (2**63 - 1,) * 15, stride=(1,) * 16)
    with pytest.raises(LegacyCheckpointError, match="far more data"):
        convert(tmp_path, {f"w{i}": empty for i in range(1000)}, weights)


def test_small_files_cannot_fill_the_disk(tmp_path):
    weights = np.zeros(100_000, "<f4")
    with pytest.raises(LegacyCheckpointError, match="far more data"):
        convert(tmp_path, {f"w{i}": tensor("0", weights) for i in range(100)}, weights)
    assert [p.name for p in tmp_path.iterdir()] == ["m.pth"]


def test_tied_weights_are_repeated(tmp_path, weights):
    convert(tmp_path, {"a": tensor("0", weights), "b": tensor("0", weights)}, weights)
    loaded = load_file(tmp_path / "m.safetensors")
    np.testing.assert_array_equal(loaded["a"], loaded["b"])


def test_refuses_without_free_space(tmp_path, weights, monkeypatch):
    monkeypatch.setattr(converter.shutil, "disk_usage", lambda _path: SimpleNamespace(free=10))
    with pytest.raises(LegacyCheckpointError, match="disk space"):
        convert(tmp_path, {"w": tensor("0", weights)}, weights)


def test_messages_quote_names_from_the_file(tmp_path, weights):
    with pytest.raises(LegacyCheckpointError) as error:
        convert(tmp_path, {"x": _Global("\x1b]0;owned\x07" + "a" * 500, "b")}, weights)
    assert str(error.value).isprintable() and len(str(error.value)) < 250


def test_reads_python_2_files(tmp_path, weights):
    name = _Raw(b"U\x01w")
    items = _Call(_Global("collections", "OrderedDict"), ([[name, tensor("0", weights)]],))
    convert(tmp_path, items, weights)
    np.testing.assert_array_equal(load_file(tmp_path / "m.safetensors")["w"], weights)


def test_never_overwrites(tmp_path, weights):
    source = write_legacy(tmp_path / "m.pth", {"w": tensor("0", weights)}, {"0": weights})
    target = tmp_path / "m.safetensors"
    target.write_bytes(b"mine")
    with pytest.raises(FileExistsError):
        convert_legacy_checkpoint(str(source), str(target))
    assert target.read_bytes() == b"mine"


@pytest.mark.skipif(os.name == "nt", reason="POSIX permissions")
def test_output_is_as_readable_as_the_original(tmp_path, weights):
    source = write_legacy(tmp_path / "m.pth", {"w": tensor("0", weights)}, {"0": weights})
    source.chmod(0o755)
    convert_legacy_checkpoint(str(source), str(tmp_path / "m.safetensors"))
    assert (tmp_path / "m.safetensors").stat().st_mode & 0o777 == 0o644
