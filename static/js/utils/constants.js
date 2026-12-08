export const BASE_MODELS = {
    // Stable Diffusion 1.x models
    SD_1_4: "SD 1.4",
    SD_1_5: "SD 1.5",
    SD_1_5_LCM: "SD 1.5 LCM",
    SD_1_5_HYPER: "SD 1.5 Hyper",
    
    // Stable Diffusion 2.x models
    SD_2_0: "SD 2.0",
    SD_2_1: "SD 2.1",
    
    // Stable Diffusion 3.x models
    SD_3: "SD 3",
    SD_3_5: "SD 3.5",
    SD_3_5_MEDIUM: "SD 3.5 Medium",
    SD_3_5_LARGE: "SD 3.5 Large",
    SD_3_5_LARGE_TURBO: "SD 3.5 Large Turbo",
    
    // SDXL models
    SDXL: "SDXL 1.0",
    SDXL_LIGHTNING: "SDXL Lightning",
    SDXL_HYPER: "SDXL Hyper",

    // Other models
    FLUX_1_D: "Flux.1 D",
    FLUX_1_S: "Flux.1 S",
    FLUX_1_KREA: "Flux.1 Krea",
    FLUX_1_KONTEXT: "Flux.1 Kontext",
    FLUX_2_D: "Flux.2 D",
    FLUX_2_KLEIN_9B: "Flux.2 Klein 9B",
    FLUX_2_KLEIN_9B_BASE: "Flux.2 Klein 9B-base",
    FLUX_2_KLEIN_4B: "Flux.2 Klein 4B",
    FLUX_2_KLEIN_4B_BASE: "Flux.2 Klein 4B-base",
    AURAFLOW: "AuraFlow",
    CHROMA: "Chroma",
    PIXART_A: "PixArt a",
    PIXART_E: "PixArt E",
    HUNYUAN_1: "Hunyuan 1",
    LUMINA: "Lumina",
    KOLORS: "Kolors",
    NOOBAI: "NoobAI",
    ILLUSTRIOUS: "Illustrious",
    PONY: "Pony",
    HIDREAM: "HiDream",
    QWEN: "Qwen",
    ZIMAGE_TURBO: "ZImageTurbo",
    ZIMAGE_BASE: "ZImageBase",

    // Video models
    SVD: "SVD",
    LTXV: "LTXV",
    LTXV2: "LTXV2",
    LTXV_2_3: "LTXV 2.3",
    COGVIDE_X: "CogVideoX",
    MOCHI: "Mochi",
    WAN_VIDEO: "Wan Video",
    WAN_VIDEO_1_3B_T2V: "Wan Video 1.3B t2v",
    WAN_VIDEO_14B_T2V: "Wan Video 14B t2v",
    WAN_VIDEO_14B_I2V_480P: "Wan Video 14B i2v 480p",
    WAN_VIDEO_14B_I2V_720P: "Wan Video 14B i2v 720p",
    WAN_VIDEO_2_2_TI2V_5B: "Wan Video 2.2 TI2V-5B",
    WAN_VIDEO_2_2_T2V_A14B: "Wan Video 2.2 T2V-A14B",
    WAN_VIDEO_2_2_I2V_A14B: "Wan Video 2.2 I2V-A14B",
    WAN_VIDEO_2_5_T2V: "Wan Video 2.5 T2V",
    WAN_VIDEO_2_5_I2V: "Wan Video 2.5 I2V",
    HUNYUAN_VIDEO: "Hunyuan Video",
    // Other models
    ANIMA: "Anima",
    ACE_AUDIO: "ACE Audio",
    BOOGU: "Boogu",
    ERNIE: "Ernie",
    ERNIE_TURBO: "Ernie Turbo",
    GROK: "Grok",
    HAPPY_HORSE: "HappyHorse",
    HIDREAM_O1: "HiDream-O1",
    IDEOGRAM_4_0: "Ideogram 4.0",
    KREA_2: "Krea 2",
    LENS: "Lens",
    PONY_V7: "Pony V7",
    MAI: "MAI",
    NUCLEUS: "Nucleus",
    QWEN_2: "Qwen 2",
    UPSCALER: "Upscaler",
    WAN_IMAGE_2_7: "Wan Image 2.7",
    WAN_VIDEO_2_7: "Wan Video 2.7",
    // Default
    UNKNOWN: "Other"
};

// Window event dispatched after dynamic base models are (re)loaded from the API.
// Pickers listen for it to refresh their option lists when data arrives late.
export const BASE_MODELS_UPDATED_EVENT = 'lora-manager:base-models-updated';

// Custom dataTransfer MIME type tagging internal model-card drags (move-to-folder).
// Preview-drop handlers use it to ignore drags that did not come from the OS file system.
export const MODEL_CARD_DRAG_MIME_TYPE = 'application/x-lora-manager-model-card';

// Fine-grained CivitAI permissions shown in the collapsible "More permissions"
// filter group. Keys match the filter tags' `data-license` values and the
// backend's LICENSE_PERMISSION_BITS vocabulary.
export const ADVANCED_LICENSE_FILTER_KEYS = ['sellModel', 'genServices', 'merges', 'mergeRelicense'];

// Model sub-type display names (new canonical field: sub_type)
export const MODEL_SUBTYPE_DISPLAY_NAMES = {
    // LoRA sub-types
    lora: "LoRA",
    locon: "LyCORIS",
    dora: "DoRA",
    // Checkpoint sub-types
    checkpoint: "Checkpoint",
    diffusion_model: "Diffusion Model",
    // Embedding sub-types
    embedding: "Embedding",
    // Other model sub-types
    vae: "VAE",
    upscaler: "Upscaler",
    text_encoder: "Text Encoder",
    clip_vision: "CLIP Vision",
    controlnet: "ControlNet",
    // Workflow sub-types
    workflow: "Workflow",
    wildcard: "Wildcards",
};

// Backward compatibility alias
export const MODEL_TYPE_DISPLAY_NAMES = MODEL_SUBTYPE_DISPLAY_NAMES;

// Abbreviated sub-type names for compact display (e.g., in model card labels)
export const MODEL_SUBTYPE_ABBREVIATIONS = {
    lora: "LoRA",
    locon: "LyCO",
    dora: "DoRA",
    checkpoint: "CKPT",
    diffusion_model: "DM",
    embedding: "EMB",
    vae: "VAE",
    upscaler: "UPS",
    text_encoder: "TE",
    clip_vision: "CV",
    controlnet: "CN",
    workflow: "WF",
    // "WC" is widely read as "water closet" (and as a profanity shorthand in
    // Chinese), so use an unambiguous shortening instead.
    wildcard: "WLD",
};

export function getSubTypeAbbreviation(subType) {
    if (!subType || typeof subType !== 'string') {
        return '';
    }
    const normalized = subType.toLowerCase();
    return MODEL_SUBTYPE_ABBREVIATIONS[normalized] || subType.toUpperCase().slice(0, 4);
}

export const BASE_MODEL_ABBREVIATIONS = {
    // Stable Diffusion 1.x models
    [BASE_MODELS.SD_1_4]: 'SD1',
    [BASE_MODELS.SD_1_5]: 'SD1',
    [BASE_MODELS.SD_1_5_LCM]: 'SD1',
    [BASE_MODELS.SD_1_5_HYPER]: 'SD1',

    // Stable Diffusion 2.x models
    [BASE_MODELS.SD_2_0]: 'SD2',
    [BASE_MODELS.SD_2_1]: 'SD2',

    // Stable Diffusion 3.x models
    [BASE_MODELS.SD_3]: 'SD3',
    [BASE_MODELS.SD_3_5]: 'SD3',
    [BASE_MODELS.SD_3_5_MEDIUM]: 'SD3',
    [BASE_MODELS.SD_3_5_LARGE]: 'SD3',
    [BASE_MODELS.SD_3_5_LARGE_TURBO]: 'SD3',

    // SDXL models
    [BASE_MODELS.SDXL]: 'XL',
    [BASE_MODELS.SDXL_LIGHTNING]: 'XL',
    [BASE_MODELS.SDXL_HYPER]: 'XL',

    // Flux models
    [BASE_MODELS.FLUX_1_D]: 'F1D',
    [BASE_MODELS.FLUX_1_S]: 'F1S',
    [BASE_MODELS.FLUX_1_KREA]: 'F1KR',
    [BASE_MODELS.FLUX_1_KONTEXT]: 'F1KX',
    [BASE_MODELS.FLUX_2_D]: 'F2D',
    [BASE_MODELS.FLUX_2_KLEIN_9B]: 'FK9',
    [BASE_MODELS.FLUX_2_KLEIN_9B_BASE]: 'FK9B',
    [BASE_MODELS.FLUX_2_KLEIN_4B]: 'FK4',
    [BASE_MODELS.FLUX_2_KLEIN_4B_BASE]: 'FK4B',

    // Video models
    [BASE_MODELS.SVD]: 'SVD',
    [BASE_MODELS.LTXV]: 'LTXV',
    [BASE_MODELS.LTXV2]: 'LTV2',
    [BASE_MODELS.LTXV_2_3]: 'LTX',
    [BASE_MODELS.COGVIDE_X]: 'CVX',
    [BASE_MODELS.MOCHI]: 'MCHI',
    [BASE_MODELS.WAN_VIDEO]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_1_3B_T2V]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_14B_T2V]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_14B_I2V_480P]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_14B_I2V_720P]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_2_2_TI2V_5B]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_2_2_T2V_A14B]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_2_2_I2V_A14B]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_2_5_T2V]: 'WAN',
    [BASE_MODELS.WAN_VIDEO_2_5_I2V]: 'WAN',
    [BASE_MODELS.HUNYUAN_VIDEO]: 'HYV',

    // Other diffusion models
    [BASE_MODELS.AURAFLOW]: 'AF',
    [BASE_MODELS.CHROMA]: 'CHR',
    [BASE_MODELS.PIXART_A]: 'PXA',
    [BASE_MODELS.PIXART_E]: 'PXE',
    [BASE_MODELS.HUNYUAN_1]: 'HY',
    [BASE_MODELS.LUMINA]: 'L',
    [BASE_MODELS.KOLORS]: 'KLR',
    [BASE_MODELS.NOOBAI]: 'NAI',
    [BASE_MODELS.ILLUSTRIOUS]: 'IL',
    [BASE_MODELS.PONY]: 'PONY',
    [BASE_MODELS.PONY_V7]: 'PNY7',
    [BASE_MODELS.HIDREAM]: 'HID',
    [BASE_MODELS.QWEN]: 'QWEN',
    [BASE_MODELS.ZIMAGE_TURBO]: 'ZIT',
    [BASE_MODELS.ZIMAGE_BASE]: 'ZIB',
    [BASE_MODELS.ANIMA]: 'ANI',
    [BASE_MODELS.ACE_AUDIO]: 'ACE',
    [BASE_MODELS.BOOGU]: 'BOOG',
    [BASE_MODELS.ERNIE]: 'ERNI',
    [BASE_MODELS.ERNIE_TURBO]: 'ETRB',
    [BASE_MODELS.GROK]: 'GROK',
    [BASE_MODELS.HAPPY_HORSE]: 'HAPP',
    [BASE_MODELS.HIDREAM_O1]: 'HIO1',
    [BASE_MODELS.IDEOGRAM_4_0]: 'ID40',
    [BASE_MODELS.KREA_2]: 'KR2',
    [BASE_MODELS.LENS]: 'LENS',
    [BASE_MODELS.MAI]: 'MAI',
    [BASE_MODELS.NUCLEUS]: 'NUCL',
    [BASE_MODELS.QWEN_2]: 'QWN2',
    [BASE_MODELS.UPSCALER]: 'UPSC',
    [BASE_MODELS.WAN_IMAGE_2_7]: 'WI27',
    [BASE_MODELS.WAN_VIDEO_2_7]: 'WAN',

    // Default
    [BASE_MODELS.UNKNOWN]: 'OTH'
};

const ABBREVIATION_MAX_LENGTH = 4;

const NORMALIZED_BASE_MODEL_ABBREVIATIONS = Object.entries(BASE_MODEL_ABBREVIATIONS).reduce((accumulator, [name, abbreviation]) => {
    if (typeof name === 'string') {
        accumulator[name.toLowerCase()] = abbreviation;
    }
    return accumulator;
}, {});

function buildFallbackAbbreviation(baseModel) {
    if (!baseModel || typeof baseModel !== 'string') {
        return BASE_MODEL_ABBREVIATIONS[BASE_MODELS.UNKNOWN];
    }

    const tokens = baseModel.split(/[\s_-]+/).filter(Boolean);
    const initialism = tokens.map((token) => token[0]).join('').slice(0, ABBREVIATION_MAX_LENGTH);
    if (initialism.length >= 2) {
        return initialism.toUpperCase();
    }

    const alphanumeric = baseModel.replace(/[^A-Za-z0-9]/g, '');
    if (!alphanumeric) {
        return BASE_MODEL_ABBREVIATIONS[BASE_MODELS.UNKNOWN];
    }

    return alphanumeric.slice(0, ABBREVIATION_MAX_LENGTH).toUpperCase();
}

export function getBaseModelAbbreviation(baseModel) {
    if (!baseModel || typeof baseModel !== 'string') {
        return BASE_MODEL_ABBREVIATIONS[BASE_MODELS.UNKNOWN];
    }

    const normalizedName = baseModel.trim().toLowerCase();
    if (!normalizedName) {
        return BASE_MODEL_ABBREVIATIONS[BASE_MODELS.UNKNOWN];
    }

    if (normalizedName.includes('wan video')) {
        return 'WAN';
    }

    const directMatch = NORMALIZED_BASE_MODEL_ABBREVIATIONS[normalizedName];
    if (directMatch) {
        return directMatch;
    }

    return buildFallbackAbbreviation(baseModel);
}

// Path template constants for download organization
export const DOWNLOAD_PATH_TEMPLATES = {
    FLAT: {
        value: '',
        label: 'Flat Structure',
        description: 'Download directly to root folder',
        example: 'model-name.safetensors'
    },
    BASE_MODEL: {
        value: '{base_model}',
        label: 'By Base Model',
        description: 'Organize by base model type',
        example: 'Flux.1 D/model-name.safetensors'
    },
    AUTHOR: {
        value: '{author}',
        label: 'By Author',
        description: 'Organize by model author',
        example: 'authorname/model-name.safetensors'
    },
    FIRST_TAG: {
        value: '{first_tag}',
        label: 'By First Tag',
        description: 'Organize by primary tag/category',
        example: 'style/model-name.safetensors'
    },
    BASE_MODEL_TAG: {
        value: '{base_model}/{first_tag}',
        label: 'Base Model + First Tag',
        description: 'Organize by base model and primary tag',
        example: 'Flux.1 D/style/model-name.safetensors'
    },
    BASE_MODEL_AUTHOR: {
        value: '{base_model}/{author}',
        label: 'Base Model + Author',
        description: 'Organize by base model and author',
        example: 'Flux.1 D/authorname/model-name.safetensors'
    },
    BASE_MODEL_AUTHOR_TAG: {
        value: '{base_model}/{author}/{first_tag}',
        label: 'Base Model + Author + First Tag',
        description: 'Organize by base model, author, and primary tag',
        example: 'Flux.1 D/authorname/style/model-name.safetensors'
    },
    AUTHOR_TAG: {
        value: '{author}/{first_tag}',
        label: 'Author + First Tag',
        description: 'Organize by author and primary tag',
        example: 'authorname/style/model-name.safetensors'
    },
    CUSTOM: {
        value: 'custom',
        label: 'Custom Template',
        description: 'Create your own path structure',
        example: 'Enter custom template...'
    }
};

// Valid placeholders for path templates
export const PATH_TEMPLATE_PLACEHOLDERS = [
    '{base_model}',
    '{author}',
    '{first_tag}',
    '{model_name}',
    '{version_name}'
];

// Default templates for each model type
export const DEFAULT_PATH_TEMPLATES = {
    lora: '{base_model}/{first_tag}',
    checkpoint: '{base_model}',
    unet: '{base_model}',
    embedding: '{first_tag}',
    // Workflows group by the base model resolved from their referenced
    // models. Local workflows rarely carry CivitAI tags, so {first_tag}
    // would mostly resolve to the "no tags" fallback folder.
    workflow: '{base_model}',
    wildcard: '',
    // Other models (VAE/upscaler/...) default to a flat layout: their root is
    // already split per sub_type, and priority_tags has no "other" entry, so
    // {first_tag} would resolve to an arbitrary CivitAI tag.
    other: ''
};

// Valid placeholders for download filename templates (opt-in rename of
// downloaded safetensors; the result is a filename stem, no path separators)
export const FILENAME_TEMPLATE_PLACEHOLDERS = [
    '{model_name}',
    '{version_name}',
    '{base_model}',
    '{author}',
    '{first_tag}',
    '{hash_short}',
    '{original_name}'
];

// Default filename templates per model type; empty string keeps the original filename
export const DEFAULT_FILENAME_TEMPLATES = {
    lora: '',
    checkpoint: '',
    embedding: ''
};

// Model type labels for UI
export const MODEL_TYPE_LABELS = {
    lora: 'LoRA Models',
    checkpoint: 'Checkpoint Models',
    embedding: 'Embedding Models'
};

// Base models available for path mapping (for UI selection)
export const MAPPABLE_BASE_MODELS = Object.values(BASE_MODELS).sort();

export const NSFW_LEVELS = {
    UNKNOWN: 0,
    PG: 1,
    PG13: 2,
    R: 4,
    X: 8,
    XXX: 16,
    BLOCKED: 32
};

export const VALID_MATURE_BLUR_LEVELS = ['PG13', 'R', 'X', 'XXX'];

export function getMatureBlurThreshold(settings = {}) {
    const rawValue = settings?.mature_blur_level;
    const normalizedValue = typeof rawValue === 'string' ? rawValue.trim().toUpperCase() : '';
    const levelName = VALID_MATURE_BLUR_LEVELS.includes(normalizedValue) ? normalizedValue : 'R';
    return NSFW_LEVELS[levelName] ?? NSFW_LEVELS.R;
}

// Node type constants
export const NODE_TYPES = {
    LORA_LOADER: 1,
    LORA_STACKER: 2,
    WAN_VIDEO_LORA_SELECT: 3,
    HOOK_LORA: 4
};

// Node type names to IDs mapping
export const NODE_TYPE_NAMES = {
    "Lora Loader (LoraManager)": NODE_TYPES.LORA_LOADER,
    "Lora Stacker (LoraManager)": NODE_TYPES.LORA_STACKER,
    "WanVideo Lora Select (LoraManager)": NODE_TYPES.WAN_VIDEO_LORA_SELECT,
    "Create Hook LoRA (LoraManager)": NODE_TYPES.HOOK_LORA
};

// Node type icons
export const NODE_TYPE_ICONS = {
    [NODE_TYPES.LORA_LOADER]: "fas fa-l",
    [NODE_TYPES.LORA_STACKER]: "fas fa-s",
    [NODE_TYPES.WAN_VIDEO_LORA_SELECT]: "fas fa-w",
    [NODE_TYPES.HOOK_LORA]: "fas fa-h"
};

// Default ComfyUI node color when bgcolor is null
export const DEFAULT_NODE_COLOR = "#353535";

// Base model categories for organized selection
export const BASE_MODEL_CATEGORIES = {
    'Stable Diffusion 1.x': [BASE_MODELS.SD_1_4, BASE_MODELS.SD_1_5, BASE_MODELS.SD_1_5_LCM, BASE_MODELS.SD_1_5_HYPER],
    'Stable Diffusion 2.x': [BASE_MODELS.SD_2_0, BASE_MODELS.SD_2_1],
    'Stable Diffusion 3.x': [BASE_MODELS.SD_3, BASE_MODELS.SD_3_5, BASE_MODELS.SD_3_5_MEDIUM, BASE_MODELS.SD_3_5_LARGE, BASE_MODELS.SD_3_5_LARGE_TURBO],
    'SDXL': [BASE_MODELS.SDXL, BASE_MODELS.SDXL_LIGHTNING, BASE_MODELS.SDXL_HYPER],
    'Video Models': [
        BASE_MODELS.SVD, BASE_MODELS.LTXV, BASE_MODELS.LTXV2, BASE_MODELS.LTXV_2_3, 
        BASE_MODELS.COGVIDE_X, BASE_MODELS.MOCHI, BASE_MODELS.HUNYUAN_VIDEO,
        BASE_MODELS.WAN_VIDEO, BASE_MODELS.WAN_VIDEO_1_3B_T2V, BASE_MODELS.WAN_VIDEO_14B_T2V,
        BASE_MODELS.WAN_VIDEO_14B_I2V_480P, BASE_MODELS.WAN_VIDEO_14B_I2V_720P,
        BASE_MODELS.WAN_VIDEO_2_2_TI2V_5B, BASE_MODELS.WAN_VIDEO_2_2_T2V_A14B,
        BASE_MODELS.WAN_VIDEO_2_2_I2V_A14B, BASE_MODELS.WAN_VIDEO_2_5_T2V,
        BASE_MODELS.WAN_VIDEO_2_5_I2V,
        BASE_MODELS.HAPPY_HORSE,
        BASE_MODELS.WAN_IMAGE_2_7, BASE_MODELS.WAN_VIDEO_2_7
    ],
    'Flux Models': [BASE_MODELS.FLUX_1_D, BASE_MODELS.FLUX_1_S, BASE_MODELS.FLUX_1_KONTEXT, BASE_MODELS.FLUX_1_KREA, BASE_MODELS.FLUX_2_D, BASE_MODELS.FLUX_2_KLEIN_9B, BASE_MODELS.FLUX_2_KLEIN_9B_BASE, BASE_MODELS.FLUX_2_KLEIN_4B, BASE_MODELS.FLUX_2_KLEIN_4B_BASE],
    'Other Models': [
        BASE_MODELS.ILLUSTRIOUS, BASE_MODELS.PONY, BASE_MODELS.PONY_V7, BASE_MODELS.HIDREAM,
        BASE_MODELS.QWEN, BASE_MODELS.AURAFLOW, BASE_MODELS.CHROMA, BASE_MODELS.ZIMAGE_TURBO, BASE_MODELS.ZIMAGE_BASE,
        BASE_MODELS.PIXART_A, BASE_MODELS.PIXART_E, BASE_MODELS.HUNYUAN_1,
        BASE_MODELS.LUMINA, BASE_MODELS.KOLORS, BASE_MODELS.NOOBAI, BASE_MODELS.ANIMA,
        BASE_MODELS.ACE_AUDIO, BASE_MODELS.BOOGU, BASE_MODELS.ERNIE, BASE_MODELS.ERNIE_TURBO,
        BASE_MODELS.GROK, BASE_MODELS.HIDREAM_O1, BASE_MODELS.IDEOGRAM_4_0,
        BASE_MODELS.LENS, BASE_MODELS.MAI, BASE_MODELS.NUCLEUS,
        BASE_MODELS.QWEN_2, BASE_MODELS.KREA_2, BASE_MODELS.UPSCALER,
        BASE_MODELS.UNKNOWN
    ]
};

// Default priority tag entries for fallback suggestions and initial settings
export const DEFAULT_PRIORITY_TAG_ENTRIES = [
    'character', 'concept', 'clothing',
    'realistic', 'anime', 'toon', 'furry', 'style',
    'poses', 'background', 'tool', 'vehicle', 'buildings',
    'objects', 'assets', 'animal', 'action'
];

export const DEFAULT_PRIORITY_TAG_CONFIG = {
    lora: DEFAULT_PRIORITY_TAG_ENTRIES.join(', '),
    checkpoint: DEFAULT_PRIORITY_TAG_ENTRIES.join(', '),
    embedding: DEFAULT_PRIORITY_TAG_ENTRIES.join(', ')
};

// ============================================================================
// Dynamic Base Model Support
// ============================================================================

/**
 * Dynamic base model cache
 * Stores models fetched from Civitai API
 */
let dynamicBaseModels = null;
let dynamicBaseModelsTimestamp = null;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Set dynamic base models (called after fetching from API)
 * @param {Array} models - Array of base model names
 * @param {string} timestamp - ISO timestamp of fetch
 */
export function setDynamicBaseModels(models, timestamp) {
    dynamicBaseModels = models;
    dynamicBaseModelsTimestamp = timestamp;
}

/**
 * Get dynamic base models
 * @returns {Object|null} { models, timestamp } or null if not set
 */
export function getDynamicBaseModels() {
    if (!dynamicBaseModels) return null;
    
    // Check if cache is expired
    if (dynamicBaseModelsTimestamp) {
        const age = Date.now() - new Date(dynamicBaseModelsTimestamp).getTime();
        if (age > CACHE_TTL_MS) {
            dynamicBaseModels = null;
            dynamicBaseModelsTimestamp = null;
            return null;
        }
    }
    
    return {
        models: dynamicBaseModels,
        timestamp: dynamicBaseModelsTimestamp
    };
}

/**
 * Get merged base models (hardcoded + dynamic)
 * Returns unique sorted list of all available base models
 * @returns {Array} Sorted array of base model names
 */
export function getMergedBaseModels() {
    const hardcoded = Object.values(BASE_MODELS);
    const dynamic = getDynamicBaseModels();
    
    if (!dynamic || !dynamic.models) {
        return hardcoded.sort();
    }
    
    // Merge and deduplicate
    const merged = new Set([...hardcoded, ...dynamic.models]);
    return Array.from(merged).sort();
}

/**
 * Get mappable base models (for UI selection)
 * Excludes 'Other' value
 * @returns {Array} Sorted array of base model names (excluding 'Other')
 */
export function getMappableBaseModelsDynamic() {
    const merged = getMergedBaseModels();
    return merged.filter(model => model !== 'Other');
}

/**
 * Clear dynamic base models cache
 */
export function clearDynamicBaseModels() {
    dynamicBaseModels = null;
    dynamicBaseModelsTimestamp = null;
}

export const AUTO_TAG_GROUPS = {
    mode: new Set(['HIGH', 'LOW']),
    video: new Set(['I2V', 'T2V', 'TI2V']),
    speed: new Set(['Lightning', 'Turbo']),
};

export const AUTO_TAG_GROUP_LABELS = {
    mode: 'High / Low',
    video: 'I2V / T2V / TI2V',
    speed: 'Lightning / Turbo',
};

/**
 * Check if dynamic base models cache is valid
 * @returns {boolean}
 */
export function isDynamicBaseModelsCacheValid() {
    if (!dynamicBaseModels || !dynamicBaseModelsTimestamp) return false;
    const age = Date.now() - new Date(dynamicBaseModelsTimestamp).getTime();
    return age <= CACHE_TTL_MS;
}
