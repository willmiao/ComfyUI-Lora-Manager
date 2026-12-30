import { t } from '@/i18n'
import type { SortValue } from '@/api/types'

/**
 * Describes how one model library page differs from the shared Studio Console
 * library frame. Components stay shared; behavior is driven by this profile.
 *
 * The registry is keyed by API prefix (`/api/lm/<apiPrefix>/...`) and falls back
 * to a generic multi-subtype model profile so future pages (e.g. `other`) can
 * opt in by registering only their overrides.
 */
export type SubtypeBadgeMode = 'non-dominant' | 'all' | 'none'
export type CardSendKind = 'lora' | 'model-widget' | 'prompt-append' | 'workflow-open' | 'none'
export type CardCopyKind = 'lora' | 'filename' | 'embedding' | 'workflow-json' | 'none'

export interface ModelLibraryProfile {
  /** URL route path, e.g. `/loras` or `/checkpoints`. */
  routePath: string
  /** API prefix under `/api/lm/<apiPrefix>`. */
  apiPrefix: string
  /** Legacy pageType prefix used for localStorage keys (`<pageType>_sort`, ...). */
  pageType: string
  /** Top-bar navigation key (`header.navigation.<navKey>`). */
  navKey: string
  /** i18n key for the page's display title used by the H1 and document title. */
  titleKey: string
  titleFallback: string
  /** Singular model type for priority tags / example sync jobs (`lora` | `checkpoint` | `embedding`). */
  modelType: string
  /** Backend `model_types` array for example-image sync. */
  exampleModelTypes: string[]
  subtypeBadgeMode: SubtypeBadgeMode
  sendKind: CardSendKind
  copyKind: CardCopyKind
  /** Wildcards show an activation bolt toggle instead of Send/Copy on cards. */
  wildcardActivation: boolean
  /** Filename templates exist for lora/checkpoint/embedding only (matches classic FILENAME_TEMPLATE_SETTING_KEYS). */
  supportsFilenameTemplate: boolean
  /** Folder sidebar: scanning one folder is supported (recipes only expose a whole-library refresh). */
  supportsFolderScan: boolean
  /** Folder sidebar: per-folder update checks apply to this library (recipes have no update lifecycle). */
  supportsFolderUpdateCheck: boolean
  /** Folder sidebar: deleting folders from the folder tree is supported. */
  supportsFolderDelete: boolean
  /** Folder tree already includes empty on-disk folders, so no separate unified-tree query is needed. */
  folderTreeIncludesEmpty: boolean
  /** Example-image library exists for model libraries (loras/checkpoints/embeddings/other), not workflows/wildcards/recipes. */
  supportsExamples: boolean
  /** Exclude/unexclude workflow has a visible way back (workflows/recipes have none). */
  supportsExclude: boolean
  /** Opt-in setting key gating this library (`enable_other_models`, etc.). */
  enableSettingKey?: string
  supportsUsageTips: boolean
  supportsTriggerWords: boolean
  supportsSamplingPresets: boolean
  /** Checkpoint-style switch between `checkpoint` and `diffusion_model` roots in Move. */
  supportsMoveOtherSubtype: boolean
  /** Sub-types offered for the `move-other` root switch when supported. */
  subTypePair?: readonly [string, string]
  defaultSort: SortValue
  /** i18n label for the singular/plural noun in confirms and toasts. */
  nounKey: string
  nounFallback: string
  pluralNounKey: string
  pluralNounFallback: string
}

const REGISTRY: Record<string, ModelLibraryProfile> = {
  loras: {
    routePath: '/loras',
    apiPrefix: 'loras',
    pageType: 'loras',
    navKey: 'loras',
    titleKey: 'webui.library.title',
    titleFallback: 'LoRA Library',
    modelType: 'lora',
    exampleModelTypes: ['lora'],
    subtypeBadgeMode: 'non-dominant',
    sendKind: 'lora',
    copyKind: 'lora',
    wildcardActivation: false,
    supportsFilenameTemplate: true,
    supportsFolderScan: true,
    supportsFolderUpdateCheck: true,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: false,
    supportsExamples: true,
    supportsExclude: true,
    supportsUsageTips: true,
    supportsTriggerWords: true,
    supportsSamplingPresets: false,
    supportsMoveOtherSubtype: false,
    defaultSort: 'name:asc',
    nounKey: 'webui.library.nouns.singular.lora',
    nounFallback: 'LoRA',
    pluralNounKey: 'webui.library.nouns.plural.lora',
    pluralNounFallback: 'LoRAs',
  },
  checkpoints: {
    routePath: '/checkpoints',
    apiPrefix: 'checkpoints',
    pageType: 'checkpoints',
    navKey: 'checkpoints',
    titleKey: 'header.navigation.checkpoints',
    titleFallback: 'Checkpoints',
    modelType: 'checkpoint',
    exampleModelTypes: ['checkpoint'],
    subtypeBadgeMode: 'all',
    sendKind: 'model-widget',
    copyKind: 'filename',
    wildcardActivation: false,
    supportsFilenameTemplate: true,
    supportsFolderScan: true,
    supportsFolderUpdateCheck: true,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: false,
    supportsExamples: true,
    supportsExclude: true,
    supportsUsageTips: false,
    supportsTriggerWords: false,
    supportsSamplingPresets: true,
    supportsMoveOtherSubtype: true,
    subTypePair: ['checkpoint', 'diffusion_model'],
    defaultSort: 'name:asc',
    nounKey: 'webui.library.nouns.singular.checkpoint',
    nounFallback: 'Checkpoint',
    pluralNounKey: 'webui.library.nouns.plural.checkpoint',
    pluralNounFallback: 'Checkpoints',
  },
  embeddings: {
    routePath: '/embeddings',
    apiPrefix: 'embeddings',
    pageType: 'embeddings',
    navKey: 'embeddings',
    titleKey: 'header.navigation.embeddings',
    titleFallback: 'Embeddings',
    modelType: 'embedding',
    exampleModelTypes: ['embedding'],
    subtypeBadgeMode: 'none',
    sendKind: 'prompt-append',
    copyKind: 'embedding',
    wildcardActivation: false,
    supportsFilenameTemplate: true,
    supportsFolderScan: true,
    supportsFolderUpdateCheck: true,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: false,
    supportsExamples: true,
    supportsExclude: true,
    supportsUsageTips: false,
    supportsTriggerWords: false,
    supportsSamplingPresets: false,
    supportsMoveOtherSubtype: false,
    defaultSort: 'name:asc',
    nounKey: 'webui.library.nouns.singular.embedding',
    nounFallback: 'Embedding',
    pluralNounKey: 'webui.library.nouns.plural.embedding',
    pluralNounFallback: 'Embeddings',
  },
  other: {
    routePath: '/other',
    apiPrefix: 'other',
    pageType: 'other',
    navKey: 'other',
    titleKey: 'webui.library.otherModelsTitle',
    titleFallback: 'Other Models',
    modelType: 'other',
    exampleModelTypes: ['other'],
    subtypeBadgeMode: 'all',
    sendKind: 'none',
    copyKind: 'filename',
    wildcardActivation: false,
    supportsFilenameTemplate: false,
    supportsFolderScan: true,
    supportsFolderUpdateCheck: true,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: false,
    supportsExamples: true,
    supportsExclude: true,
    enableSettingKey: 'enable_other_models',
    supportsUsageTips: false,
    supportsTriggerWords: false,
    supportsSamplingPresets: false,
    supportsMoveOtherSubtype: false,
    defaultSort: 'name:asc',
    nounKey: 'webui.library.nouns.singular.other',
    nounFallback: 'Other model',
    pluralNounKey: 'webui.library.nouns.plural.other',
    pluralNounFallback: 'Other Models',
  },
  workflows: {
    routePath: '/workflows',
    apiPrefix: 'workflows',
    pageType: 'workflows',
    navKey: 'workflows',
    titleKey: 'header.navigation.workflows',
    titleFallback: 'Workflows',
    modelType: 'workflow',
    exampleModelTypes: ['workflow'],
    subtypeBadgeMode: 'none',
    sendKind: 'workflow-open',
    copyKind: 'workflow-json',
    wildcardActivation: false,
    supportsFilenameTemplate: false,
    supportsFolderScan: true,
    supportsFolderUpdateCheck: true,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: false,
    supportsExamples: false,
    supportsExclude: false,
    enableSettingKey: 'enable_workflows',
    supportsUsageTips: false,
    supportsTriggerWords: false,
    supportsSamplingPresets: false,
    supportsMoveOtherSubtype: false,
    defaultSort: 'name:asc',
    nounKey: 'webui.library.nouns.singular.workflow',
    nounFallback: 'Workflow',
    pluralNounKey: 'webui.library.nouns.plural.workflow',
    pluralNounFallback: 'Workflows',
  },
  recipes: {
    routePath: '/recipes',
    apiPrefix: 'recipes',
    pageType: 'recipes',
    navKey: 'recipes',
    titleKey: 'header.navigation.recipes',
    titleFallback: 'Recipes',
    modelType: 'recipe',
    exampleModelTypes: [],
    subtypeBadgeMode: 'none',
    sendKind: 'lora',
    copyKind: 'lora',
    wildcardActivation: false,
    supportsFilenameTemplate: false,
    supportsFolderScan: false,
    supportsFolderUpdateCheck: false,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: true,
    supportsExamples: false,
    supportsExclude: false,
    supportsUsageTips: false,
    supportsTriggerWords: false,
    supportsSamplingPresets: false,
    supportsMoveOtherSubtype: false,
    defaultSort: 'date:desc',
    nounKey: 'webui.library.nouns.singular.recipe',
    nounFallback: 'Recipe',
    pluralNounKey: 'webui.library.nouns.plural.recipe',
    pluralNounFallback: 'Recipes',
  },
  wildcards: {
    routePath: '/wildcards',
    apiPrefix: 'wildcards',
    pageType: 'wildcards',
    navKey: 'wildcards',
    titleKey: 'header.navigation.wildcards',
    titleFallback: 'Wildcards',
    modelType: 'wildcard',
    exampleModelTypes: ['wildcard'],
    subtypeBadgeMode: 'none',
    sendKind: 'none',
    copyKind: 'none',
    wildcardActivation: true,
    supportsFilenameTemplate: false,
    supportsFolderScan: true,
    supportsFolderUpdateCheck: true,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: false,
    supportsExamples: false,
    supportsExclude: true,
    enableSettingKey: 'enable_wildcards',
    supportsUsageTips: false,
    supportsTriggerWords: false,
    supportsSamplingPresets: false,
    supportsMoveOtherSubtype: false,
    defaultSort: 'name:asc',
    nounKey: 'webui.library.nouns.singular.wildcard',
    nounFallback: 'Wildcard',
    pluralNounKey: 'webui.library.nouns.plural.wildcard',
    pluralNounFallback: 'Wildcards',
  },
}

export function getModelLibraryProfile(apiPrefix: string | null | undefined): ModelLibraryProfile {
  const key = (apiPrefix || 'loras').trim()
  const known = REGISTRY[key]
  if (known) return known
  const singular = key.endsWith('s') ? key.slice(0, -1) : key
  return {
    routePath: `/${key}`,
    apiPrefix: key,
    pageType: key,
    navKey: key,
    titleKey: '',
    titleFallback: key.charAt(0).toUpperCase() + key.slice(1),
    modelType: singular,
    exampleModelTypes: [singular],
    subtypeBadgeMode: 'all',
    sendKind: 'model-widget',
    copyKind: 'filename',
    wildcardActivation: false,
    supportsFilenameTemplate: true,
    supportsFolderScan: true,
    supportsFolderUpdateCheck: true,
    supportsFolderDelete: true,
    folderTreeIncludesEmpty: false,
    supportsExamples: true,
    supportsExclude: true,
    supportsUsageTips: false,
    supportsTriggerWords: false,
    supportsSamplingPresets: false,
    supportsMoveOtherSubtype: false,
    defaultSort: 'name:asc',
    nounKey: 'webui.library.nouns.singular.model',
    nounFallback: singular.charAt(0).toUpperCase() + singular.slice(1),
    pluralNounKey: 'webui.library.nouns.plural.model',
    pluralNounFallback: key.charAt(0).toUpperCase() + key.slice(1),
  }
}

/** Page H1 and document-title label for a model library (Title Case module name). */
export function libraryDisplayTitle(apiPrefix: string | null | undefined): string {
  const profile = getModelLibraryProfile(apiPrefix)
  return profile.titleKey ? t(profile.titleKey, {}) : profile.titleFallback
}

export function profileForRoutePath(path: string): ModelLibraryProfile | null {
  const clean = path.replace(/\/+$/, '') || '/'
  for (const profile of Object.values(REGISTRY)) {
    if (profile.routePath === clean) return profile
  }
  return null
}

/** Map backend WS `model_type` values back to their library API prefix. */
export function apiPrefixForModelType(modelType: unknown): string {
  const value = String(modelType || '').trim().toLowerCase()
  if (value === 'lora' || value === 'loras') return 'loras'
  if (value === 'checkpoint' || value === 'checkpoints' || value === 'diffusion_model') return 'checkpoints'
  if (value === 'embedding' || value === 'embeddings') return 'embeddings'
  if (value === 'other' || value === 'others') return 'other'
  if (value === 'workflow' || value === 'workflows') return 'workflows'
  if (value === 'wildcard' || value === 'wildcards') return 'wildcards'
  return ''
}

/** Sidebar root row and breadcrumb root label (`LoRA root` / `Checkpoint root` / ...). */
export function rootLabelText(apiPrefix: string | null | undefined): string {
  switch (apiPrefix || 'loras') {
    case 'loras':
      return t('sidebar.loraRoot', {})
    case 'checkpoints':
      return t('sidebar.checkpointRoot', {})
    case 'embeddings':
      return t('sidebar.embeddingRoot', {})
    case 'other':
      return t('sidebar.otherRoot', {})
    case 'workflows':
      return t('sidebar.workflowRoot', {})
    case 'wildcards':
      return t('sidebar.wildcardRoot', {})
    case 'recipes':
      return t('webui.recipes.recipeRoot', {})
    default:
      return t('sidebar.modelRoot', {})
  }
}
