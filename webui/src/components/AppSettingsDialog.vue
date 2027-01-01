<script setup lang="ts">
import { type Component, computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  BookOpen,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Cpu,
  Folder,
  FolderOpen,
  FolderTree,
  Info,
  LifeBuoy,
  Monitor,
  Moon,
  Palette,
  Puzzle,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Stethoscope,
  Sun,
  X,
} from '@lucide/vue'
import { AVAILABLE_LOCALES, loadI18n, normalizeLocale, t } from '@/i18n'
import { fetchEnvironmentInfo, type EnvironmentInfo } from '@/api/doctor'
import {
  fetchBaseModels,
  fetchLlmModels,
  fetchLoraRoots,
  fetchSettings,
  fetchVersionInfo,
  openSettingsLocation,
  saveAppSettings,
} from '@/api/lora'
import { runtime } from '@/runtime/adapter'
import { openComfyUISettingsNative } from '@/lib/comfySettingsNavigation'
import { exportBackupZip, fetchBackupStatus, importBackupZip, openBackupLocation } from '@/api/maintenance'
import { fetchMetadataArchiveStatus, fetchOtherRootsBySubtype, fetchPriorityTagSuggestions, fetchRootList, migrateSidecars, openSidecarLocation, removeMetadataArchive, startMetadataArchiveDownload, type OtherSubType, type RootKind, type SidecarMigrationPayload } from '@/api/settingsExtras'
import ModelRootsDialog from './settings/ModelRootsDialog.vue'
import BrandIcon from './icons/BrandIcon.vue'
import { copyText } from '@/lib/clipboard'
import { switchWebuiUiMode } from '@/lib/uiModeSwitch'
import { useUiStore } from '@/stores/ui'
import { useAppUpdateStore } from '@/stores/appUpdate'
import { useToastStore } from '@/stores/toasts'
import ThemePresetPicker from '@/components/ThemePresetPicker.vue'
import type { ThemeMode } from '@/runtime/theme'

type SectionId = 'general' | 'interface' | 'library' | 'organization' | 'nodes' | 'about'

interface LlmProviderProfile {
  id: string
  name: string
  api_base: string
  model_list_url: string
  model_list_auth: boolean
}
type SwitchKey = 'show_quantization_on_card' | 'blur_mature_content' | 'show_only_sfw' | 'auto_download_example_images' | 'optimize_example_images' | 'unsorted_fallback_enabled' | 'autoplay_video_previews' | 'card_preview_cycle' | 'proxy_enabled' | 'backup_auto_enabled' | 'group_by_model' | 'use_new_license_icons' | 'include_trigger_words' | 'hide_early_access_updates' | 'hide_paid_updates' | 'price_tracking_enabled' | 'enable_civarchive_api' | 'enable_openmodeldb_api' | 'skip_previously_downloaded_model_versions' | 'use_portable_settings' | 'enable_other_models' | 'enable_workflows' | 'enable_wildcards'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const ui = useUiStore()
const appUpdate = useAppUpdateStore()
const toastStore = useToastStore()
const dialogEl = ref<HTMLElement | null>(null)
const searchInputEl = ref<HTMLInputElement | null>(null)
const discardCardEl = ref<HTMLElement | null>(null)
const discardCancelEl = ref<HTMLButtonElement | null>(null)
const activeSection = ref<SectionId>('general')
type AdvancedSection = 'general' | 'interface' | 'library' | 'organization'
const ADVANCED_SECTIONS: AdvancedSection[] = ['general', 'interface', 'library', 'organization']
const ADVANCED_OPTION_COUNTS: Record<AdvancedSection, number> = { general: 5, interface: 2, library: 4, organization: 6 }
const advancedOpen = reactive<Record<AdvancedSection, boolean>>({ general: false, interface: false, library: false, organization: false })
function toggleAdvanced(section: AdvancedSection): void {
  advancedOpen[section] = !advancedOpen[section]
}
function resetAdvancedOpen(): void {
  for (const section of ADVANCED_SECTIONS) advancedOpen[section] = false
}
const saving = ref(false)
const uiModeSwitching = ref(false)
const saveError = ref('')
const failedKeys = ref<string[]>([])
const discardConfirmOpen = ref(false)
const searchQuery = ref('')
const searchOpen = ref(false)
const highlightedField = ref('')
const appVersion = ref('')
const modelOptions = ref<string[]>([])
const profileFormOpen = ref(false)
const profileError = ref('')
const editingProfileId = ref('')
const profileForm = reactive<LlmProviderProfile>({
  id: '',
  name: '',
  api_base: '',
  model_list_url: '',
  model_list_auth: false,
})
const comfyFeedback = ref<{ text: string; ok: boolean } | null>(null)
const pendingAfterClose = ref<'none' | 'organizer' | 'switch-legacy'>('none')
const showCivitai = ref(false)
const showHf = ref(false)
const showLlmKey = ref(false)
let highlightTimer: ReturnType<typeof setTimeout> | null = null
let versionLoaded = false
let modelSeq = 0

const AI_PROVIDERS: { id: string; defaultBase: string }[] = [
  { id: 'openai', defaultBase: 'https://api.openai.com/v1' },
  { id: 'ollama', defaultBase: 'http://localhost:11434/v1' },
  { id: 'deepseek', defaultBase: 'https://api.deepseek.com/v1' },
  { id: 'groq', defaultBase: 'https://api.groq.com/openai/v1' },
  { id: 'openrouter', defaultBase: 'https://openrouter.ai/api/v1' },
  { id: 'google', defaultBase: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'opencode-go', defaultBase: 'https://opencode.ai/zen/go/v1' },
  { id: 'custom', defaultBase: '' },
]

function normalizeProfileRows(raw: unknown): LlmProviderProfile[] {
  if (!Array.isArray(raw)) return []
  const out: LlmProviderProfile[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = String(rec.id || '').trim()
    const name = String(rec.name || '').trim()
    const apiBase = String(rec.api_base || '').trim()
    if (!id || !name || !apiBase) continue
    out.push({
      id,
      name,
      api_base: apiBase,
      model_list_url: String(rec.model_list_url || '').trim(),
      model_list_auth: Boolean(rec.model_list_auth),
    })
  }
  return out
}

const llmProfiles = computed(() => normalizeProfileRows((ui.settings as Record<string, unknown>).llm_provider_profiles))

const llmProviderOptions = computed(() => {
  const builtins = AI_PROVIDERS
    .filter((p) => p.id !== 'custom')
    .map((p) => ({
      id: p.id,
      label: t(`settings.aiProvider.providerOptions.${p.id}`, {}),
      defaultBase: p.defaultBase,
    }))
  const profiles = llmProfiles.value.map((p) => ({
    id: `profile:${p.id}`,
    label: p.name,
    defaultBase: p.api_base,
  }))
  const custom = AI_PROVIDERS
    .filter((p) => p.id === 'custom')
    .map((p) => ({
      id: p.id,
      label: t(`settings.aiProvider.providerOptions.${p.id}`, {}),
      defaultBase: p.defaultBase,
    }))
  return [...builtins, ...profiles, ...custom]
})

const FIELD_HELP_KEYS: Record<string, string> = {
  display_density: 'settings.layoutSettings.displayDensityHelp',
  show_quantization_on_card: 'settings.layoutSettings.showQuantizationOnCardHelp',
  blur_mature_content: 'settings.contentFiltering.blurNsfwContentHelp',
  show_only_sfw: 'settings.contentFiltering.showOnlySfwHelp',
  card_preview_cycle: 'settings.cardPreview.cycleOnHoverHelp',
  model_name_display: 'settings.layoutSettings.modelNameDisplayHelp',
  card_preview_cycle_interval: 'settings.cardPreview.cycleIntervalHelp',
  group_by_model: 'settings.layoutSettings.groupByModelHelp',
  use_new_license_icons: 'settings.licenseIcons.useNewStyleHelp',
  card_blur_amount: 'settings.layoutSettings.cardBlurAmountHelp',
  mature_blur_level: 'settings.contentFiltering.matureBlurThresholdHelp',
  lora_syntax_format: 'settings.misc.loraSyntaxFormatHelp',
  include_trigger_words: 'settings.misc.includeTriggerWordsHelp',
  version_grouping: 'settings.versionGrouping.help',
  hide_early_access_updates: 'settings.hideEarlyAccessUpdates.help',
  hide_paid_updates: 'settings.hidePaidUpdates.help',
  enable_civarchive_api: 'settings.metadataArchive.enableCivarchiveApiHelp',
  enable_openmodeldb_api: 'settings.metadataArchive.enableOpenmodeldbApiHelp',
  metadata_provider_order: 'settings.metadataArchive.providerOrderHelp',
  default_lora_root: 'settings.folderSettings.defaultLoraRootHelp',
  default_checkpoint_root: 'settings.folderSettings.defaultCheckpointRootHelp',
  default_unet_root: 'settings.folderSettings.defaultUnetRootHelp',
  default_embedding_root: 'settings.folderSettings.defaultEmbeddingRootHelp',
  example_images_path: 'settings.exampleImages.downloadLocationHelp',
  auto_download_example_images: 'settings.exampleImages.autoDownloadHelp',
  optimize_example_images: 'settings.exampleImages.optimizeImagesHelp',
  example_images_open_mode: 'settings.exampleImages.openModeHelp',
  example_images_local_root: 'settings.exampleImages.localRootHelp',
  example_images_open_uri_template: 'settings.exampleImages.uriTemplateHelp',
  download_backend: 'settings.downloadBackend.help',
  aria2c_path: 'settings.aria2cPath.help',
  backup_auto_enabled: 'settings.backup.autoEnabledHelp',
  backup_retention_count: 'settings.backup.retentionHelp',
  backup_path: 'settings.backup.folderHelp',
  sidecar_storage_mode: 'settings.sidecarStorage.modeHelp',
  sidecar_storage_path: 'settings.sidecarStorage.pathHelp',
  recipes_path: 'settings.folderSettings.recipesPathHelp',
}
function fieldHelp(key: string): string {
  const localeKey = FIELD_HELP_KEYS[key]
  return localeKey ? t(localeKey, {}) : ''
}
const PATH_TPL_TYPES: PathTplType[] = ['lora', 'checkpoint', 'embedding', 'workflow']
const OTHER_SUBTYPE_KEYS: OtherSubType[] = ['vae', 'upscaler', 'text_encoder', 'clip_vision', 'controlnet']
const DEFAULT_OTHER_SUBTYPES: OtherSubType[] = ['vae', 'upscaler', 'text_encoder']
const OTHER_SUBTYPE_LABEL_KEYS: Record<OtherSubType, string> = {
  vae: 'settings.folderSettings.subTypeVae',
  upscaler: 'settings.folderSettings.subTypeUpscaler',
  text_encoder: 'settings.folderSettings.subTypeTextEncoder',
  clip_vision: 'settings.folderSettings.subTypeClipVision',
  controlnet: 'settings.folderSettings.subTypeControlnet',
}
const OTHER_SUBTYPE_ROOT_LABEL_KEYS: Record<OtherSubType, string> = {
  vae: 'settings.folderSettings.defaultVaeRoot',
  upscaler: 'settings.folderSettings.defaultUpscalerRoot',
  text_encoder: 'settings.folderSettings.defaultTextEncoderRoot',
  clip_vision: 'settings.folderSettings.defaultClipVisionRoot',
  controlnet: 'settings.folderSettings.defaultControlnetRoot',
}

const NON_SECRET_FIELDS = [
  'language',
  'llm_provider',
  'llm_model',
  'llm_api_base',
  'display_density',
  'show_quantization_on_card',
  'blur_mature_content',
  'show_only_sfw',
  'example_images_path',
  'auto_download_example_images',
  'optimize_example_images',
  'example_images_open_mode',
  'example_images_local_root',
  'example_images_open_uri_template',
  'unsorted_fallback_enabled',
  'unsorted_fallback_folder',
  'autoplay_video_previews',
  'card_preview_cycle',
  'civitai_host',
  'download_backend',
  'aria2c_path',
  'use_portable_settings',
  'enable_other_models',
  'enable_workflows',
  'workflow_path',
  'enable_wildcards',
  'wildcard_path',
  'recipes_path',
  'proxy_enabled',
  'proxy_type',
  'proxy_host',
  'proxy_port',
  'proxy_username',
  'backup_auto_enabled',
  'backup_retention_count',
  'backup_path',
  'model_name_display',
  'card_preview_cycle_interval',
  'group_by_model',
  'use_new_license_icons',
  'mature_blur_level',
  'lora_syntax_format',
  'include_trigger_words',
  'card_blur_amount',
  'tag_sort_order',
  'default_lora_root',
  'default_checkpoint_root',
  'default_unet_root',
  'default_embedding_root',
  'unknown_base_model_routing',
  'version_grouping',
  'hide_early_access_updates',
  'hide_paid_updates',
  'price_tracking_enabled',
  'price_check_ttl_hours',
  'enable_civarchive_api',
  'enable_openmodeldb_api',
  'metadata_provider_order',
  'skip_previously_downloaded_model_versions',
  'sidecar_storage_mode',
  'sidecar_storage_path',
] as const

type NonSecretKey = (typeof NON_SECRET_FIELDS)[number]
const SECRET_FIELDS = ['civitai_api_key', 'huggingface_api_key', 'llm_api_key'] as const
type SecretKey = (typeof SECRET_FIELDS)[number]

const NUMERIC_SPECS: Record<string, { min: number; max: number; integer?: boolean }> = {
  backup_retention_count: { min: 1, max: 10000, integer: true },
  price_check_ttl_hours: { min: 1, max: 10000, integer: true },
  card_preview_cycle_interval: { min: 0.5, max: 3 },
  card_blur_amount: { min: 0, max: 20, integer: true },
}

const NEW_SCALAR_DEFAULTS: Record<string, string | boolean> = {
  model_name_display: 'model_name',
  card_preview_cycle_interval: '2',
  group_by_model: false,
  use_new_license_icons: true,
  mature_blur_level: 'R',
  lora_syntax_format: 'legacy',
  include_trigger_words: false,
  card_blur_amount: '8',
  tag_sort_order: '',
  default_lora_root: '',
  default_checkpoint_root: '',
  default_unet_root: '',
  default_embedding_root: '',
  unknown_base_model_routing: 'diffusion_model',
  version_grouping: 'same_base',
  hide_early_access_updates: false,
  hide_paid_updates: false,
  price_tracking_enabled: false,
  price_check_ttl_hours: '24',
  enable_civarchive_api: true,
  enable_openmodeldb_api: true,
  metadata_provider_order: 'civitai_archive_sqlite',
  skip_previously_downloaded_model_versions: false,
  sidecar_storage_mode: 'alongside',
  sidecar_storage_path: '',
  use_portable_settings: false,
  enable_other_models: false,
  enable_workflows: false,
  workflow_path: '',
  enable_wildcards: false,
  wildcard_path: '',
  recipes_path: '',
  backup_path: '',
}

interface SelectOpt { value: string; label: string }
interface RowDef { key: NonSecretKey; kind: 'select' | 'switch'; label: string; options?: SelectOpt[] }
interface CellDef { key: NonSecretKey; kind: 'select' | 'switch' | 'range'; label: string; options?: SelectOpt[] }

const draft = reactive<Record<NonSecretKey, string | boolean>>(Object.assign({
  language: 'en',
  llm_provider: 'openai',
  llm_model: '',
  llm_api_base: '',
  display_density: 'default',
  show_quantization_on_card: true,
  blur_mature_content: true,
  show_only_sfw: false,
  example_images_path: '',
  auto_download_example_images: false,
  optimize_example_images: true,
  example_images_open_mode: 'system',
  example_images_local_root: '',
  example_images_open_uri_template: '',
  unsorted_fallback_enabled: false,
  unsorted_fallback_folder: 'unsorted',
  autoplay_video_previews: false,
  card_preview_cycle: true,
  civitai_host: 'civitai.com',
  download_backend: 'python',
  aria2c_path: '',
  proxy_enabled: false,
  proxy_type: 'http',
  proxy_host: '',
  proxy_port: '',
  proxy_username: '',
  backup_auto_enabled: true,
  backup_retention_count: '5',
}, NEW_SCALAR_DEFAULTS) as Record<NonSecretKey, string | boolean>)
const secretDraft = reactive<Record<SecretKey | 'proxy_password', string>>({
  civitai_api_key: '',
  huggingface_api_key: '',
  llm_api_key: '',
  proxy_password: '',
})
const proxyPasswordCleared = ref(false)
const showProxyPwd = ref(false)
const s2wClassesText = ref('')
const s2wTitlesText = ref('')
const baselineS2W = ref({ classes: '', titles: '' })
const backupBusy = ref(false)
const backupFeedback = ref<{ text: string; ok: boolean } | null>(null)
const backupSnapshotCount = ref<number | null>(null)
const backupImportConfirmOpen = ref(false)
const pendingBackupFile = ref<File | null>(null)
const backupFileInput = ref<HTMLInputElement | null>(null)
const backupConfirmCardEl = ref<HTMLElement | null>(null)
const backupImportCancelEl = ref<HTMLButtonElement | null>(null)
const metadataSkipText = ref('')
const baselineMetadataSkip = ref('')
const autoOrgExclText = ref('')
const baselineAutoOrgExcl = ref('')
const skipBaseModels = ref<string[]>([])
const baselineSkipBaseModels = ref<string[]>([])
const skipBasePick = ref('')
const baseModelOptions = ref<string[]>([])
const rootOptions = reactive<Record<RootKind, string[]>>({ loras: [], checkpoints: [], unet: [], embeddings: [] })
const otherRootOptions = reactive<Record<OtherSubType, string[]>>({ vae: [], upscaler: [], text_encoder: [], clip_vision: [], controlnet: [] })
const enabledOtherSubTypes = ref<OtherSubType[]>([...DEFAULT_OTHER_SUBTYPES])
const baselineOtherSubTypes = ref<string>('')
const defaultOtherRoots = reactive<Record<OtherSubType, string>>({ vae: '', upscaler: '', text_encoder: '', clip_vision: '', controlnet: '' })
const baselineOtherRoots = ref('')
const enabledOtherSubtypesList = computed(() => OTHER_SUBTYPE_KEYS.filter((key) => enabledOtherSubTypes.value.includes(key)))
const archiveStatus = ref<{ isAvailable: boolean; isEnabled: boolean; sizeLabel: string } | null>(null)
const archiveBusy = ref(false)
const archiveStatusMsg = ref('')
const archiveStatusOk = ref(true)
const archiveProgressText = ref('')
const baseline = ref<Record<NonSecretKey, string | boolean>>({ ...draft })

function otherRootsSnapshot(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of OTHER_SUBTYPE_KEYS) {
    const value = String(defaultOtherRoots[key] || '').trim()
    if (value) out[key] = value
  }
  return out
}
function serializeOtherRoots(): string {
  const snap = otherRootsSnapshot()
  return JSON.stringify(Object.keys(snap).sort().map((key) => [key, snap[key]]))
}
function serializeOtherSubTypes(): string {
  return [...enabledOtherSubTypes.value].sort().join(',')
}
function toggleOtherSubtype(key: OtherSubType): void {
  const set = new Set(enabledOtherSubTypes.value)
  if (set.has(key)) set.delete(key)
  else set.add(key)
  enabledOtherSubTypes.value = OTHER_SUBTYPE_KEYS.filter((item) => set.has(item))
}
function otherRootChoices(key: OtherSubType): string[] {
  const current = String(defaultOtherRoots[key] || '').trim()
  const opts = [...(otherRootOptions[key] || [])]
  if (current && !opts.includes(current)) opts.push(current)
  return opts
}

const inputCls = 'h-10 rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 lm-t-base text-ink outline-none transition-colors focus:border-accent'
const inputMonoCls = 'h-10 rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-label text-ink outline-none transition-colors placeholder:font-sans placeholder:text-subtle focus:border-accent'

const ADVANCED_FIELD_IDS = new Set<string>([
  'use_portable_settings',
  'civitai_host',
  'llm_provider',
  'llm_model',
  'llm_api_base',
  'llm_api_key',
  'llm_provider_profiles',
  'download_backend',
  'aria2c_path',
  'proxy_enabled',
  'proxy_type',
  'proxy_host',
  'proxy_port',
  'proxy_username',
  'proxy_password',
  'backup_auto_enabled',
  'backup_retention_count',
  'backup_path',
  'show_only_sfw',
  'mature_blur_level',
  'lora_syntax_format',
  'include_trigger_words',
  'tag_sort_order',
  'model_name_display',
  'card_preview_cycle_interval',
  'group_by_model',
  'use_new_license_icons',
  'card_blur_amount',
  'price_tracking_enabled',
  'price_check_ttl_hours',
  'enable_other_models',
  'enabled_other_sub_types',
  'default_other_roots',
  'enable_workflows',
  'workflow_path',
  'enable_wildcards',
  'wildcard_path',
  'recipes_path',
  'enable_civarchive_api',
  'enable_openmodeldb_api',
  'metadata_provider_order',
  'metadata_refresh_skip_paths',
  'sidecar_storage_mode',
  'sidecar_storage_path',
  'skip_previously_downloaded_model_versions',
  'auto_organize_exclusions',
  'download_skip_base_models',
  'base_model_path_mappings',
  'priority_tags',
  'download_root_rules',
  'unsorted_fallback_enabled',
  'unsorted_fallback_folder',
  'filename_tpl_lora',
  'filename_tpl_checkpoint',
  'filename_tpl_embedding',
])
function ensureAdvancedVisible(section: SectionId, fieldId?: string): void {
  if (!fieldId || !ADVANCED_FIELD_IDS.has(fieldId)) return
  if (ADVANCED_SECTIONS.includes(section as AdvancedSection)) {
    advancedOpen[section as AdvancedSection] = true
  }
}
const navSections = computed(() => [
  { id: 'general' as SectionId, label: t('settings.nav.general', {}), icon: SlidersHorizontal },
  { id: 'interface' as SectionId, label: t('settings.nav.interface', {}), icon: Palette },
  { id: 'library' as SectionId, label: t('settings.nav.library', {}), icon: FolderOpen },
  { id: 'organization' as SectionId, label: t('settings.nav.organization', {}), icon: FolderTree },
  { id: 'nodes' as SectionId, label: t('settings.nav.comfyuiNodes', {}), icon: Cpu },
  { id: 'about' as SectionId, label: t('settings.nav.about', {}), icon: Info },
])

const isDirty = computed(() => unsavedCount.value > 0)
const unsavedCount = computed(() => {
  let n = 0
  for (const key of NON_SECRET_FIELDS) {
    if (draftFieldChanged(key)) n += 1
  }
  for (const key of SECRET_FIELDS) {
    if (secretDraft[key].trim().length > 0) n += 1
  }
  if (proxyPasswordCleared.value || secretDraft.proxy_password.trim().length > 0) n += 1
  if (s2wClassesText.value !== baselineS2W.value.classes) n += 1
  if (s2wTitlesText.value !== baselineS2W.value.titles) n += 1
  if (parseLines(metadataSkipText.value).join('\n') !== baselineMetadataSkip.value) n += 1
  if (parseLines(autoOrgExclText.value).join('\n') !== baselineAutoOrgExcl.value) n += 1
  if ([...skipBaseModels.value].sort().join('\u0001') !== [...baselineSkipBaseModels.value].sort().join('\u0001')) n += 1
  if (serializeOtherSubTypes() !== baselineOtherSubTypes.value) n += 1
  if (serializeOtherRoots() !== baselineOtherRoots.value) n += 1
  for (const t0 of ['lora', 'checkpoint', 'embedding'] as TplType[]) {
    if (filenameTplDraft[t0] !== baselineOrg.value.filename[t0]) n += 1
    if (ptDraft[t0] !== baselineOrg.value.priority[t0]) n += 1
  }
  for (const t0 of PATH_TPL_TYPES) {
    if (pathTplDraft[t0] !== baselineOrg.value.path[t0]) n += 1
  }
  if (serializeMappings(mappingRows.value) !== baselineOrg.value.mappingsJson) n += 1
  for (const rt of ['loras', 'checkpoints', 'unet', 'embeddings'] as RuleType[]) {
    if (serializeRules(rrDraft[rt]) !== baselineOrg.value.rulesJsonByType[rt]) n += 1
  }
  return n
})
const examplePathInvalid = computed(() => Boolean(saveError.value) && failedKeys.value.includes('example_images_path'))
const settingsFilePath = computed(() => String(ui.settings.settings_file || ''))
const shortAppVersion = computed(() => (appVersion.value ? 'v' + appVersion.value.replace(/^v/, '').split('-')[0] : ''))
const settingsLocationTitle = computed(() => {
  const label = t('settings.openSettingsFileLocation.label', {})
  return settingsFilePath.value ? `${label}\n${settingsFilePath.value}` : label
})

const envInfo = ref<EnvironmentInfo | null>(null)
const envLoading = ref(false)
let envLoaded = false
const copiedEnv = ref(false)
const envCopyError = ref(false)
const railLocationFeedback = ref('')
const railLocationError = ref(false)
let envCopyTimer: ReturnType<typeof setTimeout> | null = null
let railLocationTimer: ReturnType<typeof setTimeout> | null = null

const envFields = computed(() => {
  const env = envInfo.value
  const placeholder = (value?: string | null) => value || (envLoading.value && !envLoaded ? '—' : t('settings.about.unavailable', {}))
  return [
    { key: 'app', label: t('settings.about.appVersion', {}), value: appVersion.value || env?.app_version || '', wide: false },
    { key: 'comfyui', label: t('settings.about.comfyuiVersion', {}), value: env?.comfyui_version || '', wide: false },
    { key: 'frontend', label: t('settings.about.frontendVersion', {}), value: env?.frontend_version || '', wide: false },
    { key: 'python', label: t('settings.about.pythonVersion', {}), value: env?.python_version || '', wide: false },
    { key: 'os', label: t('settings.about.os', {}), value: env?.platform || '', wide: true },
    { key: 'browser', label: t('settings.about.browser', {}), value: typeof navigator !== 'undefined' ? navigator.userAgent : '', wide: true },
  ].map((item) => ({ ...item, display: item.value || placeholder() }))
})

const communityLinks = [
  {
    key: 'github',
    labelKey: 'settings.about.links.github',
    url: 'https://github.com/willmiao/ComfyUI-Lora-Manager',
    testid: 'settings-about-link-github',
  },
  {
    key: 'discord',
    labelKey: 'settings.about.links.discord',
    url: 'https://discord.gg/vcqNrWVFvM',
    testid: 'settings-about-link-discord',
  },
  {
    key: 'report',
    labelKey: 'settings.about.links.reportIssue',
    url: 'https://github.com/willmiao/ComfyUI-Lora-Manager/issues/new',
    testid: 'settings-about-link-report',
  },
  {
    key: 'wiki',
    labelKey: 'settings.about.links.wiki',
    url: 'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki',
    testid: 'settings-about-link-wiki',
  },
] as const

interface IndexedField {
  fieldId: string
  section: SectionId
  label: string
}

const fieldIndex = computed<IndexedField[]>(() => {
  const items: IndexedField[] = [
  { fieldId: 'language', section: 'general', label: t('common.language.select', {}) },
  { fieldId: 'use_portable_settings', section: 'general', label: t('settings.storage.locationLabel', {}) },
  { fieldId: 'civitai_api_key', section: 'general', label: t('settings.civitaiApiKey', {}) },
  { fieldId: 'huggingface_api_key', section: 'general', label: t('settings.huggingfaceApiKey', {}) },
  { fieldId: 'llm_provider', section: 'general', label: t('settings.aiProvider.provider', {}) },
  { fieldId: 'llm_model', section: 'general', label: t('settings.aiProvider.model', {}) },
  { fieldId: 'llm_api_base', section: 'general', label: t('settings.aiProvider.apiBase', {}) },
  { fieldId: 'llm_api_key', section: 'general', label: t('settings.aiProvider.apiKey', {}) },
  { fieldId: 'llm_provider_profiles', section: 'general', label: t('settings.aiProvider.profiles.title', {}) },
  { fieldId: 'theme_mode', section: 'interface', label: t('header.theme.appearance', {}) },
  { fieldId: 'webui_ui_mode', section: 'general', label: t('webui.settings.uiModeNext', {}) },
  { fieldId: 'display_density', section: 'interface', label: t('settings.layoutSettings.displayDensity', {}) },
  { fieldId: 'autoplay_video_previews', section: 'interface', label: t('settings.videoSettings.autoplayVideoPreviews', {}) },
  { fieldId: 'card_preview_cycle', section: 'interface', label: t('settings.cardPreview.cycleOnHover', {}) },
  { fieldId: 'show_quantization_on_card', section: 'interface', label: t('settings.layoutSettings.showQuantizationOnCard', {}) },
  { fieldId: 'blur_mature_content', section: 'interface', label: t('settings.contentFiltering.blurNsfwContent', {}) },
  { fieldId: 'show_only_sfw', section: 'interface', label: t('settings.contentFiltering.showOnlySfw', {}) },
  { fieldId: 'example_images_path', section: 'library', label: t('settings.exampleImages.downloadLocation', {}) },
  { fieldId: 'auto_download_example_images', section: 'library', label: t('settings.exampleImages.autoDownload', {}) },
  { fieldId: 'optimize_example_images', section: 'library', label: t('settings.exampleImages.optimizeImages', {}) },
  { fieldId: 'example_images_open_mode', section: 'library', label: t('settings.exampleImages.openMode', {}) },
  { fieldId: 'example_images_local_root', section: 'library', label: t('settings.exampleImages.localRoot', {}) },
  { fieldId: 'example_images_open_uri_template', section: 'library', label: t('settings.exampleImages.uriTemplate', {}) },
  { fieldId: 'unsorted_fallback_enabled', section: 'organization', label: t('settings.priorityTags.unsortedFallback.label', {}) },
  { fieldId: 'unsorted_fallback_folder', section: 'organization', label: t('settings.priorityTags.unsortedFallback.folderLabel', {}) },
  { fieldId: 'open_comfyui_settings', section: 'nodes', label: t('settings.comfyuiNodes.openButton', {}) },
  { fieldId: 'civitai_host', section: 'general', label: t('settings.civitaiHost.label', {}) },
  { fieldId: 'download_backend', section: 'general', label: t('settings.downloadBackend.label', {}) },
  { fieldId: 'aria2c_path', section: 'general', label: t('settings.aria2cPath.label', {}) },
  { fieldId: 'proxy_enabled', section: 'general', label: t('settings.proxySettings.enableProxy', {}) },
  { fieldId: 'proxy_type', section: 'general', label: t('settings.proxySettings.proxyType', {}) },
  { fieldId: 'proxy_host', section: 'general', label: t('settings.proxySettings.proxyHost', {}) },
  { fieldId: 'proxy_port', section: 'general', label: t('settings.proxySettings.proxyPort', {}) },
  { fieldId: 'proxy_username', section: 'general', label: t('settings.proxySettings.proxyUsername', {}) },
  { fieldId: 'proxy_password', section: 'general', label: t('settings.proxySettings.proxyPassword', {}) },
  { fieldId: 'backup_auto_enabled', section: 'general', label: t('settings.backup.autoEnabled', {}) },
  { fieldId: 'backup_retention_count', section: 'general', label: t('settings.backup.retention', {}) },
  { fieldId: 'backup_path', section: 'general', label: t('settings.backup.folder', {}) },
  { fieldId: 's2w_node_classes', section: 'nodes', label: t('settings.sendToWorkflowExclusions.nodeClasses.label', {}) },
  { fieldId: 's2w_title_patterns', section: 'nodes', label: t('settings.sendToWorkflowExclusions.titlePatterns.label', {}) },
  { fieldId: 'model_name_display', section: 'interface', label: t('settings.layoutSettings.modelNameDisplay', {}) },
  { fieldId: 'card_preview_cycle_interval', section: 'interface', label: t('settings.cardPreview.cycleInterval', {}) },
  { fieldId: 'group_by_model', section: 'interface', label: t('settings.layoutSettings.groupByModel', {}) },
  { fieldId: 'use_new_license_icons', section: 'interface', label: t('settings.licenseIcons.useNewStyle', {}) },
  { fieldId: 'mature_blur_level', section: 'interface', label: t('settings.contentFiltering.matureBlurThreshold', {}) },
  { fieldId: 'lora_syntax_format', section: 'interface', label: t('settings.misc.loraSyntaxFormat', {}) },
  { fieldId: 'include_trigger_words', section: 'interface', label: t('settings.misc.includeTriggerWords', {}) },
  { fieldId: 'card_blur_amount', section: 'interface', label: t('settings.layoutSettings.cardBlurAmount', {}) },
  { fieldId: 'tag_sort_order', section: 'interface', label: t('settings.tagSortOrder.title', {}) },
  { fieldId: 'extra_folder_paths', section: 'library', label: t('webui.settings.extraModelFolders', {}) },
  { fieldId: 'enable_other_models', section: 'library', label: t('settings.folderSettings.enableOtherModels', {}) },
  { fieldId: 'enabled_other_sub_types', section: 'library', label: t('settings.folderSettings.otherSubTypes', {}) },
  { fieldId: 'default_other_roots', section: 'library', label: t('webui.settings.defaultOtherRoots', {}) },
  { fieldId: 'enable_workflows', section: 'library', label: t('settings.folderSettings.enableWorkflows', {}) },
  { fieldId: 'workflow_path', section: 'library', label: t('settings.folderSettings.workflowFolder', {}) },
  { fieldId: 'enable_wildcards', section: 'library', label: t('settings.folderSettings.enableWildcards', {}) },
  { fieldId: 'wildcard_path', section: 'library', label: t('settings.folderSettings.wildcardFolder', {}) },
  { fieldId: 'recipes_path', section: 'library', label: t('settings.folderSettings.recipesPath', {}) },
  { fieldId: 'default_lora_root', section: 'library', label: t('settings.folderSettings.defaultLoraRoot', {}) },
  { fieldId: 'default_checkpoint_root', section: 'library', label: t('settings.folderSettings.defaultCheckpointRoot', {}) },
  { fieldId: 'default_unet_root', section: 'library', label: t('settings.folderSettings.defaultUnetRoot', {}) },
  { fieldId: 'default_embedding_root', section: 'library', label: t('settings.folderSettings.defaultEmbeddingRoot', {}) },
  { fieldId: 'unknown_base_model_routing', section: 'library', label: t('settings.unknownBaseModelRouting.label', {}) },
  { fieldId: 'version_grouping', section: 'library', label: t('settings.versionGrouping.label', {}) },
  { fieldId: 'hide_early_access_updates', section: 'library', label: t('settings.hideEarlyAccessUpdates.label', {}) },
  { fieldId: 'hide_paid_updates', section: 'library', label: t('settings.hidePaidUpdates.label', {}) },
  { fieldId: 'price_tracking_enabled', section: 'library', label: t('settings.priceTracking.enabled', {}) },
  { fieldId: 'price_check_ttl_hours', section: 'library', label: t('settings.priceTracking.refreshHours', {}) },
  { fieldId: 'enable_civarchive_api', section: 'library', label: t('settings.metadataArchive.enableCivarchiveApi', {}) },
  { fieldId: 'enable_openmodeldb_api', section: 'library', label: t('settings.metadataArchive.enableOpenmodeldbApi', {}) },
  { fieldId: 'metadata_provider_order', section: 'library', label: t('settings.metadataArchive.providerOrder', {}) },
  { fieldId: 'metadata_refresh_skip_paths', section: 'library', label: t('settings.metadataRefreshSkipPaths.label', {}) },
  { fieldId: 'skip_previously_downloaded_model_versions', section: 'organization', label: t('settings.skipPreviouslyDownloadedModelVersions.label', {}) },
  { fieldId: 'auto_organize_exclusions', section: 'organization', label: t('settings.autoOrganizeExclusions.label', {}) },
  { fieldId: 'download_skip_base_models', section: 'organization', label: t('settings.downloadSkipBaseModels.label', {}) },
  { fieldId: 'filename_tpl_lora', section: 'organization', label: t('settings.filenameTemplates.title', {}) + ' · LoRA' },
  { fieldId: 'filename_tpl_checkpoint', section: 'organization', label: t('settings.filenameTemplates.title', {}) + ' · Checkpoint' },
  { fieldId: 'filename_tpl_embedding', section: 'organization', label: t('settings.filenameTemplates.title', {}) + ' · Embedding' },
  { fieldId: 'path_tpl_lora', section: 'organization', label: t('settings.downloadPathTemplates.title', {}) + ' · LoRA' },
  { fieldId: 'path_tpl_checkpoint', section: 'organization', label: t('settings.downloadPathTemplates.title', {}) + ' · Checkpoint' },
  { fieldId: 'path_tpl_embedding', section: 'organization', label: t('settings.downloadPathTemplates.title', {}) + ' · Embedding' },
  { fieldId: 'path_tpl_workflow', section: 'organization', label: t('settings.downloadPathTemplates.title', {}) + ' · Workflow' },
  { fieldId: 'base_model_path_mappings', section: 'organization', label: t('settings.downloadPathTemplates.baseModelPathMappings', {}) },
  { fieldId: 'priority_tags', section: 'organization', label: t('settings.priorityTags.title', {}) },
  { fieldId: 'download_root_rules', section: 'organization', label: t('settings.downloadRootRules.title', {}) },
  { fieldId: 'sidecar_storage_mode', section: 'library', label: t('settings.sidecarStorage.mode', {}) },
  { fieldId: 'sidecar_storage_path', section: 'library', label: t('settings.sidecarStorage.path', {}) },
  ]
  return items.filter((entry) => {
    if (entry.fieldId === 'example_images_local_root') return draft.example_images_open_mode !== 'system'
    if (entry.fieldId === 'example_images_open_uri_template') return draft.example_images_open_mode === 'uri_template'
    if (entry.fieldId === 'aria2c_path') return draft.download_backend === 'aria2'
    if (entry.fieldId === 'price_check_ttl_hours') return Boolean(draft.price_tracking_enabled)
    if (entry.fieldId === 'sidecar_storage_path') return draft.sidecar_storage_mode === 'centralized'
    if (['proxy_type', 'proxy_host', 'proxy_port', 'proxy_username', 'proxy_password'].includes(entry.fieldId)) return Boolean(draft.proxy_enabled)
    if (entry.fieldId === 'enabled_other_sub_types' || entry.fieldId === 'default_other_roots') return Boolean(draft.enable_other_models)
    if (entry.fieldId === 'workflow_path') return Boolean(draft.enable_workflows)
    if (entry.fieldId === 'wildcard_path') return Boolean(draft.enable_wildcards)
    if (entry.fieldId === 'path_tpl_workflow') return Boolean(draft.enable_workflows)
    return true
  })
})

const searchResults = computed<IndexedField[]>(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return []
  return fieldIndex.value.filter(
    (f) => f.label.toLowerCase().includes(q) || f.fieldId.toLowerCase().includes(q),
  )
})
const searchResultsOpen = computed(() => searchOpen.value && searchQuery.value.trim().length > 0 && searchResults.value.length > 0)

const themeModes: { id: ThemeMode; labelKey: string; icon: Component }[] = [
  { id: 'light', labelKey: 'header.theme.light', icon: Sun },
  { id: 'dark', labelKey: 'header.theme.dark', icon: Moon },
  { id: 'auto', labelKey: 'header.theme.auto', icon: Monitor },
]

function syncDraft(): void {
  closeProfileForm()
  const s = ui.settings
  draft.language = normalizeLocale(String(s.language || 'en'))
  draft.llm_provider = String(s.llm_provider || 'openai')
  draft.llm_model = String(s.llm_model || '')
  draft.llm_api_base = String(s.llm_api_base || '')
  draft.display_density = String(s.display_density || 'default')
  draft.show_quantization_on_card = s.show_quantization_on_card !== false
  draft.blur_mature_content = s.blur_mature_content !== false
  draft.show_only_sfw = Boolean(s.show_only_sfw)
  draft.example_images_path = String(s.example_images_path || '')
  draft.auto_download_example_images = Boolean(s.auto_download_example_images)
  draft.optimize_example_images = s.optimize_example_images !== false
  draft.example_images_open_mode = String(s.example_images_open_mode || 'system')
  draft.example_images_local_root = String(s.example_images_local_root || '')
  draft.example_images_open_uri_template = String(s.example_images_open_uri_template || '')
  draft.unsorted_fallback_enabled = Boolean(s.unsorted_fallback_enabled)
  draft.unsorted_fallback_folder = String(s.unsorted_fallback_folder || 'unsorted')
  draft.autoplay_video_previews = Boolean(s.autoplay_video_previews)
  draft.card_preview_cycle = s.card_preview_cycle !== false
  draft.civitai_host = String(s.civitai_host || 'civitai.com')
  draft.download_backend = String(s.download_backend || 'python')
  draft.aria2c_path = String(s.aria2c_path || '')
  draft.proxy_enabled = Boolean(s.proxy_enabled)
  draft.proxy_type = String(s.proxy_type || 'http')
  draft.proxy_host = String(s.proxy_host || '')
  draft.proxy_port = String(s.proxy_port ?? '')
  draft.proxy_username = String(s.proxy_username || '')
  draft.backup_auto_enabled = s.backup_auto_enabled !== false
  draft.backup_retention_count = String(s.backup_retention_count ?? 5)
  const rawSubTypes = (s as Record<string, unknown>).enabled_other_sub_types
  enabledOtherSubTypes.value = Array.isArray(rawSubTypes)
    ? OTHER_SUBTYPE_KEYS.filter((key) => rawSubTypes.map(String).includes(key))
    : [...DEFAULT_OTHER_SUBTYPES]
  baselineOtherSubTypes.value = serializeOtherSubTypes()
  const rawOtherRoots = (s as Record<string, unknown>).default_other_roots
  const otherRootsMap = rawOtherRoots && typeof rawOtherRoots === 'object' && !Array.isArray(rawOtherRoots)
    ? rawOtherRoots as Record<string, unknown>
    : {}
  for (const key of OTHER_SUBTYPE_KEYS) {
    defaultOtherRoots[key] = typeof otherRootsMap[key] === 'string' ? String(otherRootsMap[key]) : ''
  }
  baselineOtherRoots.value = serializeOtherRoots()
  const settingsMap = s as Record<string, unknown>
  for (const [key, def] of Object.entries(NEW_SCALAR_DEFAULTS)) {
    const raw = settingsMap[key]
    if (typeof def === 'boolean') draft[key as NonSecretKey] = typeof raw === 'boolean' ? raw : def
    else draft[key as NonSecretKey] = raw === undefined || raw === null ? def : String(raw)
  }
  secretDraft.proxy_password = ''
  proxyPasswordCleared.value = false
  showProxyPwd.value = false
  const s2w = readS2WMap(s.send_to_workflow_exclusions)
  s2wClassesText.value = listToLines(s2w.node_classes)
  s2wTitlesText.value = listToLines(s2w.title_patterns)
  baselineS2W.value = { classes: s2wClassesText.value, titles: s2wTitlesText.value }
  backupImportConfirmOpen.value = false
  pendingBackupFile.value = null
  backupFeedback.value = null
  comfyFeedback.value = null
  for (const k of SECRET_FIELDS) secretDraft[k] = ''
  showCivitai.value = false
  showHf.value = false
  showLlmKey.value = false

  metadataSkipText.value = parseLines(listToLines(s.metadata_refresh_skip_paths)).join('\n')
  baselineMetadataSkip.value = metadataSkipText.value
  autoOrgExclText.value = parseLines(listToLines(s.auto_organize_exclusions)).join('\n')
  baselineAutoOrgExcl.value = autoOrgExclText.value
  const rawSkip = Array.isArray(s.download_skip_base_models)
    ? s.download_skip_base_models.map((x: unknown) => String(x).trim()).filter(Boolean)
    : parseLines(listToLines(s.download_skip_base_models))
  skipBaseModels.value = Array.from(new Set(rawSkip))
  baselineSkipBaseModels.value = [...skipBaseModels.value]
  skipBasePick.value = ''
  baseModelOptions.value = []
  rootOptions.loras = []; rootOptions.checkpoints = []; rootOptions.unet = []; rootOptions.embeddings = []
  for (const key of OTHER_SUBTYPE_KEYS) otherRootOptions[key] = []
  archiveStatus.value = null
  archiveStatusMsg.value = ''
  archiveStatusOk.value = true
  archiveProgressText.value = ''
  {
    const fm = readStrMap(s.download_filename_templates)
    filenameTplDraft.lora = fm.lora ?? ''
    filenameTplDraft.checkpoint = fm.checkpoint ?? ''
    filenameTplDraft.embedding = fm.embedding ?? ''
    const pm = readStrMap(s.download_path_templates)
    pathTplDraft.lora = pm.lora ?? DEFAULT_PATH_TEMPLATES.lora
    pathTplDraft.checkpoint = pm.checkpoint ?? DEFAULT_PATH_TEMPLATES.checkpoint
    pathTplDraft.embedding = pm.embedding ?? DEFAULT_PATH_TEMPLATES.embedding
    pathTplDraft.workflow = pm.workflow ?? DEFAULT_PATH_TEMPLATES.workflow
    const mm = readStrMap(s.base_model_path_mappings)
    mappingRows.value = Object.keys(mm).sort().map((k) => ({ from: k, to: mm[k] }))
    const pt = readStrMap(s.priority_tags)
    ptDraft.lora = pt.lora ?? ''
    ptDraft.checkpoint = pt.checkpoint ?? ''
    ptDraft.embedding = pt.embedding ?? ''
    ptActiveTab.value = 'lora'
    let rrRaw: Record<string, unknown> = {}
    if (s.download_root_rules && typeof s.download_root_rules === 'object' && !Array.isArray(s.download_root_rules)) {
      rrRaw = s.download_root_rules as Record<string, unknown>
    } else if (typeof s.download_root_rules === 'string') {
      try { const p = JSON.parse(s.download_root_rules); if (p && typeof p === 'object') rrRaw = p } catch { rrRaw = {} }
    }
    for (const rt of ['loras', 'checkpoints', 'unet', 'embeddings'] as RuleType[]) {
      const list = Array.isArray(rrRaw[rt]) ? (rrRaw[rt] as Record<string, unknown>[]) : []
      rrDraft[rt] = list.map((r) => ({
        match_type: r?.match_type === 'tag' ? 'tag' : 'base_model',
        matchText: Array.isArray(r?.match) ? (r!.match as unknown[]).map((x) => String(x)).join(', ') : String(r?.match ?? ''),
        root: String(r?.root ?? ''),
      }))
    }
    baselineOrg.value = captureOrgBaseline()
    ptSuggestions.value = []
    filenameActiveType.value = 'lora'
    pathActiveType.value = 'lora'
  }
  ui.closeHelp()
  ui.closeDoctor()
  appUpdate.closeDialog()
  rootsManagerOpen.value = false
  sidecarMigrateOpen.value = false
  sidecarResult.value = null
  sidecarFeedback.value = null
  baseline.value = { ...draft }
  saveError.value = ''
  failedKeys.value = []
  discardConfirmOpen.value = false
  searchQuery.value = ''
  searchOpen.value = false
}

function normalizeSection(value: string): SectionId {
  const allowed: SectionId[] = ['general', 'interface', 'library', 'organization', 'nodes', 'about']
  return allowed.includes(value as SectionId) ? (value as SectionId) : 'general'
}

function focusField(fieldId: string): void {
  void nextTick(() => {
    if (!props.open) return
    const el =
      document.getElementById(`settings-field-${fieldId}`) ||
      document.querySelector<HTMLElement>(`[data-testid="settings-field-${fieldId}"]`)
    if (el) {
      el.focus()
      el.scrollIntoView?.({ block: 'center' })
      highlightedField.value = fieldId
      if (highlightTimer) clearTimeout(highlightTimer)
      highlightTimer = setTimeout(() => {
        highlightedField.value = ''
      }, 1600)
    }
  })
}

function applyNavRequest(): void {
  const requestedSection = normalizeSection(ui.settingsNavRequest.section || 'general')
  const fieldId = ui.settingsNavRequest.fieldId
  ensureAdvancedVisible(requestedSection, fieldId)
  activeSection.value = requestedSection
  void nextTick(() => {
    if (fieldId) focusField(fieldId)
    else searchInputEl.value?.focus()
  })
}

function requestClose(): void {
  if (saving.value) return
  pendingAfterClose.value = 'none'
  if (isDirty.value) {
    discardConfirmOpen.value = true
    void nextTick(() => discardCancelEl.value?.focus())
    return
  }
  emit('close')
}

async function switchToClassicUi(): Promise<void> {
  if (uiModeSwitching.value || saving.value) return
  uiModeSwitching.value = true
  try {
    await switchWebuiUiMode('legacy')
  } catch (error) {
    uiModeSwitching.value = false
    const message = (error as Error)?.message || String(error)
    toastStore.error(t('toast.settings.settingSaveFailed', { message }))
  }
}

function onSwitchToClassicUi(): void {
  if (uiModeSwitching.value || saving.value) return
  if (isDirty.value) {
    pendingAfterClose.value = 'switch-legacy'
    discardConfirmOpen.value = true
    void nextTick(() => discardCancelEl.value?.focus())
    return
  }
  void switchToClassicUi()
}

function discardChanges(): void {
  const nextAction = pendingAfterClose.value
  pendingAfterClose.value = 'none'
  discardConfirmOpen.value = false
  if (nextAction === 'switch-legacy') {
    void switchToClassicUi()
    return
  }
  syncDraft()
  emit('close')
  if (nextAction === 'organizer') void nextTick(() => ui.openFilenameOrganizer())
}

function openFilenameOrganizerFlow(): void {
  if (isDirty.value) {
    pendingAfterClose.value = 'organizer'
    discardConfirmOpen.value = true
    void nextTick(() => discardCancelEl.value?.focus())
    return
  }
  emit('close')
  void nextTick(() => ui.openFilenameOrganizer())
}

function readStringMap(raw: unknown): Record<string, string> {
  let obj: Record<string, unknown> = {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>
    } catch {
      obj = {}
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>
  }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out[k] = v
  }
  return out
}

const DEFAULT_PATH_TEMPLATES: Record<string, string> = {
  lora: '{base_model}/{first_tag}',
  checkpoint: '{base_model}/{first_tag}',
  embedding: '{base_model}/{first_tag}',
  workflow: '{base_model}',
}

const templateTypes = computed(() => [
  { id: 'lora', label: t('settings.downloadPathTemplates.modelTypes.lora', {}), fileTarget: 'loraFilenameTemplate', pathTarget: 'loraTemplatePreset' },
  { id: 'checkpoint', label: t('settings.downloadPathTemplates.modelTypes.checkpoint', {}), fileTarget: 'checkpointFilenameTemplate', pathTarget: 'checkpointTemplatePreset' },
  { id: 'embedding', label: t('settings.downloadPathTemplates.modelTypes.embedding', {}), fileTarget: 'embeddingFilenameTemplate', pathTarget: 'embeddingTemplatePreset' },
])

function filenameTemplateFor(typeId: string): string {
  const map = readStringMap(ui.settings.download_filename_templates)
  return map[typeId] ?? (typeId === 'lora' ? map.loras : undefined) ?? ''
}

function pathTemplateFor(typeId: string): string {
  const map = readStringMap(ui.settings.download_path_templates)
  return map[typeId] || DEFAULT_PATH_TEMPLATES[typeId] || ''
}

async function onOpenComfyUISettings(): Promise<void> {
  const res = await openComfyUISettingsNative()
  comfyFeedback.value = res
    ? { text: t('settings.comfyuiNodes.openSucceeded', {}), ok: true }
    : { text: t('settings.comfyuiNodes.openFailed', {}), ok: false }
}

function toggleSwitch(key: SwitchKey): void {
  draft[key] = !draft[key]
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  // Root-level Help/Doctor handle their own Escape/Tab keys and focus trap.
  if (ui.helpDialogOpen || ui.doctorDialogOpen || ui.supportDialogOpen || ui.extensionDialogOpen || appUpdate.dialogOpen) return
  if (rootsManagerOpen.value) {
    if (event.key === 'Escape') {
      rootsManagerOpen.value = false
      event.preventDefault()
      event.stopPropagation()
    }
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (saving.value) return
    if (discardConfirmOpen.value) {
      discardConfirmOpen.value = false
      return
    }
    if (backupImportConfirmOpen.value) {
      closeBackupImportConfirm()
      return
    }
    if (sidecarMigrateOpen.value) {
      closeSidecarMigrate()
      return
    }
    if (searchQuery.value) {
      searchQuery.value = ''
      searchOpen.value = false
      return
    }
    requestClose()
    return
  }
  if (event.key === 'Tab') {
    const root = discardConfirmOpen.value ? discardCardEl.value : sidecarMigrateOpen.value ? sidecarMigrateCardEl.value : backupImportConfirmOpen.value ? backupConfirmCardEl.value : dialogEl.value
    const items = Array.from(root?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) || [])
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (event.shiftKey && (active === first || !root?.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || !root?.contains(active))) {
      event.preventDefault()
      first.focus()
    }
    return
  }
  const target = event.target as HTMLElement | null
  const tag = target?.tagName?.toLowerCase() || ''
  const inTextInput = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable)
  const key = event.key.toLowerCase()
  if (!event.ctrlKey && !event.metaKey && !event.altKey && (key === 'r' || key === 'b' || key === 'd') && !inTextInput) {
    event.stopPropagation()
  } else if ((event.ctrlKey || event.metaKey) && key === 'a') {
    event.stopPropagation()
    if (!inTextInput) event.preventDefault()
  }
}

function draftFieldChanged(key: NonSecretKey): boolean {
  if (key in NUMERIC_SPECS) return Number(draft[key]) !== Number(baseline.value[key])
  return draft[key] !== baseline.value[key]
}

function draftPayloadValue(key: NonSecretKey): unknown {
  const spec = NUMERIC_SPECS[key]
  if (!spec) return draft[key]
  const num = Number(draft[key])
  const val = Number.isFinite(num) ? Math.min(spec.max, Math.max(spec.min, num)) : spec.min
  return spec.integer ? Math.round(val) : val
}

function optsOf(baseKey: string, pairs: [string, string][]): SelectOpt[] {
  void baseKey
  return pairs.map(([value, lk]) => ({ value, label: t(lk, {}) }))
}

function gridCellClass(idx: number, total: number): string {
  const lastRowStart = total % 2 === 0 ? total - 2 : total - 1
  if (idx < lastRowStart) return 'border-b border-line'
  if (idx < total - 1) return 'border-line max-[639px]:border-b max-[639px]:border-line'
  return 'border-line'
}

const layoutCells = computed<CellDef[]>(() => [
  { key: 'model_name_display', kind: 'select', label: t('settings.layoutSettings.modelNameDisplay', {}), options: optsOf('', [['model_name', 'settings.layoutSettings.modelNameDisplayOptions.modelName'], ['file_name', 'settings.layoutSettings.modelNameDisplayOptions.fileName']]) },
  { key: 'card_preview_cycle_interval', kind: 'select', label: t('settings.cardPreview.cycleInterval', {}), options: ['0.5', '1', '1.5', '2', '2.5', '3'].map((v) => ({ value: v, label: v + 's' })) },
  { key: 'group_by_model', kind: 'switch', label: t('settings.layoutSettings.groupByModel', {}) },
  { key: 'use_new_license_icons', kind: 'switch', label: t('settings.licenseIcons.useNewStyle', {}) },
])

const contentRows = computed<RowDef[]>(() => [
  { key: 'show_only_sfw', kind: 'switch', label: t('settings.contentFiltering.showOnlySfw', {}) },
  { key: 'mature_blur_level', kind: 'select', label: t('settings.contentFiltering.matureBlurThreshold', {}), options: optsOf('', [['PG13', 'settings.contentFiltering.matureBlurThresholdOptions.pg13'], ['R', 'settings.contentFiltering.matureBlurThresholdOptions.r'], ['X', 'settings.contentFiltering.matureBlurThresholdOptions.x'], ['XXX', 'settings.contentFiltering.matureBlurThresholdOptions.xxx']]) },
  { key: 'lora_syntax_format', kind: 'select', label: t('settings.misc.loraSyntaxFormat', {}), options: optsOf('', [['full', 'settings.misc.loraSyntaxFormatOptions.full'], ['legacy', 'settings.misc.loraSyntaxFormatOptions.legacy']]) },
  { key: 'include_trigger_words', kind: 'switch', label: t('settings.misc.includeTriggerWords', {}) },
])

const displayContentCells = computed<{ key: SwitchKey; label: string }[]>(() => [
  { key: 'show_quantization_on_card', label: t('settings.layoutSettings.showQuantizationOnCard', {}) },
  { key: 'blur_mature_content', label: t('settings.contentFiltering.blurNsfwContent', {}) },
  { key: 'autoplay_video_previews', label: t('settings.videoSettings.autoplayVideoPreviews', {}) },
  { key: 'card_preview_cycle', label: t('settings.cardPreview.cycleOnHover', {}) },
])

const versionRows = computed<RowDef[]>(() => [
  { key: 'version_grouping', kind: 'select', label: t('settings.versionGrouping.label', {}), options: optsOf('', [['same_base', 'settings.versionGrouping.options.sameBase'], ['any', 'settings.versionGrouping.options.any']]) },
  { key: 'hide_early_access_updates', kind: 'switch', label: t('settings.hideEarlyAccessUpdates.label', {}) },
  { key: 'hide_paid_updates', kind: 'switch', label: t('settings.hidePaidUpdates.label', {}) },
])

const metadataRows = computed<RowDef[]>(() => [
  { key: 'enable_civarchive_api', kind: 'switch', label: t('settings.metadataArchive.enableCivarchiveApi', {}) },
  { key: 'enable_openmodeldb_api', kind: 'switch', label: t('settings.metadataArchive.enableOpenmodeldbApi', {}) },
  { key: 'metadata_provider_order', kind: 'select', label: t('settings.metadataArchive.providerOrder', {}), options: optsOf('', [['civitai_archive_sqlite', 'settings.metadataArchive.providerOrderCivitaiArchiveSqlite'], ['civitai_sqlite_archive', 'settings.metadataArchive.providerOrderCivitaiSqliteArchive']]) },
])

const defaultRootRows = computed(() => {
  const defs: { fieldId: NonSecretKey; kind: RootKind; label: string }[] = [
    { fieldId: 'default_lora_root', kind: 'loras', label: t('settings.folderSettings.defaultLoraRoot', {}) },
    { fieldId: 'default_checkpoint_root', kind: 'checkpoints', label: t('settings.folderSettings.defaultCheckpointRoot', {}) },
    { fieldId: 'default_unet_root', kind: 'unet', label: t('settings.folderSettings.defaultUnetRoot', {}) },
    { fieldId: 'default_embedding_root', kind: 'embeddings', label: t('settings.folderSettings.defaultEmbeddingRoot', {}) },
  ]
  return defs.map((d) => {
    const cur = String(draft[d.fieldId] || '')
    const opts = [...rootOptions[d.kind]]
    if (cur && !opts.includes(cur)) opts.push(cur)
    return { ...d, opts }
  })
})

const remainingBaseOptions = computed(() => baseModelOptions.value.filter((n) => !skipBaseModels.value.includes(n)))

const compactSelectCls = 'h-9 w-full appearance-none rounded-[8px] border border-line-strong bg-[var(--lm-input)] pl-2.5 pr-8 lm-t-label text-ink outline-none focus:border-accent'

const folderManagerTitle = computed(() => (ui.standalone ? t('webui.settings.rootManagerTitle', {}) : t('webui.settings.extraModelFolders', {})))
const extraFolderSummary = computed(() => {
  const raw = ui.standalone
    ? (ui.settings.folder_paths || {})
    : ((ui.settings as Record<string, unknown>).extra_folder_paths as Record<string, unknown> || {})
  const map = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return [
    { key: 'loras', label: t('settings.extraFolderPaths.modelTypes.lora', {}) },
    { key: 'checkpoints', label: t('settings.extraFolderPaths.modelTypes.checkpoint', {}) },
    { key: 'unet', label: t('settings.extraFolderPaths.modelTypes.unet', {}) },
    { key: 'embeddings', label: t('settings.extraFolderPaths.modelTypes.embedding', {}) },
  ].map((item) => ({
    ...item,
    count: Array.isArray(map[item.key]) ? (map[item.key] as unknown[]).length : 0,
  }))
})

function onInputDraft(key: NonSecretKey, ev: Event): void {
  draft[key] = (ev.target as HTMLInputElement).value
}

function onSelectDraft(key: NonSecretKey, ev: Event): void {
  draft[key] = (ev.target as HTMLSelectElement).value
}

function switchBtnClass(active: unknown): string {
  return active ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2'
}

async function loadDefaultRootOptions(): Promise<void> {
  const kinds: RootKind[] = ['loras', 'checkpoints', 'unet', 'embeddings']
  await Promise.all(kinds.map(async (k) => {
    try {
      rootOptions[k] = await fetchRootList(k)
    } catch {
      rootOptions[k] = []
    }
  }))
}

async function loadOtherRoots(): Promise<void> {
  try {
    const roots = await fetchOtherRootsBySubtype()
    for (const key of OTHER_SUBTYPE_KEYS) otherRootOptions[key] = roots[key] || []
  } catch {
    for (const key of OTHER_SUBTYPE_KEYS) otherRootOptions[key] = []
  }
}

async function loadBaseModelOptions(): Promise<void> {
  try {
    const list = await fetchBaseModels()
    baseModelOptions.value = Array.from(new Set(list.map((b) => b.name).filter(Boolean)))
  } catch {
    baseModelOptions.value = []
  }
}

function addSkipBase(): void {
  const v = skipBasePick.value.trim()
  if (v && !skipBaseModels.value.includes(v)) skipBaseModels.value = [...skipBaseModels.value, v]
  skipBasePick.value = ''
}

function removeSkipBase(name: string): void {
  skipBaseModels.value = skipBaseModels.value.filter((n) => n !== name)
}

function formatBytes(n?: number): string {
  if (!n || n <= 0) return ''
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB'
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
}

async function loadArchiveStatus(): Promise<void> {
  try {
    const st = await fetchMetadataArchiveStatus()
    archiveStatus.value = { isAvailable: st.isAvailable, isEnabled: st.isEnabled, sizeLabel: formatBytes(st.databaseSize) }
  } catch {
    archiveStatus.value = null
  }
}

async function refreshServerSettingsIntoStore(): Promise<void> {
  try {
    const fresh = await fetchSettings()
    if (fresh?.success && fresh.settings) ui.setSettings({ ...ui.settings, ...fresh.settings })
  } catch { /* best-effort */ }
}

async function onDownloadArchive(): Promise<void> {
  if (archiveBusy.value) return
  archiveBusy.value = true
  archiveStatusMsg.value = ''
  archiveProgressText.value = t('settings.metadataArchive.downloadingButton', {})
  try {
    await startMetadataArchiveDownload((m) => { archiveProgressText.value = m })
    archiveStatusMsg.value = t('settings.metadataArchive.downloadSuccess', {})
    archiveStatusOk.value = true
    await Promise.all([loadArchiveStatus(), refreshServerSettingsIntoStore()])
  } catch (e) {
    archiveStatusMsg.value = (e as Error)?.message || t('settings.metadataArchive.downloadError', {})
    archiveStatusOk.value = false
  } finally {
    archiveBusy.value = false
    archiveProgressText.value = ''
  }
}

async function onRemoveArchive(): Promise<void> {
  if (archiveBusy.value) return
  archiveBusy.value = true
  archiveStatusMsg.value = ''
  archiveStatusOk.value = true
  try {
    await removeMetadataArchive()
    archiveStatusMsg.value = t('settings.metadataArchive.removeSuccess', {})
    archiveStatusOk.value = true
    await Promise.all([loadArchiveStatus(), refreshServerSettingsIntoStore()])
  } catch (e) {
    archiveStatusMsg.value = (e as Error)?.message || t('settings.metadataArchive.removeError', {})
    archiveStatusOk.value = false
  } finally {
    archiveBusy.value = false
  }
}

type TplType = 'lora' | 'checkpoint' | 'embedding'
type PathTplType = TplType | 'workflow'
type RuleType = 'loras' | 'checkpoints' | 'unet' | 'embeddings'
interface MappingRow { from: string; to: string }
interface RootRuleRow { match_type: 'base_model' | 'tag'; matchText: string; root: string }
interface OrgBaseline {
  filename: Record<TplType, string>
  path: Record<PathTplType, string>
  mappingsJson: string
  priority: Record<TplType, string>
  rulesJsonByType: Record<RuleType, string>
}

const ORG_DICT_KEYS = [
  'download_filename_templates',
  'download_path_templates',
  'base_model_path_mappings',
  'priority_tags',
  'download_root_rules',
]

const FILENAME_PLACEHOLDERS = ['{model_name}', '{version_name}', '{base_model}', '{author}', '{first_tag}', '{hash_short}', '{original_name}']
const PATH_PLACEHOLDERS = ['{base_model}', '{author}', '{first_tag}', '{model_name}', '{version_name}']
const FILENAME_INVALID_RE = /[/\\<>:"|?*\x00-\x1f]/
const PATH_INVALID_RE = /[\\<>:"|?*\x00-\x1f]/

const PATH_PRESETS: { value: string; labelKey: string }[] = [
  { value: '', labelKey: 'settings.downloadPathTemplates.templateOptions.flatStructure' },
  { value: '{base_model}', labelKey: 'settings.downloadPathTemplates.templateOptions.byBaseModel' },
  { value: '{author}', labelKey: 'settings.downloadPathTemplates.templateOptions.byAuthor' },
  { value: '{first_tag}', labelKey: 'settings.downloadPathTemplates.templateOptions.byFirstTag' },
  { value: '{base_model}/{first_tag}', labelKey: 'settings.downloadPathTemplates.templateOptions.baseModelFirstTag' },
  { value: '{base_model}/{author}', labelKey: 'settings.downloadPathTemplates.templateOptions.baseModelAuthor' },
  { value: '{base_model}/{author}/{first_tag}', labelKey: 'settings.downloadPathTemplates.templateOptions.baseModelAuthorFirstTag' },
  { value: '{author}/{first_tag}', labelKey: 'settings.downloadPathTemplates.templateOptions.authorFirstTag' },
  { value: 'custom', labelKey: 'settings.downloadPathTemplates.templateOptions.customTemplate' },
]

const pathPresetOptions = computed(() => PATH_PRESETS.map((p) => ({ value: p.value, label: t(p.labelKey, {}) })))

const filenameTplDraft = reactive<Record<TplType, string>>({ lora: '', checkpoint: '', embedding: '' })
const pathTplDraft = reactive<Record<PathTplType, string>>({ lora: '', checkpoint: '', embedding: '', workflow: '' })
const filenameActiveType = ref<TplType>('lora')
const pathActiveType = ref<PathTplType>('lora')
const mappingRows = ref<MappingRow[]>([])
const ptDraft = reactive<Record<TplType, string>>({ lora: '', checkpoint: '', embedding: '' })
const ptActiveTab = ref<TplType>('lora')
const ptSuggestions = ref<string[]>([])
const rrDraft = reactive<Record<RuleType, RootRuleRow[]>>({ loras: [], checkpoints: [], unet: [], embeddings: [] })
const rrActiveType = ref<RuleType>('loras')
const baselineOrg = ref<OrgBaseline>(captureOrgBaseline())

const tplTypeTabs = computed(() => [
  { key: 'lora' as TplType, label: t('settings.downloadPathTemplates.modelTypes.lora', {}) },
  { key: 'checkpoint' as TplType, label: t('settings.downloadPathTemplates.modelTypes.checkpoint', {}) },
  { key: 'embedding' as TplType, label: t('settings.downloadPathTemplates.modelTypes.embedding', {}) },
])
const pathTplTabs = computed<{ key: PathTplType; label: string }[]>(() => [
  ...tplTypeTabs.value,
  ...(draft.enable_workflows ? [{ key: 'workflow' as PathTplType, label: t('settings.downloadPathTemplates.modelTypes.workflow', {}) }] : []),
])
function pathTypeLabel(type: PathTplType): string {
  return t(`settings.downloadPathTemplates.modelTypes.${type}`, {})
}

const ruleTypeTabs = computed(() => [
  { key: 'loras' as RuleType, label: t('settings.downloadPathTemplates.modelTypes.lora', {}) },
  { key: 'checkpoints' as RuleType, label: t('settings.downloadPathTemplates.modelTypes.checkpoint', {}) },
  { key: 'unet' as RuleType, label: 'Diffusion' },
  { key: 'embeddings' as RuleType, label: t('settings.downloadPathTemplates.modelTypes.embedding', {}) },
])

const ptSuggestionChips = computed(() => ptSuggestions.value.slice(0, 20))
const activeRootOptionsForRules = computed(() => rootOptions[rrActiveType.value] || [])

function readStrMap(raw: unknown): Record<string, string> {
  let obj: unknown = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { obj = {} }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v
  }
  return out
}

function splitCommaList(raw: string): string[] {
  return Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean)))
}

function serializeMappings(rows: MappingRow[]): string {
  const out: Record<string, string> = {}
  const keys: string[] = []
  for (const r of rows) {
    const k = r.from.trim()
    if (!k) continue
    out[k] = r.to.trim()
    if (!keys.includes(k)) keys.push(k)
  }
  keys.sort()
  const sorted: Record<string, string> = {}
  for (const k of keys) sorted[k] = out[k]
  return JSON.stringify(sorted)
}

function serializeRules(rows: RootRuleRow[]): string {
  return JSON.stringify(rows.map((r) => ({ match_type: r.match_type, match: splitCommaList(r.matchText), root: r.root.trim() })))
}

function captureOrgBaseline(): OrgBaseline {
  return {
    filename: { ...filenameTplDraft },
    path: { ...pathTplDraft },
    mappingsJson: serializeMappings(mappingRows.value),
    priority: { ...ptDraft },
    rulesJsonByType: {
      loras: serializeRules(rrDraft.loras),
      checkpoints: serializeRules(rrDraft.checkpoints),
      unet: serializeRules(rrDraft.unet),
      embeddings: serializeRules(rrDraft.embeddings),
    },
  }
}

function placeholderErrorFor(tpl: string, allowed: string[]): string {
  if (tpl.split('{').length !== tpl.split('}').length) return 'unbalanced { } braces'
  const found = tpl.match(/\{[^}]+\}/g) || []
  const bad = found.find((m) => !allowed.includes(m))
  if (bad) return `unknown placeholder ${bad}`
  return ''
}

function filenameTplErr(tpl: string): string {
  const t0 = tpl.trim()
  if (!t0) return ''
  if (FILENAME_INVALID_RE.test(t0)) return 'cannot contain / \\ < > : " | ? * characters'
  return placeholderErrorFor(t0, FILENAME_PLACEHOLDERS)
}

function pathTplErr(tpl: string): string {
  const t0 = tpl.trim()
  if (!t0) return ''
  if (PATH_INVALID_RE.test(t0)) return 'cannot contain < > : " | ? * or backslash characters'
  if (t0.startsWith('/') || t0.endsWith('/')) return 'cannot start or end with /'
  if (t0.includes('//')) return 'double slashes // are not allowed'
  if (t0.split('/').some((seg) => seg.trim() === '..' || seg.trim() === '' || seg.trim() === '.')) return 'cannot contain .. or empty path segments'
  return placeholderErrorFor(t0, PATH_PLACEHOLDERS)
}

function priorityTagErr(raw: string): string {
  const entries: string[] = []
  for (const line of raw.split('\n')) {
    for (const part of line.split(',')) {
      const s = part.trim()
      if (s) entries.push(s)
    }
  }
  const seen = new Set<string>()
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]
    if ((entry.match(/\(/g) || []).length !== (entry.match(/\)/g) || []).length) return `entry #${i + 1} has unbalanced parentheses`
    if (entry.includes('(') && !entry.endsWith(')')) return `entry #${i + 1} is missing a closing ')'`
    let canonical = entry
    const oi = entry.indexOf('(')
    if (oi !== -1) canonical = entry.endsWith(')') ? entry.slice(0, oi) : entry.replace(/[()]/g, '')
    canonical = canonical.trim()
    if (!canonical) return `entry #${i + 1} is missing a canonical tag name`
    const low = canonical.toLowerCase()
    if (seen.has(low)) return `duplicate tag "${canonical}"`
    seen.add(low)
  }
  return ''
}

function validFolderSegment(val: string): boolean {
  const v = val.trim()
  if (!v || v === '.' || v === '..') return false
  if (/[/\\<>:"|?*\x00-\x1f]/.test(v) || v.endsWith('.') || v.endsWith(' ')) return false
  return true
}

const filenameClientError = computed(() => {
  for (const tab of tplTypeTabs.value) {
    const err = filenameTplErr(filenameTplDraft[tab.key])
    if (err) return `${tab.label}: ${err}`
  }
  return ''
})

const pathClientError = computed(() => {
  for (const tab of pathTplTabs.value) {
    const err = pathTplErr(pathTplDraft[tab.key])
    if (err) return `${tab.label}: ${err}`
  }
  return ''
})

const priorityClientError = computed(() => {
  for (const tab of tplTypeTabs.value) {
    const err = priorityTagErr(ptDraft[tab.key])
    if (err) return `${tab.label}: ${err}`
  }
  return ''
})

const mappingClientError = computed(() => {
  const seen = new Set<string>()
  for (const row of mappingRows.value) {
    const k = row.from.trim()
    const v = row.to.trim()
    if (!k && !v) continue
    if (!k) return 'Every mapping needs a base model name (or remove the empty row)'
    if (seen.has(k.toLowerCase())) return `Duplicate base model mapping for "${k}"`
    seen.add(k.toLowerCase())
    if (!validFolderSegment(v)) return `"${v}" is not a valid single folder name (no / \\ or .. allowed)`
  }
  return ''
})

const rulesClientError = computed(() => {
  for (const rt of ruleTypeTabs.value) {
    const rows = rrDraft[rt.key]
    for (const r of rows) {
      if (!splitCommaList(r.matchText).length) return `${rt.label}: each rule needs at least one base model or tag to match (or remove the rule)`
      if (!r.root.trim()) return `${rt.label}: choose a target root folder for each rule`
      const opts = rootOptions[rt.key]
      if (opts.length > 0 && !opts.includes(r.root.trim())) return `${rt.label}: root "${r.root}" is not a configured root`
    }
  }
  return ''
})

const orgClientError = computed(() => filenameClientError.value || pathClientError.value || mappingClientError.value || priorityClientError.value || rulesClientError.value || '')

function pathPresetKeyFor(type: PathTplType): string {
  const cur = pathTplDraft[type].trim()
  const hit = PATH_PRESETS.find((p) => p.value !== 'custom' && p.value === cur)
  return hit ? hit.value : 'custom'
}

function onPathPresetChange(type: PathTplType, ev: Event): void {
  const v = (ev.target as HTMLSelectElement).value
  if (v !== 'custom') {
    pathTplDraft[type] = v
    pathActiveType.value = type
  } else {
    pathActiveType.value = type
  }
}

function insertTokenIntoInput(kind: 'filename' | 'path', token: string): void {
  const type = kind === 'filename' ? filenameActiveType.value : pathActiveType.value
  const targetId = kind === 'filename' ? `settings-field-filename_tpl_${String(type)}` : `settings-field-path_tpl_${String(type)}`
  const current = kind === 'filename' ? filenameTplDraft[type as TplType] : pathTplDraft[type as PathTplType]
  const inputEl = document.getElementById(targetId) as HTMLInputElement | null
  let nextVal = current + token
  let caret = nextVal.length
  if (inputEl && typeof inputEl.selectionStart === 'number') {
    const start = inputEl.selectionStart
    const end = inputEl.selectionEnd ?? start
    nextVal = current.slice(0, start) + token + current.slice(end)
    caret = start + token.length
  }
  if (kind === 'filename') filenameTplDraft[type as TplType] = nextVal
  else pathTplDraft[type as PathTplType] = nextVal
  void nextTick(() => {
    const el = document.getElementById(targetId) as HTMLInputElement | null
    if (el) {
      el.focus()
      try { el.setSelectionRange(caret, caret) } catch { /* ignore */ }
    }
  })
}

function addMappingRow(): void {
  mappingRows.value = [...mappingRows.value, { from: '', to: '' }]
}

function removeMappingRow(idx: number): void {
  mappingRows.value = mappingRows.value.filter((_, i) => i !== idx)
}

async function loadPtSuggestions(): Promise<void> {
  try {
    ptSuggestions.value = await fetchPriorityTagSuggestions()
  } catch {
    ptSuggestions.value = []
  }
}

function appendPrioritySuggestion(tag: string): void {
  const cur = ptDraft[ptActiveTab.value].trim()
  ptDraft[ptActiveTab.value] = cur ? `${cur}, ${tag}` : tag
}

function defaultRootForRule(type: RuleType): string {
  const opts = rootOptions[type] || []
  const settingKey = type === 'loras' ? 'default_lora_root' : type === 'checkpoints' ? 'default_checkpoint_root' : type === 'unet' ? 'default_unet_root' : 'default_embedding_root'
  const defVal = String(ui.settings[settingKey] || '').trim()
  if (defVal && opts.includes(defVal)) return defVal
  return opts[0] || ''
}

function addRootRule(matchType: 'base_model' | 'tag'): void {
  const t0 = rrActiveType.value
  rrDraft[t0] = [...rrDraft[t0], { match_type: matchType, matchText: '', root: defaultRootForRule(t0) }]
}

function removeRootRule(idx: number): void {
  const t0 = rrActiveType.value
  rrDraft[t0] = rrDraft[t0].filter((_, i) => i !== idx)
}

function moveRootRule(idx: number, dir: -1 | 1): void {
  const t0 = rrActiveType.value
  const arr = [...rrDraft[t0]]
  const j = idx + dir
  if (j < 0 || j >= arr.length) return
  const tmp = arr[idx]
  arr[idx] = arr[j]
  arr[j] = tmp
  rrDraft[t0] = arr
}

const rootsManagerOpen = ref(false)
const sidecarFeedback = ref<{ text: string; ok: boolean } | null>(null)
const sidecarMigrateOpen = ref(false)
const sidecarMigrateBusy = ref(false)
const sidecarDir = ref<SidecarMigrationPayload['direction']>('to_centralized')
const sidecarOldRoot = ref('')
const sidecarResult = ref<{ text: string; ok: boolean } | null>(null)
const sidecarMigrateCardEl = ref<HTMLElement | null>(null)
const sidecarMigrateCancelEl = ref<HTMLButtonElement | null>(null)

function closeSidecarMigrate(): void {
  if (sidecarMigrateBusy.value) return
  sidecarMigrateOpen.value = false
}

function openSidecarMigrate(): void {
  const savedMode = String(ui.settings.sidecar_storage_mode || 'alongside')
  sidecarDir.value = savedMode === 'alongside' ? 'to_centralized' : 'to_alongside'
  sidecarOldRoot.value = String(ui.settings['sidecar_storage_path'] || ui.settings['sidecar_storage_root'] || '')
  sidecarResult.value = null
  sidecarMigrateOpen.value = true
  void nextTick(() => sidecarMigrateCancelEl.value?.focus())
}

async function confirmSidecarMigrate(): Promise<void> {
  if (sidecarMigrateBusy.value) return
  if (sidecarDir.value === 'relocate_root' && !sidecarOldRoot.value.trim()) {
    sidecarResult.value = { text: t('webui.settings.sidecarOldRootLabel', {}) + ' required', ok: false }
    return
  }
  sidecarMigrateBusy.value = true
  sidecarResult.value = null
  try {
    const payload: SidecarMigrationPayload = { direction: sidecarDir.value, force: true }
    if (sidecarDir.value === 'relocate_root') payload.old_root = sidecarOldRoot.value.trim()
    const res = await migrateSidecars(payload)
    const summaryParams = {
      processed: Number(res.models_processed ?? 0),
      moved: Number(res.moved ?? 0),
      skipped: Number(res.skipped ?? 0),
      errors: Number(res.errors ?? res.error_count ?? 0),
    }
    sidecarResult.value = {
      text: t('webui.settings.sidecarMigrateResultSummary', summaryParams),
      ok: true,
    }
    await refreshServerSettingsIntoStore()
  } catch (e) {
    sidecarResult.value = { text: (e as Error)?.message || 'Migration failed', ok: false }
  } finally {
    sidecarMigrateBusy.value = false
  }
}

async function onOpenSidecarLocation(): Promise<void> {
  sidecarFeedback.value = null
  try {
    const res = await openSidecarLocation()
    if (res && res.success === false) sidecarFeedback.value = { text: res.error || t('settings.sidecarStorage.openLocationFailed', {}), ok: false }
  } catch (e) {
    sidecarFeedback.value = { text: (e as Error)?.message || t('settings.sidecarStorage.openLocationFailed', {}), ok: false }
  }
}

function onRootsManagerSaved(_key: string, _value: Record<string, string[]>): void {
  void loadDefaultRootOptions()
}

function parseLines(text: string): string[] {
  const parts = text.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean)
  return Array.from(new Set(parts))
}

function listToLines(val: unknown): string {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean).join('\n')
  if (typeof val === 'string') return parseLines(val).join('\n')
  return ''
}

function readS2WMap(raw: unknown): { node_classes: unknown; title_patterns: unknown } {
  const parseObj = (v: unknown): Record<string, unknown> | null => {
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
    if (typeof v === 'string') {
      try {
        const p = JSON.parse(v) as unknown
        if (p && typeof p === 'object' && !Array.isArray(p)) return p as Record<string, unknown>
      } catch { return null }
    }
    return null
  }
  const m = parseObj(raw)
  return { node_classes: m?.node_classes ?? [], title_patterns: m?.title_patterns ?? [] }
}

function buildPayload(): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const key of NON_SECRET_FIELDS) {
    if (draftFieldChanged(key)) patch[key] = draftPayloadValue(key)
  }
  if ('backup_retention_count' in patch) {
    const parsed = Number.parseInt(String(patch.backup_retention_count), 10)
    patch.backup_retention_count = Number.isFinite(parsed) ? Math.max(1, parsed) : 5
  }
  for (const key of SECRET_FIELDS) {
    const val = secretDraft[key].trim()
    if (val) patch[key] = val
  }
  if (proxyPasswordCleared.value) {
    patch.proxy_password = '__DELETE__'
  } else if (secretDraft.proxy_password.trim()) {
    patch.proxy_password = secretDraft.proxy_password.trim()
  }
  if (s2wClassesText.value !== baselineS2W.value.classes || s2wTitlesText.value !== baselineS2W.value.titles) {
    patch.send_to_workflow_exclusions = {
      node_classes: parseLines(s2wClassesText.value),
      title_patterns: parseLines(s2wTitlesText.value),
    }
  }
  if (parseLines(metadataSkipText.value).join('\n') !== baselineMetadataSkip.value) {
    patch.metadata_refresh_skip_paths = parseLines(metadataSkipText.value)
  }
  if (parseLines(autoOrgExclText.value).join('\n') !== baselineAutoOrgExcl.value) {
    patch.auto_organize_exclusions = parseLines(autoOrgExclText.value)
  }
  if ([...skipBaseModels.value].sort().join('\u0001') !== [...baselineSkipBaseModels.value].sort().join('\u0001')) {
    patch.download_skip_base_models = [...skipBaseModels.value]
  }
  const fmBase = readStrMap(ui.settings.download_filename_templates)
  const pmBase = readStrMap(ui.settings.download_path_templates)
  if (filenameTplDraft.lora !== baselineOrg.value.filename.lora || filenameTplDraft.checkpoint !== baselineOrg.value.filename.checkpoint || filenameTplDraft.embedding !== baselineOrg.value.filename.embedding) {
    patch.download_filename_templates = {
      ...fmBase,
      lora: filenameTplDraft.lora.trim(),
      checkpoint: filenameTplDraft.checkpoint.trim(),
      embedding: filenameTplDraft.embedding.trim(),
    }
  }
  if (PATH_TPL_TYPES.some((type) => pathTplDraft[type] !== baselineOrg.value.path[type])) {
    const pathPatch: Record<string, string> = {
      ...pmBase,
      lora: pathTplDraft.lora.trim(),
      checkpoint: pathTplDraft.checkpoint.trim(),
      embedding: pathTplDraft.embedding.trim(),
    }
    if (pathTplDraft.workflow !== baselineOrg.value.path.workflow) {
      pathPatch.workflow = pathTplDraft.workflow.trim()
    }
    patch.download_path_templates = pathPatch
  }
  if (serializeOtherSubTypes() !== baselineOtherSubTypes.value) {
    patch.enabled_other_sub_types = [...enabledOtherSubTypes.value]
  }
  if (serializeOtherRoots() !== baselineOtherRoots.value) {
    patch.default_other_roots = otherRootsSnapshot()
  }
  if (serializeMappings(mappingRows.value) !== baselineOrg.value.mappingsJson) {
    const mOut: Record<string, string> = {}
    for (const r of mappingRows.value) {
      if (r.from.trim()) mOut[r.from.trim()] = r.to.trim()
    }
    patch.base_model_path_mappings = mOut
  }
  if (ptDraft.lora !== baselineOrg.value.priority.lora || ptDraft.checkpoint !== baselineOrg.value.priority.checkpoint || ptDraft.embedding !== baselineOrg.value.priority.embedding) {
    patch.priority_tags = {
      ...readStrMap(ui.settings.priority_tags),
      lora: ptDraft.lora.trim(),
      checkpoint: ptDraft.checkpoint.trim(),
      embedding: ptDraft.embedding.trim(),
    }
  }
  const buildRules = (rows: RootRuleRow[]) => rows.map((r) => ({
    match_type: r.match_type,
    match: splitCommaList(r.matchText),
    root: r.root.trim(),
  }))
  const rrChanged = (['loras', 'checkpoints', 'unet', 'embeddings'] as RuleType[]).some((rt) => serializeRules(rrDraft[rt]) !== baselineOrg.value.rulesJsonByType[rt])
  if (rrChanged) {
    patch.download_root_rules = {
      loras: buildRules(rrDraft.loras),
      checkpoints: buildRules(rrDraft.checkpoints),
      unet: buildRules(rrDraft.unet),
      embeddings: buildRules(rrDraft.embeddings),
    }
  }
  return patch
}

async function loadBackupStatus(): Promise<void> {
  try {
    const res = await fetchBackupStatus()
    const st = res?.status
    if (st && typeof st.snapshotCount === 'number') backupSnapshotCount.value = st.snapshotCount
    else if (Array.isArray(res?.snapshots)) backupSnapshotCount.value = res.snapshots.length
  } catch {
    backupSnapshotCount.value = null
  }
}

async function onExportBackup(): Promise<void> {
  if (backupBusy.value) return
  backupBusy.value = true
  backupFeedback.value = null
  try {
    await exportBackupZip()
    backupFeedback.value = { text: t('settings.backup.exportSuccess', {}), ok: true }
  } catch (e) {
    backupFeedback.value = { text: (e as Error)?.message || 'Export failed', ok: false }
  } finally {
    backupBusy.value = false
  }
}

function onBackupFilePicked(event: Event): void {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (input) input.value = ''
  if (!file) return
  pendingBackupFile.value = file
  backupImportConfirmOpen.value = true
  void nextTick(() => backupImportCancelEl.value?.focus())
}

function closeBackupImportConfirm(): void {
  if (backupBusy.value) return
  backupImportConfirmOpen.value = false
  pendingBackupFile.value = null
}

async function confirmImportBackup(): Promise<void> {
  const file = pendingBackupFile.value
  if (!file || backupBusy.value) return
  backupBusy.value = true
  backupFeedback.value = null
  try {
    await importBackupZip(file)
    backupImportConfirmOpen.value = false
    pendingBackupFile.value = null
    backupFeedback.value = { text: t('webui.settings.backupRestoredRestart', {}), ok: true }
    void loadBackupStatus()
  } catch (e) {
    backupImportConfirmOpen.value = false
    pendingBackupFile.value = null
    backupFeedback.value = { text: (e as Error)?.message || t('settings.backup.importButton', {}), ok: false }
  } finally {
    backupBusy.value = false
  }
}

async function onOpenBackupLocation(): Promise<void> {
  if (backupBusy.value) return
  backupBusy.value = true
  try {
    const res = await openBackupLocation()
    if (res && res.success === false) backupFeedback.value = { text: res.error || 'Open failed', ok: false }
  } catch (e) {
    backupFeedback.value = { text: (e as Error)?.message || 'Open failed', ok: false }
  } finally {
    backupBusy.value = false
  }
}

async function onSave(): Promise<void> {
  if (orgClientError.value) { saveError.value = orgClientError.value; return }
  if (!isDirty.value || saving.value) return
  const payload = buildPayload()
  saving.value = true
  saveError.value = ''
  failedKeys.value = []
  try {
    await saveAppSettings(payload)
    const storePatch: Record<string, unknown> = {}
    for (const key of NON_SECRET_FIELDS) {
      if (key in payload) storePatch[key] = payload[key]
    }
    if ('civitai_api_key' in payload) storePatch.civitai_api_key_set = true
    if ('huggingface_api_key' in payload) storePatch.huggingface_api_key_set = true
    if ('llm_api_key' in payload) storePatch.llm_api_key_set = true
    if ('proxy_password' in payload) storePatch.proxy_password_set = payload.proxy_password !== '__DELETE__'
    if ('send_to_workflow_exclusions' in payload) storePatch.send_to_workflow_exclusions = payload.send_to_workflow_exclusions
    for (const k of ['metadata_refresh_skip_paths', 'auto_organize_exclusions', 'download_skip_base_models']) {
      if (k in payload) storePatch[k] = payload[k]
    }
    for (const k of ORG_DICT_KEYS) {
      if (k in payload) storePatch[k] = payload[k]
    }
    ui.setSettings({ ...ui.settings, ...storePatch })
    if ('language' in payload) {
      await loadI18n(String(payload.language))
    }
    try {
      const fresh = await fetchSettings()
      if (fresh?.success && fresh.settings) ui.setSettings({ ...ui.settings, ...fresh.settings })
    } catch {
      // Best-effort refresh; local merged settings already applied.
    }
    saving.value = false
    syncDraft()
    emit('close')
  } catch (error) {
    failedKeys.value = Object.keys(payload)
    saveError.value = (error as Error)?.message || t('webui.settings.saveFailed', {})
    saving.value = false
    if ('example_images_path' in payload) activeSection.value = 'library'
  }
}

async function onOpenSettingsLocation(): Promise<void> {
  saveError.value = ''
  railLocationFeedback.value = ''
  if (railLocationTimer) clearTimeout(railLocationTimer)
  try {
    const res = await openSettingsLocation()
    const path = res?.path || settingsFilePath.value
    let copied = false
    if (res?.success !== false && path) {
      try {
        await copyText(path)
        copied = true
      } catch {
        // Clipboard permission denied: path is shown inline as fallback.
      }
    }
    if (res && res.success === false) {
      railLocationError.value = true
      railLocationFeedback.value = res.error || t('settings.openSettingsFileLocation.failed', {})
    } else if (path) {
      railLocationError.value = !copied
      railLocationFeedback.value = copied
        ? t('webui.recipes.pathCopiedToast', {})
        : t('settings.openSettingsFileLocation.clipboardFallback', { path })
    }
  } catch (error) {
    railLocationError.value = true
    railLocationFeedback.value = (error as Error)?.message || t('settings.openSettingsFileLocation.failed', {})
  }
  if (railLocationFeedback.value) {
    railLocationTimer = setTimeout(() => { railLocationFeedback.value = '' }, 6000)
  }
}

async function copyEnvironmentInfo(): Promise<void> {
  if (envCopyTimer) clearTimeout(envCopyTimer)
  envCopyError.value = false
  // Keep the copied block in English (matching the classic panel) for issue reports.
  const values: Record<string, string> = {
    app: appVersion.value || envInfo.value?.app_version || '',
    comfyui: envInfo.value?.comfyui_version || '',
    frontend: envInfo.value?.frontend_version || '',
    python: envInfo.value?.python_version || '',
    os: envInfo.value?.platform || '',
    browser: typeof navigator !== 'undefined' ? navigator.userAgent : '',
  }
  const labels: Record<string, string> = {
    app: 'LoRA Manager',
    comfyui: 'ComfyUI',
    frontend: 'ComfyUI Frontend',
    python: 'Python',
    os: 'OS',
    browser: 'Browser',
  }
  const lines = ['**Environment**']
  for (const key of Object.keys(labels)) {
    lines.push(`- ${labels[key]}: ${values[key] || 'Unavailable'}`)
  }
  try {
    await copyText(lines.join('\n'))
    copiedEnv.value = true
    envCopyTimer = setTimeout(() => { copiedEnv.value = false }, 2000)
  } catch {
    copiedEnv.value = false
    envCopyError.value = true
    envCopyTimer = setTimeout(() => { envCopyError.value = false }, 4000)
  }
}

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function newProfileId(name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '')
  const base = slug || 'provider'
  const existing = new Set(llmProfiles.value.map((p) => p.id))
  if (editingProfileId.value) existing.delete(editingProfileId.value)
  let candidate = base
  let suffix = 2
  while (existing.has(candidate)) {
    candidate = `${base.slice(0, 36)}-${suffix}`
    suffix += 1
  }
  return candidate
}

function openProfileForm(profile?: LlmProviderProfile): void {
  editingProfileId.value = profile ? profile.id : ''
  profileForm.id = profile ? profile.id : ''
  profileForm.name = profile ? profile.name : ''
  profileForm.api_base = profile ? profile.api_base : ''
  profileForm.model_list_url = profile ? profile.model_list_url : ''
  profileForm.model_list_auth = profile ? profile.model_list_auth : false
  profileError.value = ''
  profileFormOpen.value = true
}

function closeProfileForm(): void {
  profileFormOpen.value = false
  profileError.value = ''
  editingProfileId.value = ''
}

async function saveProfiles(next: LlmProviderProfile[], extra: Record<string, unknown> = {}): Promise<boolean> {
  const patch: Record<string, unknown> = { llm_provider_profiles: next, ...extra }
  try {
    await saveAppSettings(patch)
  } catch (e) {
    profileError.value = (e as Error)?.message || t('webui.settings.saveFailed', {})
    return false
  }
  ui.setSettings({ ...ui.settings, ...patch })
  return true
}

async function saveProfile(): Promise<void> {
  const name = profileForm.name.trim()
  const apiBase = profileForm.api_base.trim().replace(/\/+$/, '')
  const modelListUrl = profileForm.model_list_url.trim()
  if (!name || !isValidHttpUrl(apiBase)) {
    profileError.value = t('settings.aiProvider.profiles.invalid', {})
    return
  }
  if (modelListUrl && !isValidHttpUrl(modelListUrl)) {
    profileError.value = t('settings.aiProvider.profiles.invalidModelListUrl', {})
    return
  }
  const previous = editingProfileId.value
    ? llmProfiles.value.find((p) => p.id === editingProfileId.value)
    : undefined
  const entry: LlmProviderProfile = {
    id: editingProfileId.value || newProfileId(name),
    name,
    api_base: apiBase,
    model_list_url: modelListUrl,
    model_list_auth: profileForm.model_list_auth,
  }
  const next = llmProfiles.value.map((p) => ({ ...p }))
  const index = next.findIndex((p) => p.id === editingProfileId.value)
  if (index >= 0) next[index] = entry
  else next.push(entry)
  if (!(await saveProfiles(next))) return
  const providerId = `profile:${entry.id}`
  if (previous && draft.llm_provider === providerId && draft.llm_api_base === previous.api_base) {
    draft.llm_api_base = entry.api_base
  }
  closeProfileForm()
}

async function deleteProfile(profileId: string): Promise<void> {
  const next = llmProfiles.value.filter((p) => p.id !== profileId).map((p) => ({ ...p }))
  const providerId = `profile:${profileId}`
  const wasSavedProvider = String(ui.settings.llm_provider || '') === providerId
  const extra = wasSavedProvider ? { llm_provider: 'custom' } : {}
  if (!(await saveProfiles(next, extra))) return
  if (editingProfileId.value === profileId) closeProfileForm()
  if (draft.llm_provider === providerId) {
    draft.llm_provider = 'custom'
    modelOptions.value = []
    void loadModelsForProvider()
  }
}

function onProviderChange(): void {
  const p = llmProviderOptions.value.find((item) => item.id === draft.llm_provider)
  draft.llm_api_base = p ? p.defaultBase : ''
  modelOptions.value = []
  void loadModelsForProvider()
}

async function loadModelsForProvider(): Promise<void> {
  const seq = ++modelSeq
  const provider = String(draft.llm_provider || '')
  if (!provider) return
  try {
    const res = await fetchLlmModels(provider, String(draft.llm_api_base || ''))
    if (seq === modelSeq && Array.isArray(res?.models)) modelOptions.value = res.models
  } catch {
    if (seq === modelSeq) modelOptions.value = []
  }
}

function goToField(entry: IndexedField): void {
  ensureAdvancedVisible(entry.section, entry.fieldId)
  activeSection.value = entry.section
  searchQuery.value = ''
  searchOpen.value = false
  focusField(entry.fieldId)
}

function onSearchEnter(): void {
  if (searchResults.value.length) goToField(searchResults.value[0])
}

function fieldRingClass(fieldId: string): string {
  return highlightedField.value === fieldId ? 'ring-2 ring-accent' : ''
}

function ensureVersionLoaded(): void {
  if (versionLoaded) return
  versionLoaded = true
  void fetchVersionInfo()
    .then((res) => {
      if (res?.version) appVersion.value = res.version
    })
    .catch(() => {})
}

function ensureEnvLoaded(): void {
  if (envLoaded || envLoading.value) return
  envLoading.value = true
  fetchEnvironmentInfo()
    .then((res) => {
      envInfo.value = res || {}
      envLoaded = true
    })
    .catch(() => {
      envInfo.value = null
    })
    .finally(() => {
      envLoading.value = false
    })
}

watch(
  () => activeSection.value,
  (sec) => {
    if (sec === 'about') { ensureVersionLoaded(); ensureEnvLoaded() }
    if (sec === 'library') { void loadDefaultRootOptions(); void loadOtherRoots(); void loadArchiveStatus() }
    if (sec === 'general') void loadBackupStatus()
    if (sec === 'organization') { void loadBaseModelOptions(); void loadDefaultRootOptions(); void loadPtSuggestions() }
    comfyFeedback.value = null
  },
)

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      syncDraft()
      resetAdvancedOpen()
      applyNavRequest()
      if (activeSection.value === 'library') { void loadDefaultRootOptions(); void loadOtherRoots(); void loadArchiveStatus() }
      if (activeSection.value === 'general') void loadBackupStatus()
      if (activeSection.value === 'organization') { void loadBaseModelOptions(); void loadDefaultRootOptions(); void loadPtSuggestions() }
      void loadModelsForProvider()
      ensureVersionLoaded()
      if (activeSection.value === 'about') ensureEnvLoaded()
    } else if (wasOpen) {
      void nextTick(() =>
        document.querySelector<HTMLElement>('[data-testid="header-settings-trigger"]')?.focus(),
      )
    }
  },
  { immediate: true },
)

watch(
  () => ui.settingsNavRequest.seq,
  (seq, prev) => {
    if (props.open && seq !== prev) applyNavRequest()
  },
)

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (highlightTimer) clearTimeout(highlightTimer)
  if (envCopyTimer) clearTimeout(envCopyTimer)
  if (railLocationTimer) clearTimeout(railLocationTimer)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[200] grid place-items-center bg-[var(--lm-overlay)] backdrop-blur-[2px] p-3 sm:p-6"
      data-testid="app-settings-backdrop"
      @pointerdown.self="requestClose"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('common.actions.settings', {})"
        class="relative flex h-[min(780px,calc(100vh-48px))] w-[min(1160px,calc(100vw-48px))] flex-col overflow-hidden rounded-[20px] border border-line-strong bg-[var(--lm-sheet)] text-ink shadow-[0_34px_96px_rgba(0,0,0,0.52)] max-[959px]:h-[calc(100vh-24px)] max-[959px]:w-[calc(100vw-16px)]"
        data-testid="app-settings-dialog"
      >
        <!-- Top bar -->
        <div class="flex h-[68px] shrink-0 items-center gap-4 border-b border-line bg-surface px-5 max-[959px]:h-[60px] max-[959px]:px-3">
          <div class="flex shrink-0 items-center gap-3">
            <span class="grid size-9 place-items-center rounded-[11px] border border-accent-border bg-accent-soft text-accent" aria-hidden="true">
              <SlidersHorizontal :size="16" :stroke-width="1.8" />
            </span>
            <h2 class="hidden lm-t-dialog font-semibold tracking-[-0.02em] text-ink-strong sm:block">{{ t('common.actions.settings', {}) }}</h2>
          </div>

          <div class="relative mx-auto w-full max-w-[360px]">
            <Search :size="14" :stroke-width="1.8" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
            <input
              ref="searchInputEl"
              v-model="searchQuery"
              type="text"
              autocomplete="off"
              :placeholder="t('settings.search.placeholder', {})"
              :aria-label="t('settings.search.placeholder', {})"
              data-testid="settings-search"
              class="h-[38px] w-full rounded-[10px] border border-line-strong bg-[var(--lm-input)] pl-9 pr-3 lm-t-base text-ink outline-none placeholder:text-subtle focus:border-accent"
              @focus="searchOpen = true"
              @input="searchOpen = true"
              @keydown.enter.prevent="onSearchEnter"
            />
            <div
              v-if="searchResultsOpen"
              class="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-line-strong bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]"
              data-testid="settings-search-results"
            >
              <button
                v-for="item in searchResults"
                :key="item.fieldId"
                type="button"
                class="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left lm-t-base text-ink hover:bg-hover"
                :data-testid="`settings-search-result-${item.fieldId}`"
                @click="goToField(item)"
              >
                <span class="truncate">{{ item.label }}</span>
                <span class="shrink-0 lm-t-label text-subtle">{{ navSections.find((s) => s.id === item.section)?.label }}</span>
              </button>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              class="grid size-[38px] place-items-center rounded-[10px] text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
              :aria-label="t('common.actions.close', {})"
              :disabled="saving"
              data-testid="app-settings-close"
              @click="requestClose"
            >
              <X :size="16" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div class="flex min-h-0 flex-1 flex-col overflow-hidden min-[960px]:flex-row">
          <!-- Left sidebar: nav + bottom version/update and config folder row -->
          <aside class="flex shrink-0 flex-col border-b border-line bg-[var(--lm-rail)] min-[960px]:w-[224px] min-[960px]:border-b-0 min-[960px]:border-r" data-testid="settings-sidebar">
            <nav
              :aria-label="t('webui.settings.sectionsAria', {})"
              data-testid="settings-nav"
              class="flex min-w-0 flex-1 flex-row flex-wrap gap-1 p-2.5 min-[960px]:flex-col min-[960px]:flex-nowrap min-[960px]:p-3.5"
            >
              <button
                  v-for="sec in navSections"
                  :key="sec.id"
                  type="button"
                  :data-testid="`settings-nav-${sec.id}`"
                  :aria-current="activeSection === sec.id ? 'page' : undefined"
                  class="relative flex min-h-[40px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[10px] border px-3 text-left lm-t-base transition-colors min-[960px]:min-h-[42px] min-[960px]:w-full"
                  :class="activeSection === sec.id
                    ? 'border-transparent bg-accent-soft font-semibold text-accent min-[960px]:border-accent-border'
                    : 'border-transparent font-medium text-muted hover:bg-hover hover:text-ink'"
                  @click="activeSection = sec.id"
                >
                  <span v-if="activeSection === sec.id" class="hidden absolute -left-[15px] top-2.5 bottom-2.5 w-[3px] rounded-r bg-accent min-[960px]:block" aria-hidden="true" />
                  <component :is="sec.icon" :size="16" :stroke-width="1.8" class="hidden shrink-0 min-[960px]:block" aria-hidden="true" />
                  <span class="whitespace-nowrap">{{ sec.label }}</span>
              </button>
            </nav>

            <div class="mt-auto mx-4 mb-3 hidden flex-col gap-1.5 border-t border-line pt-3 pb-1 min-[960px]:flex">
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="flex min-h-[32px] min-w-0 flex-1 items-center justify-between gap-2 rounded-[8px] border border-line bg-surface px-2.5 text-left font-mono lm-t-label text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  :title="t('update.title', {})"
                  data-testid="settings-rail-updates"
                  @click="appUpdate.openDialog()"
                >
                  <span class="sr-only">{{ t('update.title', {}) }}</span>
                  <span v-if="shortAppVersion" data-testid="settings-rail-version">{{ shortAppVersion }}</span>
                  <span v-else class="font-sans">LoRA Manager</span>
                  <RefreshCw :size="12" :stroke-width="2" class="shrink-0 text-subtle" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="grid size-[32px] shrink-0 place-items-center rounded-[8px] border border-line bg-surface text-muted transition-colors hover:bg-hover hover:text-ink"
                  :title="settingsLocationTitle"
                  :aria-label="t('settings.openSettingsFileLocation.label', {})"
                  data-testid="settings-rail-location"
                  @click="onOpenSettingsLocation"
                >
                  <FolderOpen :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>
              <p
                v-if="railLocationFeedback"
                class="break-all lm-t-micro leading-snug"
                :class="railLocationError ? 'text-danger' : 'text-success'"
                data-testid="settings-rail-location-feedback"
              >{{ railLocationFeedback }}</p>
            </div>
          </aside>

          <!-- Main scrollable content -->
          <div data-testid="settings-main" class="min-h-0 flex-1 overflow-y-auto px-[30px] py-5 [scrollbar-gutter:stable] max-[959px]:px-4 max-[959px]:py-4">
            <!-- General -->
            <section v-if="activeSection === 'general'" data-testid="settings-panel-general">
              <h3 class="mb-3 lm-t-detail font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.general', {}) }}</h3>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('webui.settings.cardInterfaceLanguage', {}) }}</div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 px-[18px] py-1.5">
                  <label for="settings-field-language" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('common.language.select', {}) }}</label>
                  <div class="relative w-[280px] shrink-0 max-w-full">
                    <select
                      id="settings-field-language"
                      v-model="draft.language"
                      data-testid="settings-field-language"
                      class="w-full appearance-none pr-9"
                      :class="[inputCls, fieldRingClass('language')]"
                    >
                      <option v-for="loc in AVAILABLE_LOCALES" :key="loc.code" :value="loc.code">{{ loc.nativeName }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
              </div>

              <div
                id="settings-field-webui_ui_mode"
                tabindex="-1"
                class="mb-3 rounded-[14px] border border-line bg-surface outline-none"
                :class="fieldRingClass('webui_ui_mode')"
                data-testid="settings-ui-mode-card"
              >
                <div class="flex min-h-[52px] items-center justify-between gap-4 px-[18px] py-2.5">
                  <div class="flex flex-wrap items-center gap-1.5" :title="t('settings.webuiUiMode.help', {})">
                    <span class="lm-t-base font-medium text-ink">{{ t('webui.settings.uiModeNext', {}) }}</span>
                    <span class="inline-flex items-center rounded-[4px] bg-accent-soft px-1.5 py-0.5 lm-t-micro font-semibold leading-none text-accent">
                      {{ t('webui.settings.uiModeBeta', {}) }}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="'true'"
                    :aria-label="t('webui.settings.uiModeNext', {})"
                    :title="t('settings.webuiUiMode.help', {})"
                    :aria-busy="uiModeSwitching ? 'true' : 'false'"
                    :disabled="uiModeSwitching || saving"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border border-accent bg-accent transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
                    data-testid="settings-ui-mode-switch"
                    @click="onSwitchToClassicUi"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 translate-x-4 rounded-full bg-accent-ink shadow-sm transition-transform duration-150" />
                  </button>
                </div>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('webui.settings.cardApiKeys', {}) }}</div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 border-b border-line px-[18px] py-1.5">
                  <div class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.civitaiApiKey', {}) }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2.5">
                    <div class="relative flex-1">
                      <input
                        id="settings-field-civitai_api_key"
                        v-model="secretDraft.civitai_api_key"
                        :type="showCivitai ? 'text' : 'password'"
                        autocomplete="off"
                        :placeholder="t('settings.civitaiApiKeyPlaceholder', {})"
                        data-testid="settings-field-civitai_api_key"
                        class="w-full pr-10 font-mono lm-t-label placeholder:font-sans placeholder:text-subtle"
                        :class="[inputCls, fieldRingClass('civitai_api_key')]"
                      />
                      <button
                        type="button"
                        class="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-subtle hover:bg-hover hover:text-ink"
                        :aria-label="showCivitai ? 'Hide API key' : 'Show API key'"
                        data-testid="settings-eye-civitai"
                        @click="showCivitai = !showCivitai"
                      >
                        <component :is="showCivitai ? EyeOff : Eye" :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                    <span v-if="ui.settings.civitai_api_key_set && !secretDraft.civitai_api_key" class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-success/12 px-2.5 lm-t-label font-medium text-success">{{ t('settings.civitaiApiKeyConfigured', {}) }}</span>
                  </div>
                </div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 px-[18px] py-1.5">
                  <div class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.huggingfaceApiKey', {}) }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2.5">
                    <div class="relative flex-1">
                      <input
                        id="settings-field-huggingface_api_key"
                        v-model="secretDraft.huggingface_api_key"
                        :type="showHf ? 'text' : 'password'"
                        autocomplete="off"
                        :placeholder="t('settings.huggingfaceApiKeyPlaceholder', {})"
                        data-testid="settings-field-huggingface_api_key"
                        class="w-full pr-10 font-mono lm-t-label placeholder:font-sans placeholder:text-subtle"
                        :class="[inputCls, fieldRingClass('huggingface_api_key')]"
                      />
                      <button
                        type="button"
                        class="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-subtle hover:bg-hover hover:text-ink"
                        :aria-label="showHf ? 'Hide token' : 'Show token'"
                        data-testid="settings-eye-hf"
                        @click="showHf = !showHf"
                      >
                        <component :is="showHf ? EyeOff : Eye" :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                    <span v-if="ui.settings.huggingface_api_key_set && !secretDraft.huggingface_api_key" class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-success/12 px-2.5 lm-t-label font-medium text-success">{{ t('settings.huggingfaceApiKeyConfigured', {}) }}</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                class="mt-1 flex min-h-[42px] w-full items-center justify-between gap-3 rounded-[10px] px-1 text-left lm-t-label font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
                :aria-expanded="advancedOpen.general ? 'true' : 'false'"
                aria-controls="settings-advanced-panel-general"
                data-testid="settings-advanced-toggle-general"
                @click="toggleAdvanced('general')"
              >
                <span class="inline-flex items-center gap-1.5">
                  <ChevronRight :size="14" :stroke-width="1.8" class="transition-transform" :class="advancedOpen.general ? 'rotate-90' : ''" aria-hidden="true" />
                  <span>{{ t('webui.settings.advancedSettings', {}) }}</span>
                </span>
                <span class="shrink-0 lm-t-label font-normal text-subtle">{{ t('webui.settings.advancedOptionsCount', { count: ADVANCED_OPTION_COUNTS.general }) }}</span>
              </button>
              <div v-if="advancedOpen.general" id="settings-advanced-panel-general" data-testid="settings-advanced-panel-general" class="mt-2">
              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-ai-provider-block">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.aiProvider.title', {}) }}</div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 border-b border-line px-[18px] py-1.5">
                  <label for="settings-field-llm_provider" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.provider', {}) }}</label>
                  <div class="relative w-[280px] shrink-0 max-w-full">
                    <select
                      id="settings-field-llm_provider"
                      v-model="draft.llm_provider"
                      data-testid="settings-field-llm_provider"
                      class="w-full appearance-none pr-9"
                      :class="[inputCls, fieldRingClass('llm_provider')]"
                      @change="onProviderChange"
                    >
                      <option v-for="p in llmProviderOptions" :key="p.id" :value="p.id">{{ p.label }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 border-b border-line px-[18px] py-1.5">
                  <div class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.model', {}) }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2.5">
                    <input
                      id="settings-field-llm_model"
                      v-model="draft.llm_model"
                      type="text"
                      list="settings-llm-model-list"
                      autocomplete="off"
                      :placeholder="t('settings.aiProvider.modelPlaceholder', {})"
                      data-testid="settings-field-llm_model"
                      class="w-full"
                      :class="[inputMonoCls, fieldRingClass('llm_model')]"
                    />
                    <datalist id="settings-llm-model-list">
                      <option v-for="m in modelOptions" :key="m" :value="m" />
                    </datalist>
                  </div>
                </div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 border-b border-line px-[18px] py-1.5">
                  <div class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.apiKey', {}) }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2.5">
                    <div class="relative flex-1">
                      <input
                        id="settings-field-llm_api_key"
                        v-model="secretDraft.llm_api_key"
                        :type="showLlmKey ? 'text' : 'password'"
                        autocomplete="off"
                        :placeholder="t('settings.aiProvider.apiKeyPlaceholder', {})"
                        data-testid="settings-field-llm_api_key"
                        class="w-full pr-10"
                        :class="[inputMonoCls, fieldRingClass('llm_api_key')]"
                      />
                      <button
                        type="button"
                        class="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-subtle hover:bg-hover hover:text-ink"
                        :aria-label="showLlmKey ? 'Hide API key' : 'Show API key'"
                        data-testid="settings-eye-llm"
                        @click="showLlmKey = !showLlmKey"
                      >
                        <component :is="showLlmKey ? EyeOff : Eye" :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                    <span v-if="ui.settings.llm_api_key_set && !secretDraft.llm_api_key" class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-success/12 px-2.5 lm-t-label font-medium text-success">{{ t('settings.aiProvider.apiKeyConfigured', {}) }}</span>
                  </div>
                </div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 px-[18px] py-1.5">
                  <label for="settings-field-llm_api_base" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.apiBase', {}) }}</label>
                  <div class="flex min-w-[240px] flex-1 items-center">
                    <input
                      id="settings-field-llm_api_base"
                      v-model="draft.llm_api_base"
                      type="text"
                      autocomplete="off"
                      :placeholder="t('settings.aiProvider.apiBasePlaceholder', {})"
                      data-testid="settings-field-llm_api_base"
                      class="w-full"
                      :class="[inputMonoCls, fieldRingClass('llm_api_base')]"
                    />
                  </div>
                </div>
              </div>

              <!-- Saved provider presets: user-defined OpenAI-compatible endpoints -->
              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-llm-profiles">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-[18px] py-2">
                  <span class="lm-t-base font-semibold text-ink-soft" :title="t('settings.aiProvider.profiles.help', {})">{{ t('settings.aiProvider.profiles.title', {}) }}</span>
                  <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink hover:bg-hover" data-testid="settings-llm-profile-add" @click="openProfileForm()">+ {{ t('settings.aiProvider.profiles.add', {}) }}</button>
                </div>
                <div id="settings-field-llm_provider_profiles" tabindex="-1" :class="fieldRingClass('llm_provider_profiles')" class="outline-none">
                  <div v-if="!llmProfiles.length" class="px-[18px] py-3 lm-t-label text-subtle">{{ t('settings.aiProvider.profiles.empty', {}) }}</div>
                  <div v-for="profile in llmProfiles" :key="profile.id" class="flex flex-wrap items-center gap-2.5 border-b border-line px-[18px] py-2" :data-testid="`settings-llm-profile-row-${profile.id}`">
                    <div class="min-w-0 flex-1">
                      <div class="lm-t-base font-medium text-ink">{{ profile.name }}</div>
                      <div class="truncate font-mono lm-t-label text-subtle">{{ profile.api_base }}</div>
                    </div>
                    <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-label font-medium text-ink hover:bg-hover" :data-testid="`settings-llm-profile-edit-${profile.id}`" @click="openProfileForm(profile)">{{ t('settings.aiProvider.profiles.edit', {}) }}</button>
                    <button type="button" class="grid size-8 place-items-center rounded-lg border border-line text-subtle hover:border-danger/40 hover:text-danger" :aria-label="t('common.actions.delete', {})" :data-testid="`settings-llm-profile-delete-${profile.id}`" @click="deleteProfile(profile.id)">
                      <X :size="14" :stroke-width="1.8" />
                    </button>
                  </div>
                  <div v-if="profileFormOpen" class="border-b border-line px-[18px] py-3">
                    <div class="flex flex-col gap-2.5">
                      <label class="flex flex-wrap items-center gap-2.5">
                        <span class="w-[196px] shrink-0 lm-t-label font-medium text-ink-soft max-[1199px]:w-[170px]">{{ t('settings.aiProvider.profiles.name', {}) }}</span>
                        <input v-model="profileForm.name" type="text" autocomplete="off" :placeholder="t('settings.aiProvider.profiles.namePlaceholder', {})" class="min-w-[220px] flex-1" :class="inputCls" data-testid="settings-llm-profile-name" />
                      </label>
                      <label class="flex flex-wrap items-center gap-2.5">
                        <span class="w-[196px] shrink-0 lm-t-label font-medium text-ink-soft max-[1199px]:w-[170px]">{{ t('settings.aiProvider.profiles.apiBase', {}) }}</span>
                        <input v-model="profileForm.api_base" type="text" autocomplete="off" :placeholder="t('settings.aiProvider.profiles.apiBasePlaceholder', {})" class="min-w-[220px] flex-1" :class="[inputMonoCls]" data-testid="settings-llm-profile-api-base" />
                      </label>
                      <label class="flex flex-wrap items-center gap-2.5">
                        <span class="w-[196px] shrink-0 lm-t-label font-medium text-ink-soft max-[1199px]:w-[170px]" :title="t('settings.aiProvider.profiles.modelListUrlHelp', {})">{{ t('settings.aiProvider.profiles.modelListUrl', {}) }}</span>
                        <input v-model="profileForm.model_list_url" type="text" autocomplete="off" :placeholder="t('settings.aiProvider.profiles.modelListUrlPlaceholder', {})" class="min-w-[220px] flex-1" :class="[inputMonoCls]" data-testid="settings-llm-profile-model-list-url" />
                      </label>
                      <label class="flex items-center gap-2.5 lm-t-label text-ink-soft">
                        <span class="w-[196px] shrink-0 max-[1199px]:w-[170px]"></span>
                        <span class="flex items-center gap-2">
                          <input v-model="profileForm.model_list_auth" type="checkbox" data-testid="settings-llm-profile-model-list-auth" />
                          <span>{{ t('settings.aiProvider.profiles.modelListAuth', {}) }}</span>
                        </span>
                      </label>
                    </div>
                    <p v-if="profileError" role="alert" data-testid="settings-llm-profile-error" class="mt-2 lm-t-label text-danger">{{ profileError }}</p>
                    <div class="mt-2.5 flex justify-end gap-2">
                      <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink hover:bg-hover" data-testid="settings-llm-profile-cancel" @click="closeProfileForm">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="h-8 rounded-lg border border-accent bg-accent px-3 lm-t-label font-medium text-accent-ink hover:opacity-90" data-testid="settings-llm-profile-save" @click="saveProfile">{{ t('settings.aiProvider.profiles.save', {}) }}</button>
                    </div>
                  </div>
                </div>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.downloads', {}) }}</div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                  <label for="settings-field-civitai_host" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.civitaiHost.label', {}) }}</label>
                  <div class="relative w-[280px] shrink-0 max-w-full">
                    <select
                      id="settings-field-civitai_host"
                      v-model="draft.civitai_host"
                      data-testid="settings-field-civitai_host"
                      class="w-full appearance-none pr-9"
                      :class="[inputCls, fieldRingClass('civitai_host')]"
                    >
                      <option value="civitai.com">{{ t('settings.civitaiHost.options.com', {}) }}</option>
                      <option value="civitai.red">{{ t('settings.civitaiHost.options.red', {}) }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5" :class="draft.download_backend === 'aria2' ? 'border-b border-line' : ''">
                  <label for="settings-field-download_backend" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('download_backend')">{{ t('settings.downloadBackend.label', {}) }}</label>
                  <div class="relative w-[280px] shrink-0 max-w-full">
                    <select
                      id="settings-field-download_backend"
                      v-model="draft.download_backend"
                      data-testid="settings-field-download_backend"
                      class="w-full appearance-none pr-9"
                      :class="[inputCls, fieldRingClass('download_backend')]"
                    >
                      <option value="python">{{ t('settings.downloadBackend.options.python', {}) }}</option>
                      <option value="aria2">{{ t('settings.downloadBackend.options.aria2', {}) }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <div v-if="draft.download_backend === 'aria2'" class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5">
                  <label for="settings-field-aria2c_path" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('aria2c_path')">{{ t('settings.aria2cPath.label', {}) }}</label>
                  <div class="flex min-w-[240px] flex-1 items-center">
                    <input
                      id="settings-field-aria2c_path"
                      v-model="draft.aria2c_path"
                      type="text"
                      autocomplete="off"
                      :placeholder="t('settings.aria2cPath.placeholder', {})"
                      data-testid="settings-field-aria2c_path"
                      class="w-full"
                      :class="[inputMonoCls, fieldRingClass('aria2c_path')]"
                    />
                  </div>
                </div>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="flex min-h-[52px] items-center justify-between gap-4 px-[18px] py-2" :class="draft.proxy_enabled ? 'border-b border-line' : ''">
                  <label for="settings-field-proxy_enabled" class="lm-t-base font-medium text-ink">{{ t('settings.proxySettings.enableProxy', {}) }}</label>
                  <button
                    type="button"
                    role="switch"
                    id="settings-field-proxy_enabled"
                    data-testid="settings-field-proxy_enabled"
                    :aria-checked="draft.proxy_enabled ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[draft.proxy_enabled ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2', fieldRingClass('proxy_enabled')]"
                    @click="toggleSwitch('proxy_enabled')"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.proxy_enabled ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <template v-if="draft.proxy_enabled">
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_type" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyType', {}) }}</label>
                    <div class="relative w-[200px] shrink-0">
                      <select
                        id="settings-field-proxy_type"
                        v-model="draft.proxy_type"
                        data-testid="settings-field-proxy_type"
                        class="w-full appearance-none pr-9"
                        :class="[inputCls, fieldRingClass('proxy_type')]"
                      >
                        <option value="http">HTTP</option>
                        <option value="https">HTTPS</option>
                        <option value="socks4">SOCKS4</option>
                        <option value="socks5">SOCKS5</option>
                      </select>
                      <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_host" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyHost', {}) }}</label>
                    <div class="flex min-w-[160px] flex-1 items-center">
                      <input id="settings-field-proxy_host" v-model="draft.proxy_host" type="text" autocomplete="off" :placeholder="t('settings.proxySettings.proxyHostPlaceholder', {})" data-testid="settings-field-proxy_host" class="w-full" :class="[inputMonoCls, fieldRingClass('proxy_host')]" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_port" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyPort', {}) }}</label>
                    <div class="flex min-w-[140px] flex-1 items-center">
                      <input id="settings-field-proxy_port" v-model="draft.proxy_port" type="text" inputmode="numeric" autocomplete="off" :placeholder="t('settings.proxySettings.proxyPortPlaceholder', {})" data-testid="settings-field-proxy_port" class="w-[160px]" :class="[inputMonoCls, fieldRingClass('proxy_port')]" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_username" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyUsername', {}) }}</label>
                    <div class="flex min-w-[160px] flex-1 items-center">
                      <input id="settings-field-proxy_username" v-model="draft.proxy_username" type="text" autocomplete="off" :placeholder="t('settings.proxySettings.proxyUsernamePlaceholder', {})" data-testid="settings-field-proxy_username" class="w-full" :class="[inputCls, fieldRingClass('proxy_username')]" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5">
                    <label for="settings-field-proxy_password" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyPassword', {}) }}</label>
                    <div class="flex min-w-[240px] flex-1 flex-wrap items-center gap-2">
                      <div class="relative min-w-[180px] flex-1">
                        <input
                          id="settings-field-proxy_password"
                          v-model="secretDraft.proxy_password"
                          :type="showProxyPwd ? 'text' : 'password'"
                          autocomplete="off"
                          :disabled="proxyPasswordCleared"
                          :placeholder="t('settings.proxySettings.proxyPasswordPlaceholder', {})"
                          data-testid="settings-field-proxy_password"
                          class="w-full pr-10 disabled:opacity-50"
                          :class="[inputCls, fieldRingClass('proxy_password')]"
                          @input="proxyPasswordCleared = false"
                        />
                        <button type="button" class="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-subtle hover:bg-hover hover:text-ink" :aria-label="showProxyPwd ? 'Hide password' : 'Show password'" data-testid="settings-eye-proxy" @click="showProxyPwd = !showProxyPwd">
                          <component :is="showProxyPwd ? EyeOff : Eye" :size="14" :stroke-width="1.8" aria-hidden="true" />
                        </button>
                      </div>
                      <span v-if="proxyPasswordCleared" class="lm-t-label font-medium text-amber">{{ t('webui.settings.proxyPwdWillClear', {}) }}</span>
                      <span v-else-if="ui.settings.proxy_password_set && !secretDraft.proxy_password" class="inline-flex h-[22px] items-center gap-1.5 rounded-full bg-success/12 px-2.5 lm-t-label font-medium text-success">{{ t('settings.civitaiApiKeyConfigured', {}) }}</span>
                      <button
                        v-if="ui.settings.proxy_password_set && !proxyPasswordCleared"
                        type="button"
                        class="h-8 shrink-0 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-label font-medium text-muted hover:bg-hover hover:text-ink"
                        data-testid="settings-proxy-password-clear"
                        @click="proxyPasswordCleared = true; secretDraft.proxy_password = ''"
                      >{{ t('webui.settings.clearSaved', {}) }}</button>
                    </div>
                  </div>
                </template>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.backup', {}) }}</div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-backup_auto_enabled" class="lm-t-base font-medium text-ink" :title="fieldHelp('backup_auto_enabled')">{{ t('settings.backup.autoEnabled', {}) }}</label>
                  <button
                    type="button"
                    role="switch"
                    id="settings-field-backup_auto_enabled"
                    data-testid="settings-field-backup_auto_enabled"
                    :aria-checked="draft.backup_auto_enabled ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[draft.backup_auto_enabled ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2', fieldRingClass('backup_auto_enabled')]"
                    @click="toggleSwitch('backup_auto_enabled')"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.backup_auto_enabled ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-backup_path" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('backup_path')">{{ t('settings.backup.folder', {}) }}</label>
                  <input id="settings-field-backup_path" v-model="draft.backup_path" type="text" autocomplete="off" :placeholder="t('settings.backup.folderPlaceholder', {})" data-testid="settings-field-backup_path" class="min-w-[200px] flex-1" :class="[inputMonoCls, fieldRingClass('backup_path')]" />
                </div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                  <label for="settings-field-backup_retention_count" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('backup_retention_count')">{{ t('settings.backup.retention', {}) }}</label>
                  <div class="flex flex-1 items-center gap-3">
                    <input id="settings-field-backup_retention_count" v-model="draft.backup_retention_count" type="number" min="1" step="1" data-testid="settings-field-backup_retention_count" class="w-[110px]" :class="[inputCls, fieldRingClass('backup_retention_count')]" />
                    <span v-if="backupSnapshotCount !== null" class="lm-t-label text-subtle" data-testid="settings-backup-snapshot-count">{{ t('settings.backup.snapshotCount', {}) }}: <span class="font-mono">{{ backupSnapshotCount }}</span></span>
                  </div>
                </div>
                <div class="px-[18px] py-3">
                  <div class="flex flex-wrap items-center gap-2.5">
                    <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50" :disabled="backupBusy" data-testid="settings-backup-export" @click="onExportBackup">{{ t('settings.backup.exportButton', {}) }}</button>
                    <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50" :disabled="backupBusy" data-testid="settings-backup-import" @click="backupFileInput?.click()">{{ t('settings.backup.importButton', {}) }}</button>
                    <button type="button" class="grid size-9 place-items-center rounded-[9px] border border-line text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50" :aria-label="t('settings.backup.openFolderButton', {})" :title="t('settings.backup.openFolderButton', {})" :disabled="backupBusy" data-testid="settings-backup-open-location" @click="onOpenBackupLocation">
                      <FolderOpen :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <input ref="backupFileInput" type="file" accept=".zip,application/zip" class="hidden" data-testid="settings-backup-file-input" @change="onBackupFilePicked" />
                  </div>
                  <p v-if="backupFeedback" role="status" data-testid="settings-backup-feedback" class="mt-2.5 lm-t-label leading-snug" :class="backupFeedback.ok ? 'text-success' : 'text-danger'">{{ backupFeedback.text }}</p>
                </div>
              </div>

              <div class="overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('webui.settings.cardStorage', {}) }}</div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 px-[18px] py-2">
                  <label for="settings-field-use_portable_settings" class="lm-t-base font-medium text-ink" :title="t('settings.storage.locationHelp', {})">{{ t('settings.storage.locationLabel', {}) }}</label>
                  <button
                    type="button"
                    role="switch"
                    id="settings-field-use_portable_settings"
                    data-testid="settings-field-use_portable_settings"
                    :aria-checked="draft.use_portable_settings ? 'true' : 'false'"
                    :title="t('settings.storage.locationHelp', {})"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[draft.use_portable_settings ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2', fieldRingClass('use_portable_settings')]"
                    @click="toggleSwitch('use_portable_settings')"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.use_portable_settings ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
              </div>
              </div>
            </section>

            <!-- Interface -->
            <section v-else-if="activeSection === 'interface'" data-testid="settings-panel-interface">
              <h3 class="mb-3.5 lm-t-detail font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.interface', {}) }}</h3>

              <div id="settings-field-theme_mode" tabindex="-1" class="mb-3.5 overflow-hidden rounded-[14px] border border-line bg-surface outline-none" :class="fieldRingClass('theme_mode')">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line px-[18px] py-2.5">
                  <span class="lm-t-base font-medium text-ink">{{ t('header.theme.appearance', {}) }}</span>
                  <div class="inline-flex items-center gap-0.5 rounded-[9px] border border-line-strong bg-[var(--lm-input)] p-1" role="group" :aria-label="t('header.theme.appearance', {})">
                    <button
                      v-for="m in themeModes"
                      :key="m.id"
                      type="button"
                      :data-testid="`settings-theme-${m.id}`"
                      :aria-pressed="ui.themeMode === m.id ? 'true' : 'false'"
                      class="flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 lm-t-label transition-colors"
                      :class="ui.themeMode === m.id ? 'bg-accent-soft font-semibold text-accent' : 'font-medium text-muted hover:text-ink'"
                      @click="ui.setThemeMode(m.id)"
                    >
                      <component :is="m.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
                      <span>{{ t(m.labelKey, {}) }}</span>
                    </button>
                  </div>
                </div>
                <div class="px-[18px] py-2.5" data-testid="settings-theme-presets-body">
                  <ThemePresetPicker />
                </div>
              </div>

              <div class="overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-display-content-card">
                <div class="flex min-h-[50px] items-center justify-between gap-3 border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-display_density" class="lm-t-base font-medium text-ink" :title="fieldHelp('display_density')">{{ t('settings.layoutSettings.displayDensity', {}) }}</label>
                  <div class="relative w-[126px] shrink-0">
                    <select
                      id="settings-field-display_density"
                      v-model="draft.display_density"
                      data-testid="settings-field-display_density"
                      class="h-9 w-full appearance-none rounded-[8px] border border-line-strong bg-[var(--lm-input)] pl-2.5 pr-8 lm-t-label text-ink outline-none focus:border-accent"
                      :class="fieldRingClass('display_density')"
                    >
                      <option value="default">{{ t('settings.layoutSettings.displayDensityOptions.default', {}) }}</option>
                      <option value="medium">{{ t('settings.layoutSettings.displayDensityOptions.medium', {}) }}</option>
                      <option value="compact">{{ t('settings.layoutSettings.displayDensityOptions.compact', {}) }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2">
                <div
                  v-for="(cell, idx) in displayContentCells"
                  :key="cell.key"
                  class="flex min-h-[50px] items-center justify-between gap-3 px-[18px] py-2.5"
                  :class="gridCellClass(idx, displayContentCells.length)"
                >
                  <label :for="`settings-field-${cell.key}`" class="lm-t-base font-medium text-ink" :title="fieldHelp(cell.key) || undefined">{{ cell.label }}</label>
                  <button
                    type="button"
                    role="switch"
                    :id="`settings-field-${cell.key}`"
                    :data-testid="`settings-field-${cell.key}`"
                    :aria-checked="draft[cell.key as SwitchKey] ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[draft[cell.key as SwitchKey] ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2', fieldRingClass(cell.key)]"
                    @click="toggleSwitch(cell.key as SwitchKey)"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft[cell.key as SwitchKey] ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                </div>
              </div>

              <button
                type="button"
                class="mt-1 flex min-h-[42px] w-full items-center justify-between gap-3 rounded-[10px] px-1 text-left lm-t-label font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
                :aria-expanded="advancedOpen.interface ? 'true' : 'false'"
                aria-controls="settings-advanced-panel-interface"
                data-testid="settings-advanced-toggle-interface"
                @click="toggleAdvanced('interface')"
              >
                <span class="inline-flex items-center gap-1.5">
                  <ChevronRight :size="14" :stroke-width="1.8" class="transition-transform" :class="advancedOpen.interface ? 'rotate-90' : ''" aria-hidden="true" />
                  <span>{{ t('webui.settings.advancedSettings', {}) }}</span>
                </span>
                <span class="shrink-0 lm-t-label font-normal text-subtle">{{ t('webui.settings.advancedOptionsCount', { count: ADVANCED_OPTION_COUNTS.interface }) }}</span>
              </button>
              <div v-if="advancedOpen.interface" id="settings-advanced-panel-interface" data-testid="settings-advanced-panel-interface" class="mt-2">
              <div class="overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-content-syntax">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('webui.settings.cardContentSyntax', {}) }}</div>
                <div
                  v-for="(row, rIdx) in contentRows"
                  :key="row.key"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2"
                  :class="row.kind === 'switch' ? 'justify-between' : ''"
                >
                  <label :for="`settings-field-${row.key}`" class="lm-t-base font-medium text-ink" :title="fieldHelp(row.key) || undefined" :class="row.kind === 'select' ? 'w-[196px] shrink-0 max-[1199px]:w-[170px]' : ''">{{ row.label }}</label>
                  <div v-if="row.kind === 'select'" class="relative w-[210px] shrink-0 max-w-full">
                    <select :id="`settings-field-${row.key}`" :value="String(draft[row.key])" @change="onSelectDraft(row.key, $event)" :data-testid="`settings-field-${row.key}`" class="w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 pr-9 lm-t-label text-ink outline-none h-10 focus:border-accent">
                      <option v-for="o in row.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                  <button
                    v-else
                    type="button"
                    role="switch"
                    :id="`settings-field-${row.key}`"
                    :data-testid="`settings-field-${row.key}`"
                    :aria-checked="draft[row.key] ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="switchBtnClass(draft[row.key])"
                    @click="toggleSwitch(row.key as SwitchKey)"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft[row.key] ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] px-[18px] py-2.5">
                  <label for="settings-field-tag_sort_order" class="w-[196px] shrink-0 pt-2 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.tagSortOrder.title', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-tag_sort_order"
                      :value="String(draft.tag_sort_order)"
                      @input="draft.tag_sort_order = ($event.target as HTMLTextAreaElement).value"
                      rows="2"
                      data-testid="settings-field-tag_sort_order"
                      :placeholder="t('settings.tagSortOrder.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono lm-t-label leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('tag_sort_order')"
                    />
                  </div>
                </div>
              </div>

              <div class="mt-3.5 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-layout-extra">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.layoutSettings', {}) }}</div>
                <div class="grid grid-cols-1 sm:grid-cols-2">
                <div
                  v-for="(cell, idx) in layoutCells"
                  :key="cell.key"
                  class="flex min-h-[50px] items-center justify-between gap-3 px-[18px] py-2.5"
                  :class="gridCellClass(idx, layoutCells.length)"
                >
                  <label :for="`settings-field-${cell.key}`" class="lm-t-base font-medium text-ink" :class="cell.key === 'card_preview_cycle_interval' && !draft.card_preview_cycle ? 'opacity-45' : ''">{{ cell.label }}</label>
                  <div v-if="cell.kind === 'select'" class="relative w-[142px] shrink-0" :class="cell.key === 'card_preview_cycle_interval' && !draft.card_preview_cycle ? 'opacity-50' : ''">
                    <select :id="`settings-field-${cell.key}`" :value="String(draft[cell.key])" :disabled="cell.key === 'card_preview_cycle_interval' && !draft.card_preview_cycle" @change="onSelectDraft(cell.key, $event)" :data-testid="`settings-field-${cell.key}`" :class="[compactSelectCls, 'disabled:cursor-not-allowed']">
                      <option v-for="o in cell.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                  <button
                    v-else
                    type="button"
                    role="switch"
                    :id="`settings-field-${cell.key}`"
                    :data-testid="`settings-field-${cell.key}`"
                    :aria-checked="draft[cell.key] ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="switchBtnClass(draft[cell.key])"
                    @click="toggleSwitch(cell.key as SwitchKey)"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft[cell.key] ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                </div>
                <div class="flex min-h-[50px] items-center justify-between gap-3 border-t border-line px-[18px] py-2.5">
                  <label for="settings-field-card_blur_amount" class="lm-t-base font-medium text-ink" :title="fieldHelp('card_blur_amount')">{{ t('settings.layoutSettings.cardBlurAmount', {}) }}</label>
                  <div class="flex items-center gap-2">
                    <input id="settings-field-card_blur_amount" :value="String(draft.card_blur_amount)" @input="onInputDraft('card_blur_amount', $event)" type="range" min="0" max="20" step="1" data-testid="settings-field-card_blur_amount" class="w-[86px] accent-accent" />
                    <span class="w-5 text-right font-mono lm-t-label text-muted">{{ draft.card_blur_amount }}</span>
                  </div>
                </div>
              </div>

                          </div>
            </section>

            <!-- Library -->
            <section v-else-if="activeSection === 'library'" data-testid="settings-panel-library">
              <h3 class="mb-3 lm-t-detail font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.library', {}) }}</h3>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.nav.modelPaths', {}) }}</div>
                <div
                  v-for="(r, idx) in defaultRootRows"
                  :key="r.fieldId"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2"
                >
                  <label :for="`settings-field-${r.fieldId}`" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp(r.fieldId) || undefined">{{ r.label }}</label>
                  <div class="relative min-w-[220px] flex-1">
                    <select :id="`settings-field-${r.fieldId}`" :value="String(draft[r.fieldId])" @change="onSelectDraft(r.fieldId, $event)" :data-testid="`settings-field-${r.fieldId}`" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 font-mono lm-t-label text-ink outline-none h-10 focus:border-accent', fieldRingClass(r.fieldId)]">
                      <option value="" class="font-sans">{{ t('settings.folderSettings.noDefault', {}) }}</option>
                      <option v-for="o in r.opts" :key="o" :value="o">{{ o }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-unknown_base_model_routing" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.unknownBaseModelRouting.label', {}) }}</label>
                  <div class="relative w-[300px] shrink-0 max-w-full">
                    <select id="settings-field-unknown_base_model_routing" v-model="draft.unknown_base_model_routing" data-testid="settings-field-unknown_base_model_routing" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 lm-t-label text-ink outline-none h-10 focus:border-accent', fieldRingClass('unknown_base_model_routing')]">
                      <option value="diffusion_model">{{ t('settings.unknownBaseModelRouting.options.diffusionModel', {}) }}</option>
                      <option value="checkpoint">{{ t('settings.unknownBaseModelRouting.options.checkpoint', {}) }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
              </div>

<div id="settings-field-extra_folder_paths" tabindex="-1" class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface outline-none" :class="fieldRingClass('extra_folder_paths')" data-testid="settings-extra-folders-card">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-[18px] py-2.5">
                  <span class="lm-t-base font-semibold text-ink-soft">{{ folderManagerTitle }}</span>
                  <button type="button" class="rounded-lg border border-line-strong bg-surface px-2.5 py-1 lm-t-label font-medium text-ink hover:bg-hover" data-testid="settings-open-root-manager" @click="rootsManagerOpen = true">{{ t('webui.settings.manageModelFolders', {}) }}</button>
                </div>
                <p v-if="!ui.standalone" class="border-b border-line px-[18px] py-2 lm-t-label leading-snug text-muted">{{ t('webui.settings.extraModelFoldersHelp', {}) }}</p>
                <div>
                  <div v-for="item in extraFolderSummary" :key="item.key" class="flex min-h-[38px] items-center justify-between gap-3 border-b border-line px-[18px] py-1.5 lm-t-label last:border-b-0">
                    <span class="text-ink-soft">{{ item.label }}</span>
                    <span class="font-mono tabular-nums text-muted">{{ item.count }}</span>
                  </div>
                </div>
              </div>

<div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.exampleImages', {}) }}</div>

                <div class="flex flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-example_images_path" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.exampleImages.downloadLocation', {}) }}</label>
                  <div class="flex min-w-[240px] flex-1 items-center">
                    <div class="relative flex w-full items-center">
                      <Folder :size="16" :stroke-width="1.8" class="pointer-events-none absolute left-3 text-accent" aria-hidden="true" />
                      <input
                        id="settings-field-example_images_path"
                        v-model="draft.example_images_path"
                        type="text"
                        autocomplete="off"
                        :placeholder="t('settings.exampleImages.downloadLocationPlaceholder', {})"
                        data-testid="settings-field-example_images_path"
                        class="h-[42px] w-full rounded-[10px] border bg-[var(--lm-input)] pl-10 pr-10 font-mono lm-t-label text-ink outline-none transition-colors placeholder:font-sans placeholder:text-subtle focus:border-accent"
                        :class="[examplePathInvalid ? 'border-danger' : 'border-line-strong', fieldRingClass('example_images_path')]"
                      />
                      <button
                        v-if="draft.example_images_path"
                        type="button"
                        class="absolute right-2 grid size-7 place-items-center rounded-md text-subtle hover:bg-hover hover:text-ink"
                        :aria-label="t('common.actions.reset', {})"
                        data-testid="settings-example-path-clear"
                        @click="draft.example_images_path = ''"
                      >
                        <X :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  v-for="sw in [
                    { key: 'auto_download_example_images', label: t('settings.exampleImages.autoDownload', {}) },
                    { key: 'optimize_example_images', label: t('settings.exampleImages.optimizeImages', {}) },
                  ]"
                  :key="sw.key"
                  class="flex min-h-[54px] items-center justify-between gap-4 border-b border-line px-[18px] py-2"
                >
                  <label :for="`settings-field-${sw.key}`" class="lm-t-base font-medium text-ink">{{ sw.label }}</label>
                  <button
                    type="button"
                    role="switch"
                    :id="`settings-field-${sw.key}`"
                    :data-testid="`settings-field-${sw.key}`"
                    :aria-checked="draft[sw.key] ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[draft[sw.key] ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2', fieldRingClass(sw.key)]"
                    @click="toggleSwitch(sw.key as SwitchKey)"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft[sw.key] ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>

                <div class="flex min-h-[54px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-example_images_open_mode" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('example_images_open_mode')">{{ t('settings.exampleImages.openMode', {}) }}</label>
                  <div class="relative w-[260px] shrink-0 max-w-full">
                    <select
                      id="settings-field-example_images_open_mode"
                      v-model="draft.example_images_open_mode"
                      data-testid="settings-field-example_images_open_mode"
                      class="w-full appearance-none pr-9"
                      :class="[inputCls, fieldRingClass('example_images_open_mode')]"
                    >
                      <option value="system">{{ t('settings.exampleImages.openModeOptions.system', {}) }}</option>
                      <option value="clipboard">{{ t('settings.exampleImages.openModeOptions.clipboard', {}) }}</option>
                      <option value="uri_template">{{ t('settings.exampleImages.openModeOptions.uriTemplate', {}) }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>

                <div v-if="draft.example_images_open_mode !== 'system'" class="flex min-h-[54px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-example_images_local_root" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.exampleImages.localRoot', {}) }}</label>
                  <div class="flex min-w-[240px] flex-1 items-center">
                    <input
                      id="settings-field-example_images_local_root"
                      v-model="draft.example_images_local_root"
                      type="text"
                      autocomplete="off"
                      :placeholder="t('settings.exampleImages.localRootPlaceholder', {})"
                      data-testid="settings-field-example_images_local_root"
                      class="w-full"
                      :class="[inputMonoCls, fieldRingClass('example_images_local_root')]"
                    />
                  </div>
                </div>

                <div v-if="draft.example_images_open_mode === 'uri_template'" class="flex min-h-[54px] flex-wrap items-center gap-[18px] px-[18px] py-2">
                  <label for="settings-field-example_images_open_uri_template" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('example_images_open_uri_template')">{{ t('settings.exampleImages.uriTemplate', {}) }}</label>
                  <div class="flex min-w-[240px] flex-1 items-center">
                    <input
                      id="settings-field-example_images_open_uri_template"
                      v-model="draft.example_images_open_uri_template"
                      type="text"
                      autocomplete="off"
                      :placeholder="t('settings.exampleImages.uriTemplatePlaceholder', {})"
                      data-testid="settings-field-example_images_open_uri_template"
                      class="w-full"
                      :class="[inputMonoCls, fieldRingClass('example_images_open_uri_template')]"
                    />
                  </div>
                </div>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.versionScope', {}) }}</div>
                <div
                  v-for="(row, rIdx) in versionRows"
                  :key="row.key"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-2"
                  :class="[row.kind === 'switch' ? 'justify-between' : '', rIdx === versionRows.length - 1 ? '' : 'border-b border-line']"
                >
                  <label :for="`settings-field-${row.key}`" class="lm-t-base font-medium text-ink" :class="row.kind === 'select' ? 'w-[196px] shrink-0 max-[1199px]:w-[170px]' : ''">{{ row.label }}</label>
                  <div v-if="row.kind === 'select'" class="relative w-[310px] shrink-0 max-w-full">
                    <select :id="`settings-field-${row.key}`" :value="String(draft[row.key])" @change="onSelectDraft(row.key, $event)" :data-testid="`settings-field-${row.key}`" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 lm-t-label text-ink outline-none h-10 focus:border-accent', fieldRingClass(row.key)]">
                      <option v-for="o in row.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                  <button
                    v-else
                    type="button"
                    role="switch"
                    :id="`settings-field-${row.key}`"
                    :data-testid="`settings-field-${row.key}`"
                    :aria-checked="draft[row.key] ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[switchBtnClass(draft[row.key]), fieldRingClass(row.key)]"
                    @click="toggleSwitch(row.key as SwitchKey)"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft[row.key] ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
              </div>

              <button
                type="button"
                class="mt-1 flex min-h-[42px] w-full items-center justify-between gap-3 rounded-[10px] px-1 text-left lm-t-label font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
                :aria-expanded="advancedOpen.library ? 'true' : 'false'"
                aria-controls="settings-advanced-panel-library"
                data-testid="settings-advanced-toggle-library"
                @click="toggleAdvanced('library')"
              >
                <span class="inline-flex items-center gap-1.5">
                  <ChevronRight :size="14" :stroke-width="1.8" class="transition-transform" :class="advancedOpen.library ? 'rotate-90' : ''" aria-hidden="true" />
                  <span>{{ t('webui.settings.advancedSettings', {}) }}</span>
                </span>
                <span class="shrink-0 lm-t-label font-normal text-subtle">{{ t('webui.settings.advancedOptionsCount', { count: ADVANCED_OPTION_COUNTS.library }) }}</span>
              </button>
              <div v-if="advancedOpen.library" id="settings-advanced-panel-library" data-testid="settings-advanced-panel-library" class="mt-2">
              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-price-tracking">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.priceTracking', {}) }}</div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 px-[18px] py-2" :class="draft.price_tracking_enabled ? 'border-b border-line' : ''">
                  <label for="settings-field-price_tracking_enabled" class="lm-t-base font-medium text-ink">{{ t('settings.priceTracking.enabled', {}) }}</label>
                  <button
                    type="button"
                    role="switch"
                    id="settings-field-price_tracking_enabled"
                    data-testid="settings-field-price_tracking_enabled"
                    :aria-checked="draft.price_tracking_enabled ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[switchBtnClass(draft.price_tracking_enabled), fieldRingClass('price_tracking_enabled')]"
                    @click="toggleSwitch('price_tracking_enabled')"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.price_tracking_enabled ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div v-if="draft.price_tracking_enabled" class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5">
                  <label for="settings-field-price_check_ttl_hours" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.priceTracking.refreshHours', {}) }}</label>
                  <div class="flex flex-1 items-center">
                    <input id="settings-field-price_check_ttl_hours" v-model="draft.price_check_ttl_hours" type="number" min="1" step="1" data-testid="settings-field-price_check_ttl_hours" class="w-[110px]" :class="[inputCls, fieldRingClass('price_check_ttl_hours')]" />
                  </div>
                </div>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-modules">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('webui.settings.cardModules', {}) }}</div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-enable_other_models" class="lm-t-base font-medium text-ink" :title="t('settings.folderSettings.enableOtherModelsHelp', {})">{{ t('settings.folderSettings.enableOtherModels', {}) }}</label>
                  <button type="button" role="switch" id="settings-field-enable_other_models" data-testid="settings-field-enable_other_models" :aria-checked="draft.enable_other_models ? 'true' : 'false'" :title="t('settings.folderSettings.enableOtherModelsHelp', {})" class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent" :class="[switchBtnClass(draft.enable_other_models), fieldRingClass('enable_other_models')]" @click="toggleSwitch('enable_other_models')">
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.enable_other_models ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <template v-if="draft.enable_other_models">
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2.5">
                    <span class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.folderSettings.otherSubTypes') }}</span>
                    <div id="settings-field-enabled_other_sub_types" tabindex="-1" class="flex min-w-[240px] flex-1 flex-wrap items-center gap-2 outline-none" :class="fieldRingClass('enabled_other_sub_types')" data-testid="settings-field-enabled_other_sub_types">
                      <label v-for="key in OTHER_SUBTYPE_KEYS" :key="key" class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2.5 py-1 lm-t-label text-ink-soft">
                        <input type="checkbox" class="accent-accent" :checked="enabledOtherSubTypes.includes(key)" :data-testid="`settings-other-subtype-${key}`" @change="toggleOtherSubtype(key)" />
                        <span>{{ t(OTHER_SUBTYPE_LABEL_KEYS[key], {}) }}</span>
                      </label>
                    </div>
                  </div>
                  <div id="settings-field-default_other_roots" tabindex="-1" class="outline-none" :class="fieldRingClass('default_other_roots')" data-testid="settings-field-default_other_roots">
                    <div v-for="key in enabledOtherSubtypesList" :key="key" class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                      <label :for="`settings-field-default_other_root_${key}`" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t(OTHER_SUBTYPE_ROOT_LABEL_KEYS[key], {}) }}</label>
                      <div class="relative min-w-[220px] flex-1">
                        <select :id="`settings-field-default_other_root_${key}`" :value="defaultOtherRoots[key]" :data-testid="`settings-field-default_other_root_${key}`" class="w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] py-2 pl-3 pr-9 font-mono lm-t-label text-ink outline-none focus:border-accent" @change="defaultOtherRoots[key] = ($event.target as HTMLSelectElement).value">
                          <option value="" class="font-sans">{{ t('settings.folderSettings.noDefault', {}) }}</option>
                          <option v-for="root in otherRootChoices(key)" :key="root" :value="root">{{ root }}</option>
                        </select>
                        <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                      </div>
                    </div>
                  </div>
                </template>
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-enable_workflows" class="lm-t-base font-medium text-ink" :title="t('settings.folderSettings.enableWorkflowsHelp', {})">{{ t('settings.folderSettings.enableWorkflows', {}) }}</label>
                  <button type="button" role="switch" id="settings-field-enable_workflows" data-testid="settings-field-enable_workflows" :aria-checked="draft.enable_workflows ? 'true' : 'false'" :title="t('settings.folderSettings.enableWorkflowsHelp', {})" class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent" :class="[switchBtnClass(draft.enable_workflows), fieldRingClass('enable_workflows')]" @click="toggleSwitch('enable_workflows')">
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.enable_workflows ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div v-if="draft.enable_workflows" class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-workflow_path" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="t('settings.folderSettings.workflowFolderHelp', {})">{{ t('settings.folderSettings.workflowFolder', {}) }}</label>
                  <input id="settings-field-workflow_path" v-model="draft.workflow_path" type="text" autocomplete="off" :placeholder="t('settings.folderSettings.workflowFolderPlaceholder', {})" data-testid="settings-field-workflow_path" class="min-w-[200px] flex-1" :class="[inputMonoCls, fieldRingClass('workflow_path')]" />
                </div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-enable_wildcards" class="lm-t-base font-medium text-ink" :title="t('settings.folderSettings.enableWildcardsHelp', {})">{{ t('settings.folderSettings.enableWildcards', {}) }}</label>
                  <button type="button" role="switch" id="settings-field-enable_wildcards" data-testid="settings-field-enable_wildcards" :aria-checked="draft.enable_wildcards ? 'true' : 'false'" :title="t('settings.folderSettings.enableWildcardsHelp', {})" class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent" :class="[switchBtnClass(draft.enable_wildcards), fieldRingClass('enable_wildcards')]" @click="toggleSwitch('enable_wildcards')">
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.enable_wildcards ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div v-if="draft.enable_wildcards" class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-wildcard_path" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="t('settings.folderSettings.wildcardFolderHelp', {})">{{ t('settings.folderSettings.wildcardFolder', {}) }}</label>
                  <input id="settings-field-wildcard_path" v-model="draft.wildcard_path" type="text" autocomplete="off" :placeholder="t('settings.folderSettings.wildcardFolderPlaceholder', {})" data-testid="settings-field-wildcard_path" class="min-w-[200px] flex-1" :class="[inputMonoCls, fieldRingClass('wildcard_path')]" />
                </div>
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.recipeSettings', {}) }}</div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-2">
                  <label for="settings-field-recipes_path" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="t('settings.folderSettings.recipesPathHelp', {})">{{ t('settings.folderSettings.recipesPath', {}) }}</label>
                  <input id="settings-field-recipes_path" v-model="draft.recipes_path" type="text" autocomplete="off" :placeholder="t('settings.folderSettings.recipesPathPlaceholder', {})" data-testid="settings-field-recipes_path" class="min-w-[200px] flex-1" :class="[inputMonoCls, fieldRingClass('recipes_path')]" />
                </div>
              </div>
              <div class="overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.metadata', {}) }}</div>
                <div
                  v-for="(row, rIdx) in metadataRows"
                  :key="row.key"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2"
                  :class="row.kind === 'switch' ? 'justify-between' : ''"
                >
                  <label :for="`settings-field-${row.key}`" class="lm-t-base font-medium text-ink" :class="row.kind === 'select' ? 'w-[196px] shrink-0 max-[1199px]:w-[170px]' : ''">{{ row.label }}</label>
                  <div v-if="row.kind === 'select'" class="relative w-[310px] shrink-0 max-w-full">
                    <select :id="`settings-field-${row.key}`" :value="String(draft[row.key])" @change="onSelectDraft(row.key, $event)" :data-testid="`settings-field-${row.key}`" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 lm-t-label text-ink outline-none h-10 focus:border-accent', fieldRingClass(row.key)]">
                      <option v-for="o in row.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                  <button
                    v-else
                    type="button"
                    role="switch"
                    :id="`settings-field-${row.key}`"
                    :data-testid="`settings-field-${row.key}`"
                    :aria-checked="draft[row.key] ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[switchBtnClass(draft[row.key]), fieldRingClass(row.key)]"
                    @click="toggleSwitch(row.key as SwitchKey)"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft[row.key] ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-metadata_refresh_skip_paths" class="w-[196px] shrink-0 pt-2 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.metadataRefreshSkipPaths.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-metadata_refresh_skip_paths"
                      v-model="metadataSkipText"
                      rows="2"
                      data-testid="settings-field-metadata_refresh_skip_paths"
                      :placeholder="t('settings.metadataRefreshSkipPaths.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono lm-t-label leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('metadata_refresh_skip_paths')"
                    />
                  </div>
                </div>
                <div class="px-[18px] py-3" data-testid="settings-archive-block">
                  <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 lm-t-label">
                    <span class="font-medium text-ink-soft">{{ t('settings.metadataArchive.management', {}) }}</span>
                    <span v-if="archiveStatus" class="font-mono lm-t-label text-muted" data-testid="settings-archive-status">
                      {{ archiveStatus.isAvailable ? t('settings.metadataArchive.statusAvailable', {}) : t('settings.metadataArchive.statusUnavailable', {}) }}<template v-if="archiveStatus.sizeLabel"> · {{ archiveStatus.sizeLabel }}</template>
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-2.5">
                    <button type="button" class="h-9 rounded-[9px] border border-accent-border bg-accent-soft px-3 lm-t-label font-semibold text-accent transition-colors hover:opacity-90 disabled:opacity-50" :disabled="archiveBusy" data-testid="settings-archive-download" @click="onDownloadArchive">
                      {{ archiveBusy ? t('settings.metadataArchive.downloadingButton', {}) : t('settings.metadataArchive.downloadButton', {}) }}
                    </button>
                    <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50" :disabled="archiveBusy || !archiveStatus?.isAvailable" data-testid="settings-archive-remove" @click="onRemoveArchive">
                      {{ t('settings.metadataArchive.removeButton', {}) }}
                    </button>
                    <span v-if="archiveProgressText" class="lm-t-label text-muted" data-testid="settings-archive-progress">{{ archiveProgressText }}</span>
                  </div>
                  <p v-if="archiveStatusMsg" role="status" data-testid="settings-archive-feedback" class="mt-2 lm-t-label leading-snug" :class="archiveStatusOk ? 'text-success' : 'text-danger'">{{ archiveStatusMsg }}</p>
                </div>
              </div>
            
              <div class="mt-3.5 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-sidecar">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.sidecarStorage', {}) }}</div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-2" :class="draft.sidecar_storage_mode === 'centralized' ? 'border-b border-line' : ''">
                  <label for="settings-field-sidecar_storage_mode" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('sidecar_storage_mode')">{{ t('settings.sidecarStorage.mode', {}) }}</label>
                  <div class="relative w-[280px] shrink-0 max-w-full">
                    <select id="settings-field-sidecar_storage_mode" :value="String(draft.sidecar_storage_mode)" data-testid="settings-field-sidecar_storage_mode" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 lm-t-label text-ink outline-none h-10 focus:border-accent', fieldRingClass('sidecar_storage_mode')]" @change="onSelectDraft('sidecar_storage_mode', $event)">
                      <option value="alongside">{{ t('settings.sidecarStorage.modeOptions.alongside', {}) }}</option>
                      <option value="centralized">{{ t('settings.sidecarStorage.modeOptions.centralized', {}) }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <div v-if="draft.sidecar_storage_mode === 'centralized'" class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                  <label for="settings-field-sidecar_storage_path" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]" :title="fieldHelp('sidecar_storage_path')">{{ t('settings.sidecarStorage.path', {}) }}</label>
                  <input id="settings-field-sidecar_storage_path" :value="String(draft.sidecar_storage_path)" type="text" autocomplete="off" :placeholder="t('settings.sidecarStorage.pathPlaceholder', {})" data-testid="settings-field-sidecar_storage_path" class="min-w-[200px] flex-1 font-mono lm-t-label" :class="[inputMonoCls, fieldRingClass('sidecar_storage_path')]" @input="draft.sidecar_storage_path = ($event.target as HTMLInputElement).value" />
                </div>
                <div class="flex flex-wrap items-center gap-2.5 px-[18px] py-2.5">
                  <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink hover:bg-hover" data-testid="settings-sidecar-open-location" @click="onOpenSidecarLocation">{{ t('settings.sidecarStorage.openFolderButton', {}) }}</button>
                  <button type="button" class="h-8 rounded-lg border border-accent-border bg-accent-soft px-3 lm-t-label font-semibold text-accent hover:opacity-90" data-testid="settings-sidecar-migrate-btn" @click="openSidecarMigrate">{{ t('settings.sidecarStorage.migrateButton', {}) }}</button>
                  <span v-if="sidecarFeedback" class="lm-t-label" :class="sidecarFeedback.ok ? 'text-success' : 'text-danger'" data-testid="settings-sidecar-feedback">{{ sidecarFeedback.text }}</span>
                </div>
              </div>
                          </div>
            </section>

            <!-- Organization -->
            <section v-else-if="activeSection === 'organization'" data-testid="settings-panel-organization">
<h3 class="mb-3 lm-t-detail font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.organization', {}) }}</h3>

              <!-- Download path templates: native preset + custom editor -->
              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-path-templates">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.downloadPathTemplates.title', {}) }}</div>
                <div v-for="tab in pathTplTabs" :key="tab.key" class="flex flex-wrap items-center gap-3 border-b border-line px-[18px] py-2">
                  <label :for="`settings-field-path_tpl_${tab.key}`" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ tab.label }}</label>
                  <div class="relative w-[190px] shrink-0 max-w-full">
                    <select
                      :id="`settings-path-preset-${tab.key}`"
                      :value="pathPresetKeyFor(tab.key)"
                      :data-testid="`settings-path-preset-${tab.key}`"
                      class="h-10 w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-2.5 pr-8 lm-t-label text-ink outline-none focus:border-accent"
                      @change="onPathPresetChange(tab.key, $event)"
                    >
                      <option v-for="o in pathPresetOptions" :key="o.value || 'flat'" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" :stroke-width="1.8" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                  <input
                    :id="`settings-field-path_tpl_${tab.key}`"
                    :value="pathTplDraft[tab.key]"
                    type="text"
                    autocomplete="off"
                    :placeholder="t('settings.downloadPathTemplates.customTemplatePlaceholder', {})"
                    :data-testid="`settings-field-path_tpl_${tab.key}`"
                    class="min-w-[200px] flex-1 font-mono lm-t-label"
                    :class="[inputMonoCls, fieldRingClass(`path_tpl_${tab.key}`)]"
                    @focus="pathActiveType = tab.key"
                    @input="pathTplDraft[tab.key] = ($event.target as HTMLInputElement).value"
                  />
                </div>
                <div class="px-[18px] py-2.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-1 lm-t-label text-subtle">{{ t('webui.settings.insertInto', {}) }}: <strong class="ml-0.5 font-medium text-accent">{{ pathTypeLabel(pathActiveType) }}</strong></span>
                    <button
                      v-for="(ph, idx) in PATH_PLACEHOLDERS"
                      :key="ph"
                      type="button"
                      class="rounded-md border border-line bg-surface-2 px-2 py-1 font-mono lm-t-label text-ink-soft transition-colors hover:border-accent-border hover:bg-accent-soft hover:text-accent"
                      :data-testid="`settings-path-ph-${idx}`"
                      :title="ph"
                      @click="insertTokenIntoInput('path', ph)"
                    >{{ ph }}</button>
                  </div>
                  <p v-if="pathClientError" role="alert" data-testid="settings-path-tpl-error" class="mt-2 lm-t-label text-danger">{{ pathClientError }}</p>
                </div>
              </div>

              <button
                type="button"
                class="mt-1 flex min-h-[42px] w-full items-center justify-between gap-3 rounded-[10px] px-1 text-left lm-t-label font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
                :aria-expanded="advancedOpen.organization ? 'true' : 'false'"
                aria-controls="settings-advanced-panel-organization"
                data-testid="settings-advanced-toggle-organization"
                @click="toggleAdvanced('organization')"
              >
                <span class="inline-flex items-center gap-1.5">
                  <ChevronRight :size="14" :stroke-width="1.8" class="transition-transform" :class="advancedOpen.organization ? 'rotate-90' : ''" aria-hidden="true" />
                  <span>{{ t('webui.settings.advancedSettings', {}) }}</span>
                </span>
                <span class="shrink-0 lm-t-label font-normal text-subtle">{{ t('webui.settings.advancedOptionsCount', { count: ADVANCED_OPTION_COUNTS.organization }) }}</span>
              </button>
              <div v-if="advancedOpen.organization" id="settings-advanced-panel-organization" data-testid="settings-advanced-panel-organization" class="mt-2">
<div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-org-simple-card">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.autoOrganize', {}) }}</div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-skip_previously_downloaded_model_versions" class="lm-t-base font-medium text-ink">{{ t('settings.skipPreviouslyDownloadedModelVersions.label', {}) }}</label>
                  <button type="button" role="switch" id="settings-field-skip_previously_downloaded_model_versions" data-testid="settings-field-skip_previously_downloaded_model_versions" :aria-checked="draft.skip_previously_downloaded_model_versions ? 'true' : 'false'" class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent" :class="switchBtnClass(draft.skip_previously_downloaded_model_versions)" @click="toggleSwitch('skip_previously_downloaded_model_versions')">
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.skip_previously_downloaded_model_versions ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-auto_organize_exclusions" class="w-[196px] shrink-0 pt-2 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.autoOrganizeExclusions.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea id="settings-field-auto_organize_exclusions" v-model="autoOrgExclText" rows="2" data-testid="settings-field-auto_organize_exclusions" :placeholder="t('settings.autoOrganizeExclusions.placeholder', {})" class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono lm-t-label leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent" :class="fieldRingClass('auto_organize_exclusions')" />
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-download_skip_base_models" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.downloadSkipBaseModels.label', {}) }}</label>
                  <div class="flex min-w-[240px] flex-1 flex-wrap items-center gap-1.5">
                    <span data-testid="settings-skip-base-chips" class="contents">
                      <span v-for="name in skipBaseModels" :key="name" class="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 lm-t-label text-ink">
                        <span>{{ name }}</span>
                        <button type="button" class="ml-0.5 text-subtle hover:text-danger" :aria-label="'Remove ' + name" :data-testid="`settings-skip-base-remove-${name}`" @click="removeSkipBase(name)"><X :size="12" :stroke-width="2" /></button>
                      </span>
                    </span>
                    <div class="relative">
                      <select id="settings-field-download_skip_base_models" v-model="skipBasePick" data-testid="settings-field-download_skip_base_models" class="h-8 w-[160px] appearance-none rounded-lg border border-line-strong bg-[var(--lm-input)] pl-2.5 pr-7 lm-t-label text-ink outline-none focus:border-accent" @change="addSkipBase">
                        <option value="">+ {{ t('common.actions.add', {}) }}</option>
                        <option v-for="name in remainingBaseOptions" :key="name" :value="name">{{ name }}</option>
                      </select>
                      <ChevronDown :size="12" :stroke-width="2" class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                    </div>
                  </div>
                </div>
              </div>

              <!-- Base model folder mappings: native table -->
              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-mappings">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.downloadPathTemplates.baseModelPathMappings', {}) }}</div>
                <div id="settings-field-base_model_path_mappings" data-testid="settings-field-base_model_path_mappings" tabindex="-1" :class="fieldRingClass('base_model_path_mappings')" class="outline-none">
                  <div v-if="!mappingRows.length" class="px-[18px] py-3 lm-t-label text-subtle">{{ t('settings.downloadSkipBaseModels.summary.none', {}) }}</div>
                  <div v-for="(row, idx) in mappingRows" :key="idx" class="flex flex-wrap items-center gap-2.5 border-b border-line px-[18px] py-2">
                    <input v-model="row.from" type="text" list="settings-base-model-datalist" :placeholder="t('webui.settings.baseModelName', {})" class="w-[210px] flex-1 min-w-[140px]" :class="inputCls" :data-testid="`settings-mapping-from-${idx}`" />
                    <span class="text-muted">→</span>
                    <input v-model="row.to" type="text" :placeholder="t('settings.directoryPicker.newFolderPlaceholder', {})" class="w-[180px] flex-1 min-w-[120px]" :class="inputMonoCls" :data-testid="`settings-mapping-to-${idx}`" />
                    <button type="button" class="grid size-8 place-items-center rounded-lg border border-line text-subtle hover:border-danger/40 hover:text-danger" :aria-label="t('settings.downloadRootRules.removeRule', {})" :data-testid="`settings-mapping-remove-${idx}`" @click="removeMappingRow(idx)">
                      <X :size="14" :stroke-width="1.8" />
                    </button>
                  </div>
                  <datalist id="settings-base-model-datalist">
                    <option v-for="name in baseModelOptions" :key="name" :value="name" />
                  </datalist>
                  <div class="px-[18px] py-2.5">
                    <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink hover:bg-hover" data-testid="settings-mapping-add" @click="addMappingRow">+ {{ t('settings.downloadPathTemplates.addMapping', {}) }}</button>
                  </div>
                </div>
                <p v-if="mappingClientError" role="alert" data-testid="settings-mapping-error" class="px-[18px] pb-3 lm-t-label text-danger">{{ mappingClientError }}</p>
              </div>

              <!-- Priority tags: native per-type editor with suggestions -->
              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-priority-tags">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-[18px] py-2">
                  <span class="lm-t-base font-semibold text-ink-soft" :title="t('settings.priorityTags.description', {})">{{ t('settings.priorityTags.title', {}) }}</span>
                  <div class="flex items-center gap-1.5" role="group" :aria-label="t('settings.priorityTags.title', {})">
                    <button
                      v-for="tab in tplTypeTabs"
                      :key="tab.key"
                      type="button"
                      class="h-7 rounded-lg border px-2.5 lm-t-label font-medium transition-colors"
                      :class="ptActiveTab === tab.key ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover'"
                      :aria-pressed="ptActiveTab === tab.key ? 'true' : 'false'"
                      :data-testid="`settings-pt-tab-${tab.key}`"
                      @click="ptActiveTab = tab.key"
                    >{{ tab.label }}</button>
                  </div>
                </div>
                <div class="px-[18px] py-2.5">
                  <textarea
                    id="settings-field-priority_tags"
                    v-model="ptDraft[ptActiveTab]"
                    rows="3"
                    data-testid="settings-field-priority_tags"
                    :placeholder="t('settings.priorityTags.placeholder', {})"
                    class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono lm-t-label leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                    :class="fieldRingClass('priority_tags')"
                  />
                  <div v-if="ptSuggestionChips.length" class="mt-2 flex flex-wrap items-center gap-1.5">
                    <button
                      v-for="sug in ptSuggestionChips"
                      :key="sug"
                      type="button"
                      class="rounded-md border border-line bg-surface-2 px-2 py-0.5 lm-t-label text-ink-soft hover:border-accent-border hover:text-accent"
                      :data-testid="`settings-pt-sug-${sug}`"
                      @click="appendPrioritySuggestion(sug)"
                    >{{ sug }}</button>
                  </div>
                  <p v-if="priorityClientError" role="alert" data-testid="settings-pt-error" class="mt-2 lm-t-label text-danger">{{ priorityClientError }}</p>
                </div>
              </div>

              <!-- Download root rules: native ordered rule editor -->
              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-root-rules">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-[18px] py-2">
                  <span class="lm-t-base font-semibold text-ink-soft" :title="t('settings.downloadRootRules.description', {})">{{ t('settings.downloadRootRules.title', {}) }}</span>
                  <div class="flex flex-wrap items-center gap-1.5" role="group" :aria-label="t('settings.downloadRootRules.title', {})">
                    <button
                      v-for="rt in ruleTypeTabs"
                      :key="rt.key"
                      type="button"
                      class="h-7 rounded-lg border px-2.5 lm-t-label font-medium transition-colors"
                      :class="rrActiveType === rt.key ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover'"
                      :aria-pressed="rrActiveType === rt.key ? 'true' : 'false'"
                      :data-testid="`settings-rr-tab-${rt.key}`"
                      @click="rrActiveType = rt.key"
                    >{{ rt.label }}</button>
                  </div>
                </div>
                <div id="settings-field-download_root_rules" data-testid="settings-field-download_root_rules" tabindex="-1" class="outline-none" :class="fieldRingClass('download_root_rules')">
                  <div v-if="!activeRootOptionsForRules.length" class="border-b border-line px-[18px] py-2.5 lm-t-label text-amber">{{ t('settings.downloadRootRules.noRoots', {}) }}</div>
                  <div v-if="!rrDraft[rrActiveType].length && activeRootOptionsForRules.length" class="px-[18px] py-3 lm-t-label text-subtle">{{ t('settings.downloadSkipBaseModels.summary.none', {}) }}</div>
                  <div v-for="(rule, rIdx) in rrDraft[rrActiveType]" :key="rIdx" class="flex flex-wrap items-center gap-2 border-b border-line px-[18px] py-2">
                    <select v-model="rule.match_type" class="h-9 w-[118px] shrink-0 rounded-lg border border-line-strong bg-[var(--lm-input)] px-2 lm-t-label text-ink outline-none" :data-testid="`settings-rr-matchtype-${rIdx}`">
                      <option value="base_model">{{ t('settings.downloadRootRules.addBaseModelRule', {}) }}</option>
                      <option value="tag">{{ t('settings.downloadRootRules.addTagRule', {}) }}</option>
                    </select>
                    <input v-model="rule.matchText" type="text" :placeholder="rule.match_type === 'base_model' ? 'Flux.1 D, SDXL 1.0' : t('settings.downloadRootRules.tagPlaceholder', {})" class="min-w-[150px] flex-1 font-mono lm-t-label" :class="inputMonoCls" :data-testid="`settings-rr-match-${rIdx}`" />
                    <select v-model="rule.root" class="h-9 w-[210px] max-w-full shrink-0 rounded-lg border border-line-strong bg-[var(--lm-input)] px-2 font-mono lm-t-label text-ink outline-none" :data-testid="`settings-rr-root-${rIdx}`">
                      <option value="" disabled>{{ t('settings.folderSettings.noDefault', {}) }}</option>
                      <option v-for="rOpt in activeRootOptionsForRules" :key="rOpt" :value="rOpt">{{ rOpt }}</option>
                    </select>
                    <div class="flex items-center gap-1">
                      <button type="button" class="grid size-8 place-items-center rounded-lg border border-line text-muted hover:bg-hover disabled:opacity-40" :disabled="rIdx === 0" :title="t('settings.downloadRootRules.moveUp', {})" :aria-label="t('settings.downloadRootRules.moveUp', {})" :data-testid="`settings-rr-up-${rIdx}`" @click="moveRootRule(rIdx, -1)">
                        <ChevronUp :size="14" :stroke-width="1.8" />
                      </button>
                      <button type="button" class="grid size-8 place-items-center rounded-lg border border-line text-muted hover:bg-hover disabled:opacity-40" :disabled="rIdx === rrDraft[rrActiveType].length - 1" :title="t('settings.downloadRootRules.moveDown', {})" :aria-label="t('settings.downloadRootRules.moveDown', {})" :data-testid="`settings-rr-down-${rIdx}`" @click="moveRootRule(rIdx, 1)">
                        <ChevronDown :size="14" :stroke-width="1.8" />
                      </button>
                      <button type="button" class="grid size-8 place-items-center rounded-lg border border-line text-muted hover:text-danger" :title="t('settings.downloadRootRules.removeRule', {})" :aria-label="t('settings.downloadRootRules.removeRule', {})" :data-testid="`settings-rr-remove-${rIdx}`" @click="removeRootRule(rIdx)">
                        <X :size="14" :stroke-width="1.8" />
                      </button>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-2 px-[18px] py-2.5">
                    <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-label font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="!activeRootOptionsForRules.length" data-testid="settings-rr-add-base_model" @click="addRootRule('base_model')">+ {{ t('settings.downloadRootRules.addBaseModelRule', {}) }}</button>
                    <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-label font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="!activeRootOptionsForRules.length" data-testid="settings-rr-add-tag" @click="addRootRule('tag')">+ {{ t('settings.downloadRootRules.addTagRule', {}) }}</button>
                  </div>
                </div>
                <p v-if="rulesClientError" role="alert" data-testid="settings-rr-error" class="px-[18px] pb-3 lm-t-label text-danger">{{ rulesClientError }}</p>
              </div>

<div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="flex min-h-[54px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-unsorted_fallback_enabled" class="lm-t-base font-medium text-ink">{{ t('settings.priorityTags.unsortedFallback.label', {}) }}</label>
                  <button
                    type="button"
                    role="switch"
                    id="settings-field-unsorted_fallback_enabled"
                    data-testid="settings-field-unsorted_fallback_enabled"
                    :aria-checked="draft.unsorted_fallback_enabled ? 'true' : 'false'"
                    class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :class="[draft.unsorted_fallback_enabled ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2', fieldRingClass('unsorted_fallback_enabled')]"
                    @click="toggleSwitch('unsorted_fallback_enabled')"
                  >
                    <span class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150" :class="draft.unsorted_fallback_enabled ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'" />
                  </button>
                </div>
                <div class="flex min-h-[54px] flex-wrap items-center gap-[18px] px-[18px] py-2">
                  <label for="settings-field-unsorted_fallback_folder" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.priorityTags.unsortedFallback.folderLabel', {}) }}</label>
                  <div class="flex min-w-[200px] flex-1 items-center">
                    <input
                      id="settings-field-unsorted_fallback_folder"
                      v-model="draft.unsorted_fallback_folder"
                      type="text"
                      :disabled="!draft.unsorted_fallback_enabled"
                      data-testid="settings-field-unsorted_fallback_folder"
                      class="w-full disabled:opacity-50"
                      :class="[inputCls, fieldRingClass('unsorted_fallback_folder')]"
                    />
                  </div>
                </div>

              </div>
                          <!-- Filename templates: native editor -->
              <div class="overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-filename-templates">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-[18px] py-2.5">
                  <span class="lm-t-base font-semibold text-ink-soft">{{ t('settings.filenameTemplates.title', {}) }}</span>
                    <button
                    type="button"
                    class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-3 lm-t-label font-semibold text-accent transition-colors hover:bg-accent hover:text-accent-ink"
                    data-testid="settings-run-filename-organizer"
                    @click="openFilenameOrganizerFlow"
                  >
                    {{ t('webui.folderOps.filenameTemplate.title', {}) }}
                  </button>
                </div>
                <div v-for="tab in tplTypeTabs" :key="tab.key" class="flex flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label :for="`settings-field-filename_tpl_${tab.key}`" class="w-[196px] shrink-0 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ tab.label }}</label>
                  <div class="min-w-[240px] flex-1">
                    <input
                      :id="`settings-field-filename_tpl_${tab.key}`"
                      :value="filenameTplDraft[tab.key]"
                      type="text"
                      autocomplete="off"
                      :placeholder="t('settings.filenameTemplates.templatePlaceholder', {})"
                      :data-testid="`settings-field-filename_tpl_${tab.key}`"
                      class="w-full font-mono lm-t-label"
                      :class="[inputMonoCls, fieldRingClass(`filename_tpl_${tab.key}`)]"
                      @focus="filenameActiveType = tab.key"
                      @input="filenameTplDraft[tab.key] = ($event.target as HTMLInputElement).value"
                    />
                  </div>
                </div>
                <div class="px-[18px] py-2.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-1 lm-t-label text-subtle">{{ t('webui.settings.insertInto', {}) }}: <strong class="ml-0.5 font-medium text-accent">{{ filenameActiveType === 'lora' ? 'LoRA' : filenameActiveType === 'checkpoint' ? 'Checkpoint' : 'Embedding' }}</strong></span>
                    <button
                      v-for="(ph, idx) in FILENAME_PLACEHOLDERS"
                      :key="ph"
                      type="button"
                      class="rounded-md border border-line bg-transparent px-2 py-1 font-mono lm-t-label text-ink-soft transition-colors hover:border-accent-border hover:bg-accent-soft hover:text-accent"
                      :data-testid="`settings-filename-ph-${idx}`"
                      :title="ph"
                      @click="insertTokenIntoInput('filename', ph)"
                    >{{ ph }}</button>
                  </div>
                  <p v-if="filenameClientError" role="alert" data-testid="settings-filename-tpl-error" class="mt-2 lm-t-label text-danger">{{ filenameClientError }}</p>
                </div>
              </div>

              </div>
            </section>

            <!-- ComfyUI Nodes (plugin mode only) -->
            <section v-else-if="activeSection === 'nodes'" data-testid="settings-panel-nodes">
              <h3 class="mb-3 lm-t-detail font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.comfyuiNodes', {}) }}</h3>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.comfyuiNodes.title', {}) }}</div>
                <div class="px-[18px] py-4">
                  <div class="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      id="settings-field-open_comfyui_settings"
                      data-testid="settings-open-comfyui-settings-btn"
                      class="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-surface-2 px-4 lm-t-base font-medium text-ink transition-colors hover:bg-hover"
                      @click="onOpenComfyUISettings"
                    >
                      {{ t('settings.comfyuiNodes.openButton', {}) }}
                      <ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <span
                      v-if="comfyFeedback"
                      role="status"
                      data-testid="settings-comfyui-feedback"
                      class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 lm-t-label font-medium"
                      :class="comfyFeedback.ok ? 'bg-success/12 text-success' : 'bg-amber/12 text-amber'"
                    >{{ comfyFeedback.text }}</span>
                  </div>
                </div>
              </div>

                            <div class="overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.sections.sendToWorkflow', {}) }}</div>
                <div class="flex flex-wrap items-start gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-s2w_node_classes" class="w-[196px] shrink-0 pt-2 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.sendToWorkflowExclusions.nodeClasses.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-s2w_node_classes"
                      v-model="s2wClassesText"
                      rows="3"
                      data-testid="settings-field-s2w_node_classes"
                      :placeholder="t('settings.sendToWorkflowExclusions.nodeClasses.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono lm-t-label leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('s2w_node_classes')"
                    />
                  </div>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] px-[18px] py-2.5">
                  <label for="settings-field-s2w_title_patterns" class="w-[196px] shrink-0 pt-2 lm-t-base font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.sendToWorkflowExclusions.titlePatterns.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-s2w_title_patterns"
                      v-model="s2wTitlesText"
                      rows="3"
                      data-testid="settings-field-s2w_title_patterns"
                      :placeholder="t('settings.sendToWorkflowExclusions.titlePatterns.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono lm-t-label leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('s2w_title_patterns')"
                    />
                  </div>
                </div>
              </div>

            </section>

            <!-- About -->
            <section v-else data-testid="settings-panel-about">
              <div class="max-w-[860px]">
                <div class="mb-3.5 flex flex-wrap items-baseline gap-2.5">
                  <h3 class="lm-t-detail font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.about', {}) }}</h3>
                  <span v-if="appVersion" class="font-mono lm-t-label text-subtle" data-testid="settings-about-version">{{ appVersion }}</span>
                </div>

                <div class="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="settings-about-tools">
                  <button type="button" class="flex min-h-[64px] w-full items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4 py-2.5 text-left text-ink transition-colors hover:bg-hover" data-testid="settings-open-help" @click="ui.openHelp()">
                    <span class="flex min-w-0 items-center gap-3">
                      <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-muted" aria-hidden="true"><LifeBuoy :size="16" :stroke-width="1.8" /></span>
                      <span class="lm-t-base font-medium text-ink">{{ t('common.actions.help', {}) }}</span>
                    </span>
                    <ChevronRight :size="14" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                  </button>
                  <button type="button" class="flex min-h-[64px] w-full items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4 py-2.5 text-left text-ink transition-colors hover:bg-hover" data-testid="settings-open-doctor" @click="ui.openDoctor()">
                    <span class="flex min-w-0 items-center gap-3">
                      <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-muted" aria-hidden="true"><Stethoscope :size="16" :stroke-width="1.8" /></span>
                      <span class="lm-t-base font-medium text-ink">{{ t('doctor.title', {}) }}</span>
                    </span>
                    <ChevronRight :size="14" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                  </button>
                  <button type="button" class="flex min-h-[64px] w-full items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4 py-2.5 text-left text-ink transition-colors hover:bg-hover" data-testid="settings-open-update" @click="appUpdate.openDialog()">
                    <span class="flex min-w-0 items-center gap-3">
                      <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-muted" aria-hidden="true"><RefreshCw :size="16" :stroke-width="1.8" /></span>
                      <span class="lm-t-base font-medium text-ink">{{ t('update.tabs.updates', {}) }}</span>
                    </span>
                    <ChevronRight :size="14" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                  </button>
                  <button type="button" class="flex min-h-[64px] w-full items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4 py-2.5 text-left text-ink transition-colors hover:bg-hover" data-testid="settings-open-extension" @click="ui.openExtension('settings_about')">
                    <span class="flex min-w-0 items-center gap-3">
                      <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-muted" aria-hidden="true"><Puzzle :size="16" :stroke-width="1.8" /></span>
                      <span class="truncate lm-t-base font-medium text-ink">{{ t('extension.title', {}) }}</span>
                    </span>
                    <ChevronRight :size="14" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                  </button>
                </div>

                <!-- Environment -->
                <div class="mt-4 rounded-[14px] border border-line bg-surface px-[18px] py-3.5" data-testid="settings-environment">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="lm-t-base font-semibold text-ink-soft">{{ t('settings.about.environmentTitle', {}) }}</span>
                    <div class="flex items-center gap-2.5">
                      <span v-if="envCopyError" class="lm-t-label text-danger" data-testid="settings-env-copy-error">{{ t('settings.about.copyFailed', {}) }}</span>
                      <button
                        type="button"
                        class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 lm-t-label text-muted transition-colors hover:bg-hover hover:text-ink"
                        :title="t('settings.about.hint', {})"
                        :aria-label="t('settings.about.copy', {})"
                        data-testid="settings-copy-env"
                        @click="copyEnvironmentInfo"
                      >
                        <Check v-if="copiedEnv" :size="12" :stroke-width="2" class="text-success" aria-hidden="true" />
                        {{ copiedEnv ? t('webui.settings.copiedLabel', {}) : t('settings.about.copy', {}) }}
                      </button>
                    </div>
                  </div>
                  <dl class="mt-3 grid grid-cols-1 gap-x-8 gap-y-2 lm-t-label sm:grid-cols-2">
                    <div v-for="field in envFields" :key="field.key" class="flex min-w-0 items-baseline gap-2.5" :class="field.wide ? 'sm:col-span-2' : ''" :data-testid="`settings-env-${field.key}`">
                      <dt class="w-[108px] shrink-0 text-subtle">{{ field.label }}</dt>
                      <dd class="min-w-0 flex-1 break-words text-left font-mono lm-t-label leading-relaxed text-ink-soft [overflow-wrap:anywhere]" :title="field.display">{{ field.display }}</dd>
                    </div>
                  </dl>
                </div>

                <!-- Community & support links -->
                <div class="mt-4">
                  <div class="mb-2 lm-t-base font-semibold text-ink-soft">{{ t('settings.about.linksTitle', {}) }}</div>
                  <div class="flex flex-wrap items-center gap-2" data-testid="settings-about-links">
                    <a
                      v-for="link in communityLinks"
                      :key="link.key"
                      :href="link.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      :data-testid="link.testid"
                      class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 lm-t-label font-medium text-muted transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
                    >
                      <BrandIcon v-if="link.key === 'github' || link.key === 'discord'" :name="link.key" :size="14" />
                      <Bug v-else-if="link.key === 'report'" :size="14" :stroke-width="1.8" aria-hidden="true" />
                      <BookOpen v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
                      <span>{{ t(link.labelKey, {}) }}</span>
                      <ExternalLink :size="12" :stroke-width="2" class="text-subtle" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <!-- Footer -->
        <div data-testid="settings-footer" class="flex shrink-0 flex-wrap items-center gap-3 border-t border-line bg-surface px-6 py-3">
          <div class="min-w-0 flex-1 space-y-1.5">
            <p v-if="saveError" role="alert" data-testid="app-settings-error" class="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 lm-t-label leading-snug text-danger">{{ saveError }}</p>
            <span v-if="isDirty" class="inline-flex items-center gap-2 lm-t-label font-medium text-amber" data-testid="settings-unsaved-count">
              <span class="size-1.5 rounded-full bg-amber" aria-hidden="true" />{{ t('webui.settings.unsavedCount', { count: unsavedCount }) }}
            </span>
          </div>

          <div v-if="(activeSection === 'about') && !isDirty && !saving" class="ml-auto flex items-center">
            <button
              type="button"
              class="h-[38px] rounded-[9px] border border-line-strong bg-surface px-4 lm-t-base font-medium text-ink-soft transition-colors hover:bg-hover"
              data-testid="app-settings-close-footer"
              @click="requestClose"
            >{{ t('common.actions.close', {}) }}</button>
          </div>
          <div v-else class="ml-auto flex items-center gap-2.5">
            <button
              type="button"
              class="h-[38px] rounded-[9px] border border-line-strong bg-surface px-4 lm-t-base font-medium text-ink-soft transition-colors hover:bg-hover disabled:opacity-50"
              :disabled="saving"
              data-testid="app-settings-cancel"
              @click="requestClose"
            >{{ t('common.actions.cancel', {}) }}</button>
            <button
              type="button"
              class="h-[38px] rounded-[9px] border px-4 lm-t-base transition-colors disabled:pointer-events-none"
              :class="isDirty && !saving ? 'border-accent bg-accent font-semibold text-accent-ink hover:opacity-90' : 'border-line bg-surface-2 font-medium text-muted'"
              :disabled="!isDirty || saving || Boolean(orgClientError)"
              data-testid="app-settings-apply"
              @click="onSave"
            >{{ saving ? t('webui.settings.saving', {}) : t('webui.settings.saveChanges', {}) }}</button>
          </div>
        </div>

        <!-- Backup import confirmation -->
        <div v-if="backupImportConfirmOpen" class="absolute inset-0 z-20 grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="settings-backup-import-backdrop">
          <div
            ref="backupConfirmCardEl"
            role="alertdialog"
            aria-modal="true"
            :aria-label="t('settings.backup.importConfirm', {})"
            data-testid="settings-backup-import-confirm"
            class="w-full max-w-[420px] rounded-[14px] border border-line-strong bg-[var(--lm-menu-bg)] p-5 shadow-[var(--lm-menu-shadow)]"
          >
            <p class="lm-t-dialog font-semibold text-ink">{{ t('settings.backup.importConfirm', {}) }}</p>
            <p v-if="pendingBackupFile" class="mt-1.5 truncate font-mono lm-t-label text-subtle">{{ pendingBackupFile.name }}</p>
            <p class="mt-3 rounded-lg border border-amber/25 bg-amber/10 px-3 py-2 lm-t-label leading-relaxed text-amber">{{ t('webui.settings.backupImportRestartNote', {}) }}</p>
            <div class="mt-4 flex items-center justify-end gap-2.5">
              <button
                ref="backupImportCancelEl"
                type="button"
                class="h-[36px] rounded-[9px] border border-line-strong bg-surface px-3.5 lm-t-base font-medium text-ink-soft transition-colors hover:bg-hover disabled:opacity-50"
                :disabled="backupBusy"
                data-testid="settings-backup-import-cancel"
                @click="closeBackupImportConfirm"
              >{{ t('common.actions.cancel', {}) }}</button>
              <button
                type="button"
                class="h-[36px] rounded-[9px] bg-accent px-3.5 lm-t-base font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
                :disabled="backupBusy"
                data-testid="settings-backup-import-accept"
                @click="confirmImportBackup"
              >{{ t('common.actions.confirm', {}) }}</button>
            </div>
          </div>
        </div>

        <!-- Secondary discard confirmation -->
        <div v-if="discardConfirmOpen" class="absolute inset-0 z-20 grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="settings-discard-backdrop">
          <div
            ref="discardCardEl"
            role="alertdialog"
            aria-modal="true"
            :aria-label="pendingAfterClose === 'switch-legacy' ? t('settings.webuiUiMode.switchDiscardTitle', {}) : t('webui.settings.discardTitle', {})"
            data-testid="settings-discard-confirm"
            class="w-full max-w-[360px] rounded-[14px] border border-line-strong bg-[var(--lm-menu-bg)] p-5 shadow-[var(--lm-menu-shadow)]"
          >
            <p class="lm-t-dialog font-semibold text-ink">
              {{ pendingAfterClose === 'switch-legacy' ? t('settings.webuiUiMode.switchDiscardTitle', {}) : t('webui.settings.discardTitle', {}) }}
            </p>
            <div class="mt-4 flex items-center justify-end gap-2.5">
              <button
                ref="discardCancelEl"
                type="button"
                class="h-[36px] rounded-[9px] border border-line-strong bg-surface px-3.5 lm-t-base font-medium text-ink-soft transition-colors hover:bg-hover"
                data-testid="settings-discard-cancel"
                @click="discardConfirmOpen = false"
              >{{ t('common.actions.cancel', {}) }}</button>
              <button
                type="button"
                class="h-[36px] rounded-[9px] bg-danger-solid px-3.5 lm-t-base font-semibold text-danger-solid-ink transition-opacity hover:opacity-90"
                data-testid="settings-discard-accept"
                @click="discardChanges"
              >{{ pendingAfterClose === 'switch-legacy' ? t('settings.webuiUiMode.switchDiscardAccept', {}) : t('webui.settings.discardConfirm', {}) }}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
      <!-- Sidecar migration confirm dialog -->
    <div v-if="sidecarMigrateOpen" class="fixed inset-0 z-[250] grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="sidecar-migrate-backdrop" @pointerdown.self="closeSidecarMigrate">
      <div ref="sidecarMigrateCardEl" role="alertdialog" aria-modal="true" :aria-label="t('webui.settings.sidecarMigrateConfirmTitle', {})" data-testid="sidecar-migrate-dialog" class="w-full max-w-[520px] rounded-[16px] border border-line-strong bg-[var(--lm-menu-bg)] p-5 shadow-[var(--lm-menu-shadow)]" @keydown.stop>
        <h3 class="lm-t-dialog font-semibold text-ink">{{ t('webui.settings.sidecarMigrateConfirmTitle', {}) }}</h3>
        <label for="settings-sidecar-direction" class="mt-3 block lm-t-label font-medium text-ink-soft">{{ t('webui.settings.sidecarMigrateDirection', {}) }}</label>
        <select id="settings-sidecar-direction" v-model="sidecarDir" class="mt-1.5 h-10 w-full rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 lm-t-label text-ink" data-testid="sidecar-migrate-direction">
          <option value="to_centralized">{{ t('webui.settings.dirToCentralized', {}) }}</option>
          <option value="to_alongside">{{ t('webui.settings.dirToAlongside', {}) }}</option>
          <option value="relocate_root">{{ t('webui.settings.dirRelocate', {}) }}</option>
        </select>
        <label v-if="sidecarDir === 'relocate_root'" for="settings-sidecar-old-root" class="mt-3 block lm-t-label font-medium text-ink-soft">{{ t('webui.settings.sidecarOldRootLabel', {}) }}</label>
        <input v-if="sidecarDir === 'relocate_root'" id="settings-sidecar-old-root" v-model="sidecarOldRoot" type="text" class="mt-1.5 h-10 w-full rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-label text-ink" data-testid="sidecar-migrate-old-root" />
        <p class="mt-3 rounded-lg border border-amber/25 bg-amber/10 px-3 py-2 lm-t-label leading-relaxed text-amber">{{ t('webui.settings.sidecarMigrateConfirmNote', {}) }}</p>
        <p v-if="sidecarResult" role="status" class="mt-3 lm-t-label font-medium" :class="sidecarResult.ok ? 'text-success' : 'text-danger'" data-testid="sidecar-migrate-result">{{ sidecarResult.text }}</p>
        <div class="mt-4 flex items-center justify-end gap-2.5">
          <button ref="sidecarMigrateCancelEl" type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-4 lm-t-label font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="sidecarMigrateBusy" data-testid="sidecar-migrate-cancel" @click="closeSidecarMigrate">{{ t('common.actions.cancel', {}) }}</button>
          <button type="button" class="h-9 rounded-[9px] bg-accent px-4 lm-t-label font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50" :disabled="sidecarMigrateBusy" data-testid="sidecar-migrate-confirm" @click="confirmSidecarMigrate">{{ t('webui.settings.startMigration', {}) }}</button>
        </div>
      </div>
    </div>

    <ModelRootsDialog :open="rootsManagerOpen" :standalone="ui.standalone" @close="rootsManagerOpen = false" @saved="onRootsManagerSaved" />
</Teleport>
</template>
