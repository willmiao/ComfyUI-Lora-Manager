from dataclasses import dataclass, asdict, field
from typing import Callable, Dict, Optional, List, Any
from datetime import datetime
import os
from .constants import (
    CIVITAI_TYPE_TO_OTHER_SUB_TYPE,
    INVALID_AUTOV3_EMPTY_HASH,
    MODEL_FILE_EXTENSIONS,
)
from .model_utils import determine_base_model


def normalize_autov3(value: Any) -> Optional[str]:
    """Normalize a raw Civitai AutoV3 value to the canonical 12-char form.

    Returns the first 12 characters, lowercased, when ``value`` is a string
    of at least 12 characters. The empty-string SHA256 placeholder
    (``e3b0c44298fc``) is rejected — it is a repackaging-tool artifact, not a
    real hash.

    Returns ``None`` when the value is unusable.
    """
    if isinstance(value, str) and len(value) >= 12:
        candidate = value[:12].lower()
        if candidate != INVALID_AUTOV3_EMPTY_HASH:
            return candidate
    return None


def autov3_from_civitai_files(civitai_data: Optional[Dict[str, Any]], sha256: str) -> Optional[str]:
    """Extract the AutoV3 hash from Civitai metadata for the matching file.

    Civitai versions can ship multiple files; the AutoV3 hash is only valid
    for the file whose ``hashes.SHA256`` equals the local model's sha256.
    Matching is case-insensitive.

    Returns ``None`` when no Civitai data, no matching file, or no usable
    AutoV3 hash is available.
    """
    if not civitai_data or not sha256:
        return None
    target_sha = sha256.lower()
    for file_info in civitai_data.get("files") or []:
        if not isinstance(file_info, dict):
            continue
        hashes = file_info.get("hashes") or {}
        file_sha = (hashes.get("SHA256") or "").lower()
        if file_sha and file_sha == target_sha:
            return normalize_autov3(hashes.get("AutoV3"))
    return None


#: CivitAI ``files[].metadata.fp`` values that describe a quantized weight
#: format, mapped to the canonical badge name. Full-precision values
#: ("fp16", "bf16", "fp32") are deliberately absent: they are not
#: quantizations and never produce a badge.
CIVITAI_FP_TO_QUANTIZATION: Dict[str, str] = {
    "fp8": "FP8",
    "nvfp4": "NVFP4",
    "int8": "INT8",
}

#: Where the current quantization value came from:
#: - "content": detected from the file header (authoritative, sticky)
#: - "civitai": CivitAI ``files[].metadata.fp`` fallback (recomputed when the
#:   link changes, so a relink to another precision corrects the badge)
#: - "manual": user override (never touched by automatic flows)
QUANTIZATION_SOURCE_CONTENT = "content"
QUANTIZATION_SOURCE_CIVITAI = "civitai"
QUANTIZATION_SOURCE_MANUAL = "manual"


def quantization_from_civitai_files(civitai_data: Optional[Dict[str, Any]], sha256: str) -> Optional[str]:
    """Extract the quantization from Civitai metadata for the matching file.

    Fallback for when content-based detection found nothing: Civitai reports
    the precision of each file under ``files[].metadata.fp`` ("fp8", "nvfp4",
    "int8", "fp16", ...). Only quantized formats produce a value (see
    :data:`CIVITAI_FP_TO_QUANTIZATION`); full-precision files are not
    quantizations. The value is only valid for the file whose
    ``hashes.SHA256`` equals the local model's sha256 (case-insensitive).

    Returns ``None`` when no Civitai data, no matching file, or the matching
    file is not a quantized format.
    """
    if not civitai_data or not sha256:
        return None
    target_sha = sha256.lower()
    for file_info in civitai_data.get("files") or []:
        if not isinstance(file_info, dict):
            continue
        hashes = file_info.get("hashes") or {}
        file_sha = (hashes.get("SHA256") or "").lower()
        if file_sha and file_sha == target_sha:
            file_metadata = file_info.get("metadata")
            if isinstance(file_metadata, dict):
                fp = file_metadata.get("fp")
                if isinstance(fp, str):
                    return CIVITAI_FP_TO_QUANTIZATION.get(fp.lower())
            return None
    return None


def infer_quantization_source(
    quantization: Optional[str], source: Optional[str]
) -> Optional[str]:
    """Best-effort source for values written before source tracking existed.

    GGUF quantization names ("Q4_K_M", ...) can only come from content
    detection — CivitAI never reports them — so they are treated as
    content-derived. Anything else (notably "FP8") is conservatively treated
    as a CivitAI fallback value, so a later relink to another precision can
    correct a badge that was mislabeled by the uploader.
    """
    if source or not quantization:
        return source
    from .gguf_utils import content_detected_quantization_names

    if quantization in content_detected_quantization_names():
        return QUANTIZATION_SOURCE_CONTENT
    return QUANTIZATION_SOURCE_CIVITAI


def resolve_quantization(
    file_path: Optional[str],
    civitai_data: Optional[Dict[str, Any]],
    sha256: str,
) -> tuple[Optional[str], Optional[str]]:
    """Resolve ``(quantization, source)`` for a model: content first, CivitAI fp fallback.

    Content detection (GGUF ``general.file_type`` / safetensors tensor dtypes)
    is authoritative. The CivitAI fp flag is only used when content detection
    is inconclusive. ``(None, None)`` means neither yielded a value.
    ``file_path`` may be ``None`` (e.g. metadata fetch before the download
    finished); detection is skipped then.
    """
    if file_path:
        from .gguf_utils import detect_quantization

        detected = detect_quantization(file_path)
        if detected:
            return detected, QUANTIZATION_SOURCE_CONTENT
    civitai_value = quantization_from_civitai_files(civitai_data, sha256)
    if civitai_value:
        return civitai_value, QUANTIZATION_SOURCE_CIVITAI
    return None, None


def strip_model_extension(file_name: str) -> str:
    """Strip a recognized model file extension, leaving dotted stems intact.

    ``os.path.splitext`` treats everything after the last dot as an extension,
    so applying it to an already extension-free name truncates dotted stems:
    ``lora-sd1.5-backlight_slider_v10`` becomes ``lora-sd1``. API filenames keep
    their extension and need one strip, while migration paths (``.civitai.info``)
    pass the local stem as-is, so only remove a suffix that is a known model
    extension and both inputs resolve to the same stem (issue #1112).
    """
    if not file_name:
        return file_name
    stem, extension = os.path.splitext(file_name)
    if extension.lower() in MODEL_FILE_EXTENSIONS:
        return stem
    return file_name


@dataclass
class BaseModelMetadata:
    """Base class for all model metadata structures"""

    file_name: str  # The filename without extension
    model_name: str  # The model's name defined by the creator
    file_path: str  # Full path to the model file
    size: int  # File size in bytes
    modified: float  # Timestamp when the model was added to the management system
    sha256: str  # SHA256 hash of the file
    base_model: str  # Base model type (SD1.5/SD2.1/SDXL/etc.)
    preview_url: str  # Preview image URL
    preview_nsfw_level: int = 0  # NSFW level of the preview image
    notes: str = ""  # Additional notes
    from_civitai: bool = True  # Whether from Civitai
    civitai: Dict[str, Any] = field(
        default_factory=dict
    )  # Civitai API data if available
    tags: List[str] = field(default_factory=list)  # Model tags
    modelDescription: str = ""  # Full model description
    civitai_deleted: bool = False  # Whether deleted from Civitai
    favorite: bool = False  # Whether the model is a favorite
    exclude: bool = False  # Whether to exclude this model from the cache
    db_checked: bool = False  # Whether checked in archive DB
    skip_metadata_refresh: bool = (
        False  # Whether to skip this model during bulk metadata refresh
    )
    metadata_source: Optional[str] = None  # Last provider that supplied metadata
    last_checked_at: float = 0  # Last checked timestamp
    hash_status: str = "completed"  # Hash calculation status: pending | calculating | completed | failed
    autov3: Optional[str] = None  # CivitAI AutoV3 hash (12-char lowercase hex); "" = checked but unavailable, None = not checked
    quantization: Optional[str] = None  # Detected quantization ("Q4_K_M"/"FP8"/"NVFP4"/...); "" = checked but unavailable, None = not checked
    quantization_source: Optional[str] = None  # Provenance of `quantization`: "content" / "civitai" / "manual"; None = legacy value, see infer_quantization_source
    _unknown_fields: Dict[str, Any] = field(
        default_factory=dict, repr=False, compare=False
    )  # Store unknown fields

    def __post_init__(self):
        # Initialize empty lists to avoid mutable default parameter issue
        if self.civitai is None:
            self.civitai = {}

        if self.tags is None:
            self.tags = []

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "BaseModelMetadata":
        """Create instance from dictionary"""
        data_copy = data.copy()

        # autov3 three-state semantics: an explicit key means the value is known.
        # JSON null in the sidecar ("checked but unavailable") is normalized to ""
        # in memory; an absent key stays None ("not checked yet"). autov3 is a known
        # field, so it flows through fields_to_use below and never leaks into
        # _unknown_fields. quantization follows the same contract.
        if "autov3" in data_copy:
            data_copy["autov3"] = data_copy["autov3"] or ""
        if "quantization" in data_copy:
            data_copy["quantization"] = data_copy["quantization"] or ""

        # Use cached fields if available, otherwise compute them
        if "_known_fields_cache" not in cls.__dict__:
            known_fields = set()
            for c in cls.mro():
                if hasattr(c, "__annotations__"):
                    known_fields.update(c.__annotations__.keys())
            cls._known_fields_cache = known_fields

        known_fields = cls._known_fields_cache

        # Extract fields that match our class attributes
        fields_to_use = {k: v for k, v in data_copy.items() if k in known_fields}

        # Store unknown fields separately
        unknown_fields = {
            k: v
            for k, v in data_copy.items()
            if k not in known_fields and not k.startswith("_")
        }

        # Create instance with known fields
        instance = cls(**fields_to_use)

        # Add unknown fields as a separate attribute
        instance._unknown_fields = unknown_fields

        return instance

    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary for JSON serialization"""
        result = asdict(self)

        # Remove private fields
        result = {k: v for k, v in result.items() if not k.startswith("_")}

        # Add back unknown fields if they exist
        if hasattr(self, "_unknown_fields"):
            result.update(self._unknown_fields)

        # autov3 three-state semantics: emit the key only when the value is known.
        # "" is serialized as JSON null ("checked but unavailable"); an absent key
        # means "not checked yet". Done after unknown fields so a stale unknown
        # copy can never override the typed field.
        if self.autov3 is not None:
            result["autov3"] = self.autov3 or None
        else:
            result.pop("autov3", None)

        # quantization uses the same three-state contract as autov3.
        if self.quantization is not None:
            result["quantization"] = self.quantization or None
        else:
            result.pop("quantization", None)

        # quantization_source is a plain optional tag (no three-state
        # contract): present only when known, absent otherwise.
        if self.quantization_source is not None:
            result["quantization_source"] = self.quantization_source
        else:
            result.pop("quantization_source", None)

        return result

    def update_civitai_info(self, civitai_data: Dict[str, Any]) -> None:
        """Update Civitai information.

        Civitai's AutoV3 is the authoritative hash for recipe matching, so
        whenever the version metadata reports an AutoV3 for the file whose
        SHA256 matches this model, it takes precedence over the locally
        extracted header hash.
        """
        self.civitai = civitai_data
        autov3 = autov3_from_civitai_files(civitai_data, self.sha256)
        if autov3:
            self.autov3 = autov3
        # CivitAI's fp flag is only a fallback: it may fill an unchecked or
        # checked-unavailable quantization, but never overrides a value
        # detected from the file content itself.
        if not self.quantization:
            quantization = quantization_from_civitai_files(civitai_data, self.sha256)
            if quantization:
                self.quantization = quantization
                self.quantization_source = QUANTIZATION_SOURCE_CIVITAI

    def update_file_info(self, file_path: str, update_timestamps: bool = False) -> None:
        """
        Update metadata with actual file information.

        Args:
            file_path: Path to the model file
            update_timestamps: If True, update size and modified from filesystem.
                              If False (default), only update file_path and file_name.
                              Set to True only when file has been moved/relocated.
        """
        if os.path.exists(file_path):
            if update_timestamps:
                # Only update size and modified when file has been relocated
                self.size = os.path.getsize(file_path)
                self.modified = os.path.getmtime(file_path)
            # Always update paths when this method is called
            self.file_path = file_path.replace(os.sep, "/")
            self.file_name = os.path.splitext(os.path.basename(file_path))[0]

    @staticmethod
    def generate_unique_filename(
        target_dir: str, base_name: str, extension: str, hash_provider: Optional[Callable[[], str]] = None
    ) -> str:
        """Generate a unique filename to avoid conflicts

        Args:
            target_dir: Target directory path
            base_name: Base filename without extension
            extension: File extension including the dot
            hash_provider: A callable that returns the SHA256 hash when needed

        Returns:
            str: Unique filename that doesn't conflict with existing files
        """
        original_filename = f"{base_name}{extension}"
        target_path = os.path.join(target_dir, original_filename)

        # If no conflict, return original filename
        if not os.path.exists(target_path):
            return original_filename

        # Only compute hash when needed
        if hash_provider:
            sha256_hash = hash_provider()
        else:
            sha256_hash = "0000"

        # Generate short hash (first 4 characters of SHA256)
        short_hash = sha256_hash[:4] if sha256_hash else "0000"

        # Try with short hash suffix
        unique_filename = f"{base_name}-{short_hash}{extension}"
        unique_path = os.path.join(target_dir, unique_filename)

        # If still conflicts, add incremental number
        counter = 1
        while os.path.exists(unique_path):
            unique_filename = f"{base_name}-{short_hash}-{counter}{extension}"
            unique_path = os.path.join(target_dir, unique_filename)
            counter += 1

        return unique_filename


@dataclass
class LoraMetadata(BaseModelMetadata):
    """Represents the metadata structure for a Lora model"""

    usage_tips: str = "{}"  # Usage tips for the model, json string

    @classmethod
    def from_civitai_info(
        cls, version_info: Dict[str, Any], file_info: Dict[str, Any], save_path: str
    ) -> "LoraMetadata":
        """Create LoraMetadata instance from Civitai version info"""
        file_name = file_info.get("name", "")
        base_name = strip_model_extension(file_name)
        base_model = determine_base_model(version_info.get("baseModel", ""))

        # Extract tags and description if available
        tags = []
        description = ""
        model_data = version_info.get("model") or {}
        if "tags" in model_data:
            tags = model_data["tags"]
        if "description" in model_data:
            description = model_data["description"]

        sha256_value = (file_info.get("hashes") or {}).get("SHA256", "").lower()

        return cls(
            file_name=base_name,
            model_name=model_data.get("name", base_name),
            file_path=save_path.replace(os.sep, "/"),
            size=file_info.get("sizeKB", 0) * 1024,
            modified=datetime.now().timestamp(),
            sha256=sha256_value,
            base_model=base_model,
            preview_url="",  # Will be updated after preview download
            preview_nsfw_level=0,  # Will be updated after preview download
            from_civitai=True,
            civitai=version_info,
            tags=tags,
            modelDescription=description,
            # Direct read: the downloaded file IS file_info, no SHA256 matching.
            autov3=normalize_autov3((file_info.get("hashes") or {}).get("AutoV3")),
        )


@dataclass
class CheckpointMetadata(BaseModelMetadata):
    """Represents the metadata structure for a Checkpoint model"""

    sub_type: str = "checkpoint"  # Model sub-type (checkpoint, diffusion_model, etc.)
    sampling_presets: Dict[str, Any] = field(default_factory=dict)

    @classmethod
    def from_civitai_info(
        cls, version_info: Dict[str, Any], file_info: Dict[str, Any], save_path: str
    ) -> "CheckpointMetadata":
        """Create CheckpointMetadata instance from Civitai version info"""
        file_name = file_info.get("name", "")
        base_name = strip_model_extension(file_name)
        base_model = determine_base_model(version_info.get("baseModel", ""))
        sha256_value = (file_info.get("hashes") or {}).get("SHA256", "").lower()
        sub_type = version_info.get("type", "checkpoint")

        # Extract tags and description if available
        tags = []
        description = ""
        model_data = version_info.get("model") or {}
        if "tags" in model_data:
            tags = model_data["tags"]
        if "description" in model_data:
            description = model_data["description"]

        return cls(
            file_name=base_name,
            model_name=model_data.get("name", base_name),
            file_path=save_path.replace(os.sep, "/"),
            size=file_info.get("sizeKB", 0) * 1024,
            modified=datetime.now().timestamp(),
            sha256=sha256_value,
            base_model=base_model,
            preview_url="",  # Will be updated after preview download
            preview_nsfw_level=0,
            from_civitai=True,
            civitai=version_info,
            sub_type=sub_type,
            tags=tags,
            modelDescription=description,
            # Direct read: the downloaded file IS file_info, no SHA256 matching.
            autov3=normalize_autov3((file_info.get("hashes") or {}).get("AutoV3")),
        )


@dataclass
class OtherModelMetadata(BaseModelMetadata):
    """Represents the metadata structure for an "other" model (VAE, upscaler,
    text encoder, CLIP vision, ControlNet, ...).

    The sub_type is location-derived: the OtherScanner sets it from the
    folder_paths category whose root contains the file. The dataclass default
    is only a placeholder.
    """

    sub_type: str = "vae"  # Placeholder; overridden by the scanner hooks

    @classmethod
    def from_civitai_info(
        cls, version_info: Dict[str, Any], file_info: Dict[str, Any], save_path: str
    ) -> "OtherModelMetadata":
        """Create OtherModelMetadata instance from Civitai version info"""
        file_name = file_info.get("name", "")
        base_name = strip_model_extension(file_name)
        base_model = determine_base_model(version_info.get("baseModel", ""))
        sha256_value = (file_info.get("hashes") or {}).get("SHA256", "").lower()
        # Map the CivitAI model type onto our sub_types; unknown types keep the
        # placeholder until the scanner re-derives sub_type from the location.
        # The type lives at version["model"]["type"], not version["type"].
        civitai_type = str((version_info.get("model") or {}).get("type", "") or "").lower()
        sub_type = CIVITAI_TYPE_TO_OTHER_SUB_TYPE.get(civitai_type, "vae")

        # Extract tags and description if available
        tags = []
        description = ""
        model_data = version_info.get("model") or {}
        if "tags" in model_data:
            tags = model_data["tags"]
        if "description" in model_data:
            description = model_data["description"]

        return cls(
            file_name=base_name,
            model_name=model_data.get("name", base_name),
            file_path=save_path.replace(os.sep, "/"),
            size=file_info.get("sizeKB", 0) * 1024,
            modified=datetime.now().timestamp(),
            sha256=sha256_value,
            base_model=base_model,
            preview_url="",  # Will be updated after preview download
            preview_nsfw_level=0,
            from_civitai=True,
            civitai=version_info,
            sub_type=sub_type,
            tags=tags,
            modelDescription=description,
            # Direct read: the downloaded file IS file_info, no SHA256 matching.
            autov3=normalize_autov3((file_info.get("hashes") or {}).get("AutoV3")),
        )


@dataclass
class EmbeddingMetadata(BaseModelMetadata):
    """Represents the metadata structure for an Embedding model"""

    sub_type: str = "embedding"

    @classmethod
    def from_civitai_info(
        cls, version_info: Dict[str, Any], file_info: Dict[str, Any], save_path: str
    ) -> "EmbeddingMetadata":
        """Create EmbeddingMetadata instance from Civitai version info"""
        file_name = file_info.get("name", "")
        base_name = strip_model_extension(file_name)
        base_model = determine_base_model(version_info.get("baseModel", ""))
        sha256_value = (file_info.get("hashes") or {}).get("SHA256", "").lower()
        sub_type = version_info.get("type", "embedding")

        # Extract tags and description if available
        tags = []
        description = ""
        model_data = version_info.get("model") or {}
        if "tags" in model_data:
            tags = model_data["tags"]
        if "description" in model_data:
            description = model_data["description"]

        return cls(
            file_name=base_name,
            model_name=model_data.get("name", base_name),
            file_path=save_path.replace(os.sep, "/"),
            size=file_info.get("sizeKB", 0) * 1024,
            modified=datetime.now().timestamp(),
            sha256=sha256_value,
            base_model=base_model,
            preview_url="",  # Will be updated after preview download
            preview_nsfw_level=0,
            from_civitai=True,
            civitai=version_info,
            sub_type=sub_type,
            tags=tags,
            modelDescription=description,
            # Direct read: the downloaded file IS file_info, no SHA256 matching.
            autov3=normalize_autov3((file_info.get("hashes") or {}).get("AutoV3")),
        )


@dataclass
class WorkflowMetadata(BaseModelMetadata):
    """Represents the metadata structure for a ComfyUI workflow resource.

    Workflows are JSON graph documents (CivitAI model type ``Workflows`` /
    retired ``ComfyWorkflows``), managed like any other model: dedicated roots,
    sidecar metadata, previews, and version tracking. The workflow-specific
    fields are populated by ``py.utils.workflow_analysis`` during scanning.
    """

    sub_type: str = "workflow"
    workflow_format: str = ""  # "ui" | "api"; empty until analyzed
    node_count: int = 0
    node_classes: List[str] = field(default_factory=list)
    model_refs: List[str] = field(default_factory=list)
    civitai_refs: List[str] = field(default_factory=list)
    # Model names attributed to known checkpoint/diffusion loader nodes;
    # the input for local base model resolution.
    primary_model_refs: List[str] = field(default_factory=list)

    @classmethod
    def from_civitai_info(
        cls, version_info: Dict[str, Any], file_info: Dict[str, Any], save_path: str
    ) -> "WorkflowMetadata":
        """Create WorkflowMetadata instance from Civitai version info"""
        file_name = file_info.get("name", "")
        # Workflow artifacts are .json/.zip/.png/... — none of them weight
        # extensions — so strip one real extension instead of consulting the
        # weight-extension allowlist.
        base_name = os.path.splitext(file_name)[0]
        base_model = determine_base_model(version_info.get("baseModel", ""))
        sha256_value = (file_info.get("hashes") or {}).get("SHA256", "").lower()

        tags = []
        description = ""
        model_data = version_info.get("model") or {}
        if "tags" in model_data:
            tags = model_data["tags"]
        if "description" in model_data:
            description = model_data["description"]

        return cls(
            file_name=base_name,
            model_name=model_data.get("name", base_name),
            file_path=save_path.replace(os.sep, "/"),
            size=file_info.get("sizeKB", 0) * 1024,
            modified=datetime.now().timestamp(),
            sha256=sha256_value,
            base_model=base_model,
            preview_url="",  # Will be updated after preview download
            preview_nsfw_level=0,
            from_civitai=True,
            civitai=version_info,
            tags=tags,
            modelDescription=description,
        )


@dataclass
class WildcardMetadata(BaseModelMetadata):
    """A Civitai Wildcards artifact with a parsed wildcard-key index."""

    sub_type: str = "wildcard"
    wildcard_format: str = ""
    files: List[str] = field(default_factory=list)
    entries: List[Dict[str, Any]] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    unsupported_files: List[str] = field(default_factory=list)
    entry_count: int = 0
    value_count: int = 0

    @classmethod
    def from_civitai_info(
        cls, version_info: Dict[str, Any], file_info: Dict[str, Any], save_path: str
    ) -> "WildcardMetadata":
        file_name = file_info.get("name", "")
        base_name = os.path.splitext(file_name)[0]
        model_data = version_info.get("model") or {}
        return cls(
            file_name=base_name,
            model_name=model_data.get("name", base_name),
            file_path=save_path.replace(os.sep, "/"),
            size=file_info.get("sizeKB", 0) * 1024,
            modified=datetime.now().timestamp(),
            sha256=(file_info.get("hashes") or {}).get("SHA256", "").lower(),
            base_model=determine_base_model(version_info.get("baseModel", "")),
            preview_url="",
            preview_nsfw_level=0,
            from_civitai=True,
            civitai=version_info,
            tags=model_data.get("tags") or [],
            modelDescription=model_data.get("description") or "",
            wildcard_format=os.path.splitext(file_name)[1].lower().lstrip("."),
        )
