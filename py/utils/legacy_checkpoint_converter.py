"""Convert pre-1.6 PyTorch checkpoints to safetensors without unpickling them.

PyTorch 2.16 refuses the original (non-zip) ``torch.save`` format with
``weights_only=True``, and ``weights_only=False`` runs any code the file
contains. These files are pickles, but this module deliberately does not use
``pickle``: even with an allowlist of names, its unpickler lets a crafted file
modify objects, claim gigabytes of memory with one instruction, or hang.

:class:`_StructureReader` interprets only the instructions a state dict needs.
Names in the file are compared with a fixed list and never imported, nothing it
builds can be called, and every instruction checks the type it works on.

Layout of a legacy file: four pickles (magic number, protocol version, system
info, the saved object), a fifth pickle listing storage keys, then for every
key an ``int64`` element count followed by the raw little-endian elements.
"""

from __future__ import annotations

import json
import math
import os
import shutil
import stat
import struct
import tempfile
from dataclasses import dataclass
from typing import Any, BinaryIO, Dict, List, Optional, Sequence, Set, Tuple

import numpy as np

#: Suffix appended to the original file once it has been converted. No scanner
#: (LoRA Manager's or ComfyUI's) lists it, so the backup stays out of the way.
LEGACY_BACKUP_SUFFIX = ".legacy"

_MAGIC_NUMBER = 0x1950A86A20F9469CFC6C
_PROTOCOL_VERSION = 1001

#: Limit for everything except tensor data. The largest structure among the
#: legacy models on OpenModelDB is 0.2 MB.
_MAX_STRUCTURE_BYTES = 4 * 1024 * 1024
#: Tensors may share data (tied weights), which safetensors has to repeat. The
#: limit keeps a small file from filling the disk.
_MAX_GROWTH = 4
_MAX_DIMENSIONS = 16
_MAX_INT = 2**63 - 1

#: torch storage class -> (numpy dtype carrying the bytes, safetensors dtype).
_STORAGE_DTYPES: Dict[str, Tuple[str, str]] = {
    "DoubleStorage": ("<f8", "F64"),
    "FloatStorage": ("<f4", "F32"),
    "HalfStorage": ("<f2", "F16"),
    "BFloat16Storage": ("<u2", "BF16"),
    "LongStorage": ("<i8", "I64"),
    "IntStorage": ("<i4", "I32"),
    "ShortStorage": ("<i2", "I16"),
    "CharStorage": ("|i1", "I8"),
    "ByteStorage": ("|u1", "U8"),
    "BoolStorage": ("|u1", "BOOL"),
}
_STORAGE_NAMES = {
    f"{module}.{name}": dtypes
    for module in ("torch", "torch.cuda")
    for name, dtypes in _STORAGE_DTYPES.items()
}
_ORDERED_DICT = "collections.OrderedDict"
_REBUILD_PARAMETER = "torch._utils._rebuild_parameter"
_REBUILD_TENSOR = ("torch._utils._rebuild_tensor", "torch._utils._rebuild_tensor_v2")
#: Every name a file may mention. They are only ever compared as text.
_KNOWN_NAMES = {_ORDERED_DICT, _REBUILD_PARAMETER, *_REBUILD_TENSOR, *_STORAGE_NAMES}

#: Keys that wrap a state dict, in the precedence order spandrel applies.
#: safetensors is flat, so the wrapper has to be resolved here.
_WRAPPER_KEYS = ("state_dict", "params_ema", "params-ema", "params", "model", "net")


class LegacyCheckpointError(ValueError):
    """Raised when a checkpoint cannot be converted safely."""


def _require(condition: bool, message: str = "The file is damaged") -> None:
    if not condition:
        raise LegacyCheckpointError(message)


def _printable(text: str) -> str:
    """Quote text from the file for a message: short and without control characters."""
    return ascii(text if len(text) <= 80 else text[:80] + "...")


@dataclass(frozen=True)
class _Name:
    """A class or function the file mentions, kept as text."""

    text: str


@dataclass(frozen=True)
class _Storage:
    """A block of numbers in the file, shared by one or more tensors."""

    key: str
    numel: int
    numpy_dtype: str
    safetensors_dtype: str

    @property
    def itemsize(self) -> int:
        return np.dtype(self.numpy_dtype).itemsize


@dataclass(frozen=True)
class _Tensor:
    """Which elements of a storage make up a tensor."""

    storage: _Storage
    offset: int
    size: Tuple[int, ...]
    stride: Tuple[int, ...]

    @property
    def numel(self) -> int:
        return math.prod(self.size)

    @property
    def span(self) -> int:
        """Number of stored elements from the first to the last one used."""
        if 0 in self.size:
            return 0
        return 1 + sum((dim - 1) * step for dim, step in zip(self.size, self.stride))


def _make_tensor(storage: Any, offset: Any, size: Any, stride: Any) -> _Tensor:
    """Build a tensor description that is known to stay inside its storage."""

    _require(type(storage) is _Storage and type(size) is tuple and type(stride) is tuple)
    _require(len(size) == len(stride) <= _MAX_DIMENSIONS)
    _require(all(type(n) is int and 0 <= n <= _MAX_INT for n in (offset, *size, *stride)))
    tensor = _Tensor(storage, offset, size, stride)
    # The second condition rejects expanded tensors, which repeat few elements
    # to look arbitrarily large.
    _require(offset + tensor.span <= storage.numel and tensor.numel <= storage.numel)
    return tensor


def _set_items(target: Any, items: Sequence[Any]) -> None:
    """Add alternating keys and values to a dict.

    Only text can name a weight, so numbers are replaced by the position of the
    entry: a file can choose numbers that make a dict extremely slow, which
    Python prevents for text. Hashing nested keys could take forever.
    """

    _require(type(target) is dict and len(items) % 2 == 0)
    for key, value in zip(items[::2], items[1::2]):
        _require(type(key) in (str, int))
        target[key if type(key) is str else len(target)] = value


class _StructureReader:
    """Interprets the pickled part of a legacy file as plain data.

    The result consists of None, bool, int, float, str, tuple, list, dict,
    :class:`_Name`, :class:`_Storage` and :class:`_Tensor` values. An
    instruction that is not listed in :meth:`load` is an error.
    """

    def __init__(self, handle: BinaryIO) -> None:
        self._handle = handle
        self._budget = _MAX_STRUCTURE_BYTES
        self.storages: Dict[str, _Storage] = {}

    def _spend(self, count: int) -> None:
        self._budget -= count
        _require(self._budget >= 0, "The file contains too much besides weights")

    def _read(self, count: int) -> bytes:
        self._spend(count)
        data = self._handle.read(count)
        _require(len(data) == count)
        return data

    def _read_uint(self, size: int) -> int:
        return int.from_bytes(self._read(size), "little")

    def _read_line(self) -> str:
        line = self._handle.readline(1024)
        self._spend(len(line))
        _require(line.endswith(b"\n"))
        return line[:-1].decode("utf-8")

    def _make_name(self, module: str, name: str) -> _Name:
        text = f"{module}.{name}"
        _require(
            text in _KNOWN_NAMES,
            f"The file contains more than plain weights ({_printable(text)}), "
            "so it cannot be converted safely",
        )
        return _Name(text)

    def _make_storage(self, reference: Any) -> _Storage:
        _require(type(reference) is tuple and len(reference) == 6)
        kind, name, key, _location, numel, view = reference
        _require(
            kind == "storage" and type(name) is _Name and name.text in _STORAGE_NAMES and view is None,
            "The file uses an unsupported storage layout",
        )
        _require(type(key) is str and type(numel) is int and 0 <= numel <= _MAX_INT)
        storage = _Storage(key, numel, *_STORAGE_NAMES[name.text])
        _require(self.storages.setdefault(key, storage) == storage)
        return storage

    def _rebuild(self, name: Any, arguments: Any) -> Any:
        """Evaluate the few constructors a state dict uses."""

        _require(type(name) is _Name and type(arguments) is tuple)
        if name.text in _REBUILD_TENSOR:
            # The rest is requires_grad, backward hooks and metadata.
            return _make_tensor(*arguments[:4])
        if name.text == _REBUILD_PARAMETER:
            return arguments[0]
        _require(name.text == _ORDERED_DICT and len(arguments) <= 1)
        # Python 2 passes the items here, Python 3 adds them afterwards.
        pairs = arguments[0] if arguments else ()
        _require(type(pairs) in (list, tuple))
        # One list can be passed any number of times, so count it every time.
        self._spend(len(pairs))
        result: Dict[Any, Any] = {}
        for pair in pairs:
            _require(type(pair) in (list, tuple) and len(pair) == 2)
            _set_items(result, pair)
        return result

    def load(self) -> Any:
        """Read one pickle."""

        stack: List[Any] = []
        marks: List[int] = []
        memo: Dict[str, Any] = {}  # Text keys for the reason given in _set_items.

        def pop(count: int) -> List[Any]:
            start = len(stack) - count
            _require(0 <= start <= len(stack))
            items = stack[start:]
            del stack[start:]
            return items

        def pop_to_mark() -> List[Any]:
            return pop(len(stack) - marks.pop())

        while True:
            op = self._read(1)
            if op == b"\x80":  # PROTO
                self._read(1)
            elif op == b".":  # STOP
                return stack.pop()

            # Values
            elif op == b"N":  # NONE
                stack.append(None)
            elif op == b"\x88":  # NEWTRUE
                stack.append(True)
            elif op == b"\x89":  # NEWFALSE
                stack.append(False)
            elif op == b"K":  # BININT1
                stack.append(self._read_uint(1))
            elif op == b"M":  # BININT2
                stack.append(self._read_uint(2))
            elif op == b"J":  # BININT
                stack.append(struct.unpack("<i", self._read(4))[0])
            elif op == b"\x8a":  # LONG1
                data = self._read(self._read_uint(1))
                stack.append(int.from_bytes(data, "little", signed=True))
            elif op == b"G":  # BINFLOAT
                stack.append(struct.unpack(">d", self._read(8))[0])
            elif op == b"X":  # BINUNICODE
                stack.append(self._read(self._read_uint(4)).decode("utf-8"))
            elif op == b"U":  # SHORT_BINSTRING, a Python 2 string
                stack.append(self._read(self._read_uint(1)).decode("utf-8"))

            # Containers
            elif op == b"(":  # MARK
                marks.append(len(stack))
            elif op == b")":  # EMPTY_TUPLE
                stack.append(())
            elif op in (b"\x85", b"\x86", b"\x87"):  # TUPLE1, TUPLE2, TUPLE3
                stack.append(tuple(pop(op[0] - 0x84)))
            elif op == b"t":  # TUPLE
                stack.append(tuple(pop_to_mark()))
            elif op == b"]":  # EMPTY_LIST
                stack.append([])
            elif op in (b"a", b"e"):  # APPEND, APPENDS
                items = pop(1) if op == b"a" else pop_to_mark()
                _require(type(stack[-1]) is list)
                stack[-1].extend(items)
            elif op == b"}":  # EMPTY_DICT
                stack.append({})
            elif op in (b"s", b"u"):  # SETITEM, SETITEMS
                items = pop(2) if op == b"s" else pop_to_mark()
                _set_items(stack[-1], items)

            # Values used more than once
            elif op in (b"q", b"r"):  # BINPUT, LONG_BINPUT
                memo[str(self._read_uint(1 if op == b"q" else 4))] = stack[-1]
            elif op in (b"h", b"j"):  # BINGET, LONG_BINGET
                stack.append(memo[str(self._read_uint(1 if op == b"h" else 4))])

            # Names and what is built from them
            elif op == b"c":  # GLOBAL
                stack.append(self._make_name(self._read_line(), self._read_line()))
            elif op == b"R":  # REDUCE
                stack.append(self._rebuild(*pop(2)))
            elif op == b"Q":  # BINPERSID
                stack.append(self._make_storage(stack.pop()))
            elif op == b"b":  # BUILD, here only extra attributes of an OrderedDict
                target, _attributes = pop(2)
                _require(type(target) is dict)
                stack.append(target)
            else:
                raise LegacyCheckpointError(
                    f"The file contains more than plain weights (instruction {op.hex()})"
                )


def _read_structure(handle: BinaryIO, file_size: int) -> Tuple[Any, Dict[str, int]]:
    """Return the saved object and the file position of each storage's data."""

    reader = _StructureReader(handle)
    not_legacy = "The file is not a legacy PyTorch checkpoint"
    _require(reader.load() == _MAGIC_NUMBER, not_legacy)
    _require(reader.load() == _PROTOCOL_VERSION, not_legacy)
    system = reader.load()
    _require(type(system) is dict)
    _require(
        system.get("little_endian", True) is True, "Big-endian checkpoints are not supported"
    )
    saved_object = reader.load()
    keys = reader.load()

    _require(type(keys) is list)
    positions: Dict[str, int] = {}
    for key in keys:
        _require(type(key) is str and key in reader.storages and key not in positions)
        storage = reader.storages[key]
        (numel,) = struct.unpack("<q", handle.read(8))
        start = handle.tell()
        end = start + storage.numel * storage.itemsize
        _require(numel == storage.numel and end <= file_size, "The file is truncated or damaged")
        positions[key] = start
        handle.seek(end)
    return saved_object, positions


def _contains_tensor(value: Any, visited: Set[int]) -> bool:
    """Search nested containers, looking into shared ones only once."""

    pending = [value]
    while pending:
        item = pending.pop()
        if type(item) is _Tensor:
            return True
        if type(item) in (dict, list, tuple) and id(item) not in visited:
            visited.add(id(item))
            pending.extend(item.values() if type(item) is dict else item)
    return False


def _select_tensors(saved_object: Any) -> Tuple[Dict[str, _Tensor], int]:
    """Return the flat state dict and the number of other values left out."""

    state = saved_object
    for _ in _WRAPPER_KEYS:
        _require(type(state) is dict, "The file does not contain a state dict")
        wrapped = [state[key] for key in _WRAPPER_KEYS if type(state.get(key)) is dict]
        if not wrapped:
            break
        state = wrapped[0]

    tensors: Dict[str, _Tensor] = {}
    skipped = 0
    visited: Set[int] = set()
    for key, value in state.items():
        if type(key) is str and type(value) is _Tensor:
            tensors[key] = value
        else:
            # Dropping nested tensors would silently lose weights.
            _require(
                not _contains_tensor(value, visited),
                "The file has a nested layout that safetensors cannot represent "
                f"({_printable(str(key))})",
            )
            skipped += 1
    _require(bool(tensors), "The file does not contain any tensors")
    return tensors, skipped


def _build_header(
    tensors: Dict[str, _Tensor], positions: Dict[str, int], file_size: int
) -> Tuple[bytes, int]:
    """Return the safetensors header and the size of the data that follows it."""

    entries = ['"__metadata__":{"format":"pt"}']
    end = effort = 0
    for name, tensor in tensors.items():
        storage = tensor.storage
        _require(name != "__metadata__" and storage.key in positions)
        start, end = end, end + tensor.numel * storage.itemsize
        description = {
            "dtype": storage.safetensors_dtype,
            "shape": tensor.size,
            "data_offsets": (start, end),
        }
        entries.append(json.dumps({name: description}, separators=(",", ":"))[1:-1])
        effort += len(entries[-1]) + max(tensor.numel, tensor.span) * storage.itemsize
        _require(
            effort <= _MAX_GROWTH * file_size, "The file describes far more data than it contains"
        )
    encoded = ("{" + ",".join(entries) + "}").encode("ascii")
    encoded += b" " * (-len(encoded) % 8)
    return struct.pack("<Q", len(encoded)) + encoded, end


def _read_tensor(handle: BinaryIO, position: int, tensor: _Tensor) -> np.ndarray:
    """Read a tensor's elements as one contiguous array."""

    itemsize = tensor.storage.itemsize
    handle.seek(position + tensor.offset * itemsize)
    data = handle.read(tensor.span * itemsize)
    _require(len(data) == tensor.span * itemsize, "The file changed while it was being read")
    strides = [step * itemsize if dim > 1 else 0 for dim, step in zip(tensor.size, tensor.stride)]
    # numpy raises ValueError if size and strides reach outside ``data``.
    view = np.ndarray(tensor.size, tensor.storage.numpy_dtype, data, 0, strides)
    return np.ascontiguousarray(view)


@dataclass(frozen=True)
class ConversionResult:
    """Outcome of a successful conversion."""

    tensor_count: int
    skipped_count: int


def convert_legacy_checkpoint(source: str, destination: str) -> ConversionResult:
    """Write the weights of ``source`` to ``destination`` as safetensors.

    ``source`` is only read. The output appears under its final name once it
    is complete, and an existing ``destination`` is never overwritten.

    Raises:
        LegacyCheckpointError: The file is not a legacy checkpoint, is damaged,
            or holds anything other than plain weights.
        FileExistsError: ``destination`` already exists.
    """

    if os.path.lexists(destination):
        raise FileExistsError(destination)

    directory = os.path.dirname(destination) or "."
    temporary: Optional[str] = None
    try:
        with open(source, "rb") as handle:
            source_stat = os.fstat(handle.fileno())
            try:
                saved_object, positions = _read_structure(handle, source_stat.st_size)
                tensors, skipped = _select_tensors(saved_object)
                header, data_size = _build_header(tensors, positions, source_stat.st_size)
            except LegacyCheckpointError:
                raise
            except (IndexError, KeyError, TypeError, ValueError, struct.error) as exc:
                raise LegacyCheckpointError("The file is damaged") from exc

            _require(
                shutil.disk_usage(directory).free > len(header) + data_size,
                "Not enough free disk space to convert this model",
            )
            descriptor, temporary = tempfile.mkstemp(
                prefix=".lm-convert-", suffix=".tmp", dir=directory
            )
            with os.fdopen(descriptor, "wb") as output:
                output.write(header)
                for tensor in tensors.values():
                    if tensor.numel:
                        output.write(_read_tensor(handle, positions[tensor.storage.key], tensor))

        # mkstemp creates private files; the model should stay as readable as
        # the original, but never become executable.
        os.chmod(temporary, (source_stat.st_mode & 0o666) | stat.S_IWUSR)
        if os.path.lexists(destination):
            raise FileExistsError(destination)
        os.replace(temporary, destination)
        temporary = None
    finally:
        if temporary is not None and os.path.exists(temporary):
            os.remove(temporary)

    return ConversionResult(tensor_count=len(tensors), skipped_count=skipped)
