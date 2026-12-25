<script setup lang="ts">
import { type Component, computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  Cpu,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  Info,
  LifeBuoy,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Stethoscope,
  Sun,
  X,
} from '@lucide/vue'
import { AVAILABLE_LOCALES, loadI18n, normalizeLocale, t } from '@/i18n'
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
import { fetchMetadataArchiveStatus, fetchRootList, removeMetadataArchive, startMetadataArchiveDownload, type RootKind } from '@/api/settingsExtras'
import { assignLocation } from '@/lib/navigation'
import { useUiStore } from '@/stores/ui'
import ThemePresetPicker from '@/components/ThemePresetPicker.vue'
import type { ThemeMode } from '@/runtime/theme'

type UiMode = 'next' | 'legacy'
type SectionId = 'general' | 'interface' | 'library' | 'organization' | 'nodes' | 'about'
type SwitchKey = 'show_quantization_on_card' | 'blur_mature_content' | 'show_only_sfw' | 'auto_download_example_images' | 'optimize_example_images' | 'unsorted_fallback_enabled' | 'autoplay_video_previews' | 'card_preview_cycle' | 'proxy_enabled' | 'backup_auto_enabled' | 'show_version_on_card' | 'group_by_model' | 'use_new_license_icons' | 'include_trigger_words' | 'hide_early_access_updates' | 'hide_paid_updates' | 'price_tracking_enabled' | 'enable_civarchive_api' | 'enable_openmodeldb_api' | 'skip_previously_downloaded_model_versions'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const ui = useUiStore()
const dialogEl = ref<HTMLElement | null>(null)
const searchInputEl = ref<HTMLInputElement | null>(null)
const discardCardEl = ref<HTMLElement | null>(null)
const discardCancelEl = ref<HTMLButtonElement | null>(null)
const activeSection = ref<SectionId>('general')
const saving = ref(false)
const saveError = ref('')
const failedKeys = ref<string[]>([])
const discardConfirmOpen = ref(false)
const searchQuery = ref('')
const searchOpen = ref(false)
const highlightedField = ref('')
const appVersion = ref('')
const modelOptions = ref<string[]>([])
const loraRoots = ref<string[]>([])
const comfyFeedback = ref<{ text: string; ok: boolean } | null>(null)
const pendingAfterClose = ref<'none' | 'organizer'>('none')
let rootsSeq = 0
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

const NON_SECRET_FIELDS = [
  'webui_ui_mode',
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
  'proxy_enabled',
  'proxy_type',
  'proxy_host',
  'proxy_port',
  'proxy_username',
  'backup_auto_enabled',
  'backup_retention_count',
  'model_name_display',
  'card_info_display',
  'model_card_footer_action',
  'card_preview_cycle_interval',
  'show_version_on_card',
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
  card_info_display: 'always',
  model_card_footer_action: 'replace_preview',
  card_preview_cycle_interval: '2',
  show_version_on_card: true,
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
}

interface SelectOpt { value: string; label: string }
interface RowDef { key: NonSecretKey; kind: 'select' | 'switch'; label: string; options?: SelectOpt[] }
interface CellDef { key: NonSecretKey; kind: 'select' | 'switch' | 'range'; label: string; options?: SelectOpt[] }

const draft = reactive<Record<NonSecretKey, string | boolean>>(Object.assign({
  webui_ui_mode: 'next',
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
const archiveStatus = ref<{ isAvailable: boolean; isEnabled: boolean; sizeLabel: string } | null>(null)
const archiveBusy = ref(false)
const archiveStatusMsg = ref('')
const archiveStatusOk = ref(true)
const archiveProgressText = ref('')
const baseline = ref<Record<NonSecretKey, string | boolean>>({ ...draft })

const inputCls = 'h-10 rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 text-[13px] text-ink outline-none transition-colors focus:border-accent'
const inputMonoCls = 'h-10 rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 font-mono text-[12.5px] text-ink outline-none transition-colors placeholder:font-sans placeholder:text-subtle focus:border-accent'

const navGroups = computed(() => [
  {
    label: t('webui.settings.groupWorkspace', {}),
    items: [
      { id: 'general' as SectionId, label: t('settings.nav.general', {}), icon: SlidersHorizontal },
      { id: 'interface' as SectionId, label: t('settings.nav.interface', {}), icon: Palette },
    ],
  },
  {
    label: t('webui.settings.groupLibraryMaintenance', {}),
    items: [
      { id: 'library' as SectionId, label: t('settings.nav.library', {}), icon: FolderOpen },
      { id: 'organization' as SectionId, label: t('settings.nav.organization', {}), icon: FolderTree },
      ...(!ui.standalone ? [{ id: 'nodes' as SectionId, label: t('settings.nav.comfyuiNodes', {}), icon: Cpu }] : []),
      { id: 'about' as SectionId, label: t('settings.nav.about', {}), icon: Info },
    ],
  },
])
const navSections = computed(() => navGroups.value.flatMap((g) => g.items))

const bridgeNewTabHint = computed(() => t('webui.settings.bridgeNewTabHint', {}))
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
  return n
})
const examplePathInvalid = computed(() => Boolean(saveError.value) && failedKeys.value.includes('example_images_path'))
const settingsFilePath = computed(() => String(ui.settings.settings_file || ''))
const shortAppVersion = computed(() => (appVersion.value ? 'v' + appVersion.value.replace(/^v/, '').split('-')[0] : ''))

interface IndexedField {
  fieldId: string
  section: SectionId
  label: string
}

const fieldIndex = computed<IndexedField[]>(() => {
  const items: IndexedField[] = [
  { fieldId: 'webui_ui_mode', section: 'general', label: t('webui.settings.uiModeLabel', {}) },
  { fieldId: 'language', section: 'general', label: t('common.language.select', {}) },
  { fieldId: 'civitai_api_key', section: 'general', label: t('settings.civitaiApiKey', {}) },
  { fieldId: 'huggingface_api_key', section: 'general', label: t('settings.huggingfaceApiKey', {}) },
  { fieldId: 'llm_provider', section: 'general', label: t('settings.aiProvider.provider', {}) },
  { fieldId: 'llm_model', section: 'general', label: t('settings.aiProvider.model', {}) },
  { fieldId: 'llm_api_base', section: 'general', label: t('settings.aiProvider.apiBase', {}) },
  { fieldId: 'llm_api_key', section: 'general', label: t('settings.aiProvider.apiKey', {}) },
  { fieldId: 'theme_mode', section: 'interface', label: t('header.theme.appearance', {}) },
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
  { fieldId: 's2w_node_classes', section: 'nodes', label: t('settings.sendToWorkflowExclusions.nodeClasses.label', {}) },
  { fieldId: 's2w_title_patterns', section: 'nodes', label: t('settings.sendToWorkflowExclusions.titlePatterns.label', {}) },
  { fieldId: 'model_name_display', section: 'interface', label: t('settings.layoutSettings.modelNameDisplay', {}) },
  { fieldId: 'card_info_display', section: 'interface', label: t('settings.layoutSettings.cardInfoDisplay', {}) },
  { fieldId: 'model_card_footer_action', section: 'interface', label: t('settings.layoutSettings.modelCardFooterAction', {}) },
  { fieldId: 'card_preview_cycle_interval', section: 'interface', label: t('settings.cardPreview.cycleInterval', {}) },
  { fieldId: 'show_version_on_card', section: 'interface', label: t('settings.layoutSettings.showVersionOnCard', {}) },
  { fieldId: 'group_by_model', section: 'interface', label: t('settings.layoutSettings.groupByModel', {}) },
  { fieldId: 'use_new_license_icons', section: 'interface', label: t('settings.licenseIcons.useNewStyle', {}) },
  { fieldId: 'mature_blur_level', section: 'interface', label: t('settings.contentFiltering.matureBlurThreshold', {}) },
  { fieldId: 'lora_syntax_format', section: 'interface', label: t('settings.misc.loraSyntaxFormat', {}) },
  { fieldId: 'include_trigger_words', section: 'interface', label: t('settings.misc.includeTriggerWords', {}) },
  { fieldId: 'card_blur_amount', section: 'interface', label: t('settings.layoutSettings.cardBlurAmount', {}) },
  { fieldId: 'tag_sort_order', section: 'interface', label: t('settings.tagSortOrder.title', {}) },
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
  ]
  return items.filter((entry) => {
    if (entry.fieldId === 'example_images_local_root') return draft.example_images_open_mode !== 'system'
    if (entry.fieldId === 'example_images_open_uri_template') return draft.example_images_open_mode === 'uri_template'
    if (entry.fieldId === 'aria2c_path') return draft.download_backend === 'aria2'
    if (entry.fieldId === 'price_check_ttl_hours') return Boolean(draft.price_tracking_enabled)
    if (['proxy_type', 'proxy_host', 'proxy_port', 'proxy_username', 'proxy_password'].includes(entry.fieldId)) return Boolean(draft.proxy_enabled)
    if (entry.section === 'nodes') return !ui.standalone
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

const switchRows = computed<{ key: SwitchKey; label: string }[]>(() => [
  { key: 'show_quantization_on_card', label: t('settings.layoutSettings.showQuantizationOnCard', {}) },
  { key: 'blur_mature_content', label: t('settings.contentFiltering.blurNsfwContent', {}) },
  { key: 'show_only_sfw', label: t('settings.contentFiltering.showOnlySfw', {}) },
])

function syncDraft(): void {
  const s = ui.settings
  draft.webui_ui_mode = 'next'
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
  loraRoots.value = []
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
  archiveStatus.value = null
  archiveStatusMsg.value = ''
  archiveStatusOk.value = true
  archiveProgressText.value = ''
  baseline.value = { ...draft }
  saveError.value = ''
  failedKeys.value = []
  discardConfirmOpen.value = false
  searchQuery.value = ''
  searchOpen.value = false
}

function normalizeSection(value: string): SectionId {
  const allowed: SectionId[] = ['general', 'interface', 'library', 'organization', ...(ui.standalone ? [] : (['nodes'] as SectionId[])), 'about']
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
  activeSection.value = normalizeSection(ui.settingsNavRequest.section || 'general')
  const fieldId = ui.settingsNavRequest.fieldId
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

function discardChanges(): void {
  const nextAction = pendingAfterClose.value
  pendingAfterClose.value = 'none'
  discardConfirmOpen.value = false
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

function classicBridgeHref(open: string, targetId?: string): string {
  const base = classicModalHref(open)
  if (!targetId) return base
  return `${base}&settings_target=${encodeURIComponent(targetId)}`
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

async function loadLoraRoots(): Promise<void> {
  const seq = ++rootsSeq
  try {
    const res = await fetchLoraRoots()
    if (seq !== rootsSeq) return
    const roots = Array.isArray(res?.roots) ? res.roots : []
    const detailPaths = Array.isArray(res?.root_details) ? res.root_details.map((d) => d.path).filter(Boolean) : []
    loraRoots.value = roots.length ? roots : detailPaths
  } catch {
    if (seq === rootsSeq) loraRoots.value = []
  }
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
    if (searchQuery.value) {
      searchQuery.value = ''
      searchOpen.value = false
      return
    }
    requestClose()
    return
  }
  if (event.key === 'Tab') {
    const root = discardConfirmOpen.value ? discardCardEl.value : backupImportConfirmOpen.value ? backupConfirmCardEl.value : dialogEl.value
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
  const parts: string[] = ['border-line']
  const desktopLastTwo = total % 2 === 0 && idx >= total - 2
  if (!desktopLastTwo && idx !== total - 1) parts.push('border-b border-line')
  if (idx === total - 2 && total % 2 === 1) parts.push('border-b border-line')
  if (idx % 2 === 0 && idx !== total - 1) parts.push('sm:border-r')
  if (idx === total - 2) parts.push('max-[639px]:border-b max-[639px]:border-line')
  return parts.join(' ')
}

const layoutCells = computed<CellDef[]>(() => [
  { key: 'model_name_display', kind: 'select', label: t('settings.layoutSettings.modelNameDisplay', {}), options: optsOf('', [['model_name', 'settings.layoutSettings.modelNameDisplayOptions.modelName'], ['file_name', 'settings.layoutSettings.modelNameDisplayOptions.fileName']]) },
  { key: 'card_info_display', kind: 'select', label: t('settings.layoutSettings.cardInfoDisplay', {}), options: optsOf('', [['always', 'settings.layoutSettings.cardInfoDisplayOptions.always'], ['hover', 'settings.layoutSettings.cardInfoDisplayOptions.hover']]) },
  { key: 'model_card_footer_action', kind: 'select', label: t('settings.layoutSettings.modelCardFooterAction', {}), options: optsOf('', [['example_images', 'settings.layoutSettings.modelCardFooterActionOptions.exampleImages'], ['replace_preview', 'settings.layoutSettings.modelCardFooterActionOptions.replacePreview']]) },
  { key: 'card_preview_cycle_interval', kind: 'select', label: t('settings.cardPreview.cycleInterval', {}), options: ['0.5', '1', '1.5', '2', '2.5', '3'].map((v) => ({ value: v, label: v + 's' })) },
  { key: 'show_version_on_card', kind: 'switch', label: t('settings.layoutSettings.showVersionOnCard', {}) },
  { key: 'group_by_model', kind: 'switch', label: t('settings.layoutSettings.groupByModel', {}) },
  { key: 'use_new_license_icons', kind: 'switch', label: t('settings.licenseIcons.useNewStyle', {}) },
  { key: 'card_blur_amount', kind: 'range', label: t('settings.layoutSettings.cardBlurAmount', {}) },
])

const contentRows = computed<RowDef[]>(() => [
  { key: 'mature_blur_level', kind: 'select', label: t('settings.contentFiltering.matureBlurThreshold', {}), options: optsOf('', [['PG13', 'settings.contentFiltering.matureBlurThresholdOptions.pg13'], ['R', 'settings.contentFiltering.matureBlurThresholdOptions.r'], ['X', 'settings.contentFiltering.matureBlurThresholdOptions.x'], ['XXX', 'settings.contentFiltering.matureBlurThresholdOptions.xxx']]) },
  { key: 'lora_syntax_format', kind: 'select', label: t('settings.misc.loraSyntaxFormat', {}), options: optsOf('', [['full', 'settings.misc.loraSyntaxFormatOptions.full'], ['legacy', 'settings.misc.loraSyntaxFormatOptions.legacy']]) },
  { key: 'include_trigger_words', kind: 'switch', label: t('settings.misc.includeTriggerWords', {}) },
])

const versionRows = computed<RowDef[]>(() => [
  { key: 'version_grouping', kind: 'select', label: t('settings.versionGrouping.label', {}), options: optsOf('', [['same_base', 'settings.versionGrouping.options.sameBase'], ['any', 'settings.versionGrouping.options.any']]) },
  { key: 'hide_early_access_updates', kind: 'switch', label: t('settings.hideEarlyAccessUpdates.label', {}) },
  { key: 'hide_paid_updates', kind: 'switch', label: t('settings.hidePaidUpdates.label', {}) },
  { key: 'price_tracking_enabled', kind: 'switch', label: t('settings.priceTracking.enabled', {}) },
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

const compactSelectCls = 'h-9 w-full appearance-none rounded-[8px] border border-line-strong bg-[var(--lm-input)] pl-2.5 pr-8 text-[12.5px] text-ink outline-none focus:border-accent'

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

function parseLines(text: string): string[] {
  const parts = text.split(/[\n,]+/).map((p) => p.trim()).filter(Boolean)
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
  if (!isDirty.value || saving.value) return
  const payload = buildPayload()
  const modeChanged = typeof payload.webui_ui_mode === 'string' && payload.webui_ui_mode !== 'next'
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
    if (modeChanged) {
      assignLocation(runtime.url('/loras'))
      return
    }
    syncDraft()
    emit('close')
  } catch (error) {
    failedKeys.value = Object.keys(payload)
    saveError.value = (error as Error)?.message || t('webui.settings.saveFailed', {})
    saving.value = false
    if ('example_images_path' in payload) activeSection.value = 'library'
  }
}

function classicModalHref(open: string): string {
  const base = runtime.legacyUrl('/loras')
  return `${base}${base.includes('?') ? '&' : '?'}open=${encodeURIComponent(open)}`
}

async function onOpenSettingsLocation(): Promise<void> {
  saveError.value = ''
  try {
    const res = await openSettingsLocation()
    const path = res?.path || settingsFilePath.value
    if (res?.success !== false && path && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(path)
      } catch {
        // Clipboard permission denied: path is still visible in sidebar/About.
      }
    }
    if (res && res.success === false) {
      saveError.value = res.error || t('webui.settings.saveFailed', {})
    }
  } catch (error) {
    saveError.value = (error as Error)?.message || t('webui.settings.saveFailed', {})
  }
}

function onProviderChange(): void {
  const p = AI_PROVIDERS.find((item) => item.id === draft.llm_provider)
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

watch(
  () => activeSection.value,
  (sec) => {
    if (sec === 'about') ensureVersionLoaded()
    if (sec === 'library') { void loadLoraRoots(); void loadDefaultRootOptions(); void loadArchiveStatus() }
    if (sec === 'general') void loadBackupStatus()
    if (sec === 'organization') void loadBaseModelOptions()
    comfyFeedback.value = null
  },
)

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      syncDraft()
      applyNavRequest()
      if (activeSection.value === 'library') { void loadLoraRoots(); void loadDefaultRootOptions(); void loadArchiveStatus() }
      if (activeSection.value === 'general') void loadBackupStatus()
      if (activeSection.value === 'organization') void loadBaseModelOptions()
      void loadModelsForProvider()
      ensureVersionLoaded()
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
              <SlidersHorizontal :size="17" :stroke-width="1.8" />
            </span>
            <h2 class="hidden text-[18px] font-semibold tracking-[-0.02em] text-ink-strong sm:block">{{ t('common.actions.settings', {}) }}</h2>
          </div>

          <div class="relative mx-auto w-full max-w-[360px]">
            <Search :size="15" :stroke-width="1.8" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
            <input
              ref="searchInputEl"
              v-model="searchQuery"
              type="text"
              autocomplete="off"
              :placeholder="t('settings.search.placeholder', {})"
              :aria-label="t('settings.search.placeholder', {})"
              data-testid="settings-search"
              class="h-[38px] w-full rounded-[10px] border border-line-strong bg-[var(--lm-input)] pl-9 pr-3 text-[13px] text-ink outline-none placeholder:text-subtle focus:border-accent"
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
                class="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] text-ink hover:bg-hover"
                :data-testid="`settings-search-result-${item.fieldId}`"
                @click="goToField(item)"
              >
                <span class="truncate">{{ item.label }}</span>
                <span class="shrink-0 lm-t-xs text-subtle">{{ navSections.find((s) => s.id === item.section)?.label }}</span>
              </button>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              class="grid size-[38px] place-items-center rounded-[10px] text-muted transition-colors hover:bg-hover hover:text-ink"
              :aria-label="settingsFilePath || 'settings.json'"
              :title="settingsFilePath || 'settings.json'"
              data-testid="settings-header-location"
              @click="onOpenSettingsLocation"
            >
              <Folder :size="17" :stroke-width="1.8" aria-hidden="true" />
            </button>
            <div class="mx-1 h-5 w-px bg-[var(--lm-line-strong)]" aria-hidden="true"></div>
            <button
              type="button"
              class="grid size-[38px] place-items-center rounded-[10px] text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
              :aria-label="t('common.actions.close', {})"
              :disabled="saving"
              data-testid="app-settings-close"
              @click="requestClose"
            >
              <X :size="18" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div class="flex min-h-0 flex-1 flex-col overflow-hidden min-[960px]:flex-row">
          <!-- Left sidebar: nav + bottom settings.json card -->
          <aside class="flex shrink-0 flex-row border-b border-line bg-[var(--lm-rail)] min-[960px]:w-[224px] min-[960px]:flex-col min-[960px]:border-b-0 min-[960px]:border-r" data-testid="settings-sidebar">
            <nav
              aria-label="Settings sections"
              data-testid="settings-nav"
              class="flex min-w-0 flex-1 flex-row gap-1 overflow-x-auto p-2.5 min-[960px]:flex-col min-[960px]:overflow-x-visible min-[960px]:p-3.5"
            >
              <template v-for="(group, gi) in navGroups" :key="group.label">
                <div class="hidden px-2.5 pb-1.5 pt-1 text-[11.5px] font-medium text-subtle min-[960px]:block" :class="gi > 0 ? 'mt-2' : ''">{{ group.label }}</div>
                <button
                  v-for="sec in group.items"
                  :key="sec.id"
                  type="button"
                  :data-testid="`settings-nav-${sec.id}`"
                  :aria-current="activeSection === sec.id ? 'page' : undefined"
                  class="relative flex min-h-[40px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[10px] border px-3 text-left text-[13.5px] transition-colors min-[960px]:min-h-[42px] min-[960px]:w-full"
                  :class="activeSection === sec.id
                    ? 'border-transparent bg-accent-soft font-semibold text-accent min-[960px]:border-accent-border'
                    : 'border-transparent font-medium text-muted hover:bg-hover hover:text-ink'"
                  @click="activeSection = sec.id"
                >
                  <span v-if="activeSection === sec.id" class="hidden absolute -left-[15px] top-2.5 bottom-2.5 w-[3px] rounded-r bg-accent min-[960px]:block" aria-hidden="true" />
                  <component :is="sec.icon" :size="16" :stroke-width="1.7" class="hidden shrink-0 min-[960px]:block" aria-hidden="true" />
                  <span class="whitespace-nowrap">{{ sec.label }}</span>
                </button>
              </template>
            </nav>

            <div class="mt-auto mx-3.5 mb-3.5 hidden flex-col gap-2 rounded-[12px] border border-line bg-surface p-3 min-[960px]:flex">
              <button
                type="button"
                class="flex w-full items-center gap-2 text-left text-[12.5px] font-medium text-ink-soft hover:text-ink"
                :title="settingsFilePath || 'settings.json'"
                data-testid="settings-rail-location"
                @click="onOpenSettingsLocation"
              >
                <FileText :size="14" :stroke-width="1.7" class="shrink-0 text-muted" aria-hidden="true" />
                <span class="flex-1">settings.json</span>
                <FolderOpen :size="13" :stroke-width="1.7" class="shrink-0 text-subtle" aria-hidden="true" />
              </button>
              <div v-if="settingsFilePath" class="truncate font-mono text-[10.5px] text-subtle" :title="settingsFilePath">{{ settingsFilePath }}</div>
              <div class="flex items-center justify-between gap-2 border-t border-line pt-2">
                <span class="shrink-0 text-[11.5px] text-subtle">LoRA Manager</span>
                <span v-if="shortAppVersion" class="shrink-0 font-mono text-[11px] text-muted" data-testid="settings-rail-version">{{ shortAppVersion }}</span>
              </div>
            </div>
          </aside>

          <!-- Main scrollable content -->
          <div data-testid="settings-main" class="min-h-0 flex-1 overflow-y-auto px-[30px] py-5 max-[959px]:px-4 max-[959px]:py-4">
            <!-- General -->
            <section v-if="activeSection === 'general'" data-testid="settings-panel-general">
              <h3 class="mb-3 text-[21px] font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.general', {}) }}</h3>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('webui.settings.cardInterfaceLanguage', {}) }}</div>

                <div id="settings-field-webui_ui_mode" tabindex="-1" class="flex min-h-[52px] flex-wrap items-center gap-[18px] rounded-lg border-b border-line px-[18px] py-1.5 outline-none" :class="fieldRingClass('webui_ui_mode')">
                  <label class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('webui.settings.uiModeLabel', {}) }}</label>
                  <div class="flex min-w-0 flex-1 items-center">
                    <div class="inline-flex items-center gap-1 rounded-[10px] border border-line-strong bg-[var(--lm-input)] p-1" role="radiogroup" :aria-label="t('webui.settings.uiModeLabel', {})">
                      <button
                        type="button"
                        role="radio"
                        :aria-checked="draft.webui_ui_mode === 'next'"
                        class="flex items-center rounded-[7px] border px-3 py-1.5 text-[12.5px] font-medium transition-colors"
                        :class="draft.webui_ui_mode === 'next' ? 'border-accent-border bg-accent-soft font-semibold text-accent' : 'border-transparent text-muted hover:text-ink'"
                        data-testid="ui-mode-next"
                        @click="draft.webui_ui_mode = 'next'"
                      >{{ t('webui.settings.uiModeNext', {}) }}</button>
                      <button
                        type="button"
                        role="radio"
                        :aria-checked="draft.webui_ui_mode === 'legacy'"
                        class="flex items-center rounded-[7px] border px-3 py-1.5 text-[12.5px] font-medium transition-colors"
                        :class="draft.webui_ui_mode === 'legacy' ? 'border-accent-border bg-accent-soft font-semibold text-accent' : 'border-transparent text-muted hover:text-ink'"
                        data-testid="ui-mode-legacy"
                        @click="draft.webui_ui_mode = 'legacy'"
                      >{{ t('webui.settings.uiModeLegacy', {}) }}</button>
                    </div>
                  </div>
                </div>

                <div class="border-b border-line flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 px-[18px] py-1.5">
                  <label for="settings-field-language" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('common.language.select', {}) }}</label>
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
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5">
                  <label for="settings-field-civitai_host" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.civitaiHost.label', {}) }}</label>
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
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('webui.settings.cardApiKeys', {}) }}</div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 border-b border-line px-[18px] py-1.5">
                  <div class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.civitaiApiKey', {}) }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2.5">
                    <div class="relative flex-1">
                      <input
                        id="settings-field-civitai_api_key"
                        v-model="secretDraft.civitai_api_key"
                        :type="showCivitai ? 'text' : 'password'"
                        autocomplete="off"
                        :placeholder="t('settings.civitaiApiKeyPlaceholder', {})"
                        data-testid="settings-field-civitai_api_key"
                        class="w-full pr-10 font-mono text-[12.5px] placeholder:font-sans placeholder:text-subtle"
                        :class="[inputCls, fieldRingClass('civitai_api_key')]"
                      />
                      <button
                        type="button"
                        class="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-subtle hover:bg-hover hover:text-ink"
                        :aria-label="showCivitai ? 'Hide API key' : 'Show API key'"
                        data-testid="settings-eye-civitai"
                        @click="showCivitai = !showCivitai"
                      >
                        <component :is="showCivitai ? EyeOff : Eye" :size="15" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                    <span v-if="ui.settings.civitai_api_key_set && !secretDraft.civitai_api_key" class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-success/12 px-2.5 text-[11.5px] font-medium text-success">{{ t('settings.civitaiApiKeyConfigured', {}) }}</span>
                  </div>
                </div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 px-[18px] py-1.5">
                  <div class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.huggingfaceApiKey', {}) }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2.5">
                    <div class="relative flex-1">
                      <input
                        id="settings-field-huggingface_api_key"
                        v-model="secretDraft.huggingface_api_key"
                        :type="showHf ? 'text' : 'password'"
                        autocomplete="off"
                        :placeholder="t('settings.huggingfaceApiKeyPlaceholder', {})"
                        data-testid="settings-field-huggingface_api_key"
                        class="w-full pr-10 font-mono text-[12.5px] placeholder:font-sans placeholder:text-subtle"
                        :class="[inputCls, fieldRingClass('huggingface_api_key')]"
                      />
                      <button
                        type="button"
                        class="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-subtle hover:bg-hover hover:text-ink"
                        :aria-label="showHf ? 'Hide token' : 'Show token'"
                        data-testid="settings-eye-hf"
                        @click="showHf = !showHf"
                      >
                        <component :is="showHf ? EyeOff : Eye" :size="15" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                    <span v-if="ui.settings.huggingface_api_key_set && !secretDraft.huggingface_api_key" class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-success/12 px-2.5 text-[11.5px] font-medium text-success">{{ t('settings.huggingfaceApiKeyConfigured', {}) }}</span>
                  </div>
                </div>
              </div>

              <div class="overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-ai-provider-block">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.aiProvider.title', {}) }}</div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 border-b border-line px-[18px] py-1.5">
                  <label for="settings-field-llm_provider" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.provider', {}) }}</label>
                  <div class="relative w-[280px] shrink-0 max-w-full">
                    <select
                      id="settings-field-llm_provider"
                      v-model="draft.llm_provider"
                      data-testid="settings-field-llm_provider"
                      class="w-full appearance-none pr-9"
                      :class="[inputCls, fieldRingClass('llm_provider')]"
                      @change="onProviderChange"
                    >
                      <option v-for="p in AI_PROVIDERS" :key="p.id" :value="p.id">{{ t(`settings.aiProvider.providerOptions.${p.id}`, {}) }}</option>
                    </select>
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 border-b border-line px-[18px] py-1.5">
                  <div class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.model', {}) }}</div>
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
                  <div class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.apiKey', {}) }}</div>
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
                        <component :is="showLlmKey ? EyeOff : Eye" :size="15" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                    <span v-if="ui.settings.llm_api_key_set && !secretDraft.llm_api_key" class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-success/12 px-2.5 text-[11.5px] font-medium text-success">{{ t('settings.aiProvider.apiKeyConfigured', {}) }}</span>
                  </div>
                </div>

                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] py-1.5 px-[18px] py-1.5">
                  <label for="settings-field-llm_api_base" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aiProvider.apiBase', {}) }}</label>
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
                          <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.downloads', {}) }}</div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5" :class="draft.download_backend === 'aria2' ? 'border-b border-line' : ''">
                  <label for="settings-field-download_backend" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.downloadBackend.label', {}) }}</label>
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
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <div v-if="draft.download_backend === 'aria2'" class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5">
                  <label for="settings-field-aria2c_path" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.aria2cPath.label', {}) }}</label>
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
                  <label for="settings-field-proxy_enabled" class="text-[13.5px] font-medium text-ink">{{ t('settings.proxySettings.enableProxy', {}) }}</label>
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft.proxy_enabled ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                <template v-if="draft.proxy_enabled">
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_type" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyType', {}) }}</label>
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
                      <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_host" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyHost', {}) }}</label>
                    <div class="flex min-w-[160px] flex-1 items-center">
                      <input id="settings-field-proxy_host" v-model="draft.proxy_host" type="text" autocomplete="off" :placeholder="t('settings.proxySettings.proxyHostPlaceholder', {})" data-testid="settings-field-proxy_host" class="w-full" :class="[inputMonoCls, fieldRingClass('proxy_host')]" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_port" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyPort', {}) }}</label>
                    <div class="flex min-w-[140px] flex-1 items-center">
                      <input id="settings-field-proxy_port" v-model="draft.proxy_port" type="text" inputmode="numeric" autocomplete="off" :placeholder="t('settings.proxySettings.proxyPortPlaceholder', {})" data-testid="settings-field-proxy_port" class="w-[160px]" :class="[inputMonoCls, fieldRingClass('proxy_port')]" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                    <label for="settings-field-proxy_username" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyUsername', {}) }}</label>
                    <div class="flex min-w-[160px] flex-1 items-center">
                      <input id="settings-field-proxy_username" v-model="draft.proxy_username" type="text" autocomplete="off" :placeholder="t('settings.proxySettings.proxyUsernamePlaceholder', {})" data-testid="settings-field-proxy_username" class="w-full" :class="[inputCls, fieldRingClass('proxy_username')]" />
                    </div>
                  </div>
                  <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] px-[18px] py-1.5">
                    <label for="settings-field-proxy_password" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.proxySettings.proxyPassword', {}) }}</label>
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
                          <component :is="showProxyPwd ? EyeOff : Eye" :size="15" :stroke-width="1.8" aria-hidden="true" />
                        </button>
                      </div>
                      <span v-if="proxyPasswordCleared" class="text-[12px] font-medium text-amber">{{ t('webui.settings.proxyPwdWillClear', {}) }}</span>
                      <span v-else-if="ui.settings.proxy_password_set && !secretDraft.proxy_password" class="inline-flex h-[22px] items-center gap-1.5 rounded-full bg-success/12 px-2.5 text-[11.5px] font-medium text-success">{{ t('settings.civitaiApiKeyConfigured', {}) }}</span>
                      <button
                        v-if="ui.settings.proxy_password_set && !proxyPasswordCleared"
                        type="button"
                        class="h-8 shrink-0 rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-medium text-muted hover:bg-hover hover:text-ink"
                        data-testid="settings-proxy-password-clear"
                        @click="proxyPasswordCleared = true; secretDraft.proxy_password = ''"
                      >{{ t('webui.settings.clearSaved', {}) }}</button>
                    </div>
                  </div>
                </template>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.backup', {}) }}</div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-backup_auto_enabled" class="text-[13.5px] font-medium text-ink">{{ t('settings.backup.autoEnabled', {}) }}</label>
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft.backup_auto_enabled ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                  <label for="settings-field-backup_retention_count" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.backup.retention', {}) }}</label>
                  <div class="flex flex-1 items-center gap-3">
                    <input id="settings-field-backup_retention_count" v-model="draft.backup_retention_count" type="number" min="1" step="1" data-testid="settings-field-backup_retention_count" class="w-[110px]" :class="[inputCls, fieldRingClass('backup_retention_count')]" />
                    <span v-if="backupSnapshotCount !== null" class="text-[12px] text-subtle" data-testid="settings-backup-snapshot-count">{{ t('settings.backup.snapshotCount', {}) }}: <span class="font-mono">{{ backupSnapshotCount }}</span></span>
                  </div>
                </div>
                <div class="px-[18px] py-3">
                  <div class="flex flex-wrap items-center gap-2.5">
                    <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50" :disabled="backupBusy" data-testid="settings-backup-export" @click="onExportBackup">{{ t('settings.backup.exportButton', {}) }}</button>
                    <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50" :disabled="backupBusy" data-testid="settings-backup-import" @click="backupFileInput?.click()">{{ t('settings.backup.importButton', {}) }}</button>
                    <button type="button" class="grid size-9 place-items-center rounded-[9px] border border-line text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50" :aria-label="t('settings.backup.openFolderButton', {})" :title="t('settings.backup.openFolderButton', {})" :disabled="backupBusy" data-testid="settings-backup-open-location" @click="onOpenBackupLocation">
                      <FolderOpen :size="15" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <input ref="backupFileInput" type="file" accept=".zip,application/zip" class="hidden" data-testid="settings-backup-file-input" @change="onBackupFilePicked" />
                  </div>
                  <p v-if="backupFeedback" role="status" data-testid="settings-backup-feedback" class="mt-2.5 text-[12px] leading-snug" :class="backupFeedback.ok ? 'text-success' : 'text-danger'">{{ backupFeedback.text }}</p>
                </div>
              </div>
</section>

            <!-- Interface -->
            <section v-else-if="activeSection === 'interface'" data-testid="settings-panel-interface">
              <h3 class="mb-3.5 text-[21px] font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.interface', {}) }}</h3>

              <div id="settings-field-theme_mode" tabindex="-1" class="mb-3.5 overflow-hidden rounded-[14px] border border-line bg-surface outline-none" :class="fieldRingClass('theme_mode')">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line px-[18px] py-2.5">
                  <span class="text-[13.5px] font-medium text-ink">{{ t('header.theme.appearance', {}) }}</span>
                  <div class="inline-flex items-center gap-0.5 rounded-[9px] border border-line-strong bg-[var(--lm-input)] p-1" role="group" :aria-label="t('header.theme.appearance', {})">
                    <button
                      v-for="m in themeModes"
                      :key="m.id"
                      type="button"
                      :data-testid="`settings-theme-${m.id}`"
                      :aria-pressed="ui.themeMode === m.id ? 'true' : 'false'"
                      class="flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12.5px] transition-colors"
                      :class="ui.themeMode === m.id ? 'bg-accent-soft font-semibold text-accent' : 'font-medium text-muted hover:text-ink'"
                      @click="ui.setThemeMode(m.id)"
                    >
                      <component :is="m.icon" :size="13" :stroke-width="1.8" aria-hidden="true" />
                      <span>{{ t(m.labelKey, {}) }}</span>
                    </button>
                  </div>
                </div>
                <div class="px-[18px] py-3">
                  <div class="mb-2.5 text-[12px] font-medium text-muted">{{ t('header.theme.presets', {}) }}</div>
                  <ThemePresetPicker />
                </div>
              </div>

              <div class="grid grid-cols-1 overflow-hidden rounded-[14px] border border-line bg-surface sm:grid-cols-2" data-testid="settings-display-content-card">
                <div class="flex min-h-[50px] items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 sm:border-r">
                  <label for="settings-field-display_density" class="text-[13px] font-medium text-ink">{{ t('settings.layoutSettings.displayDensity', {}) }}</label>
                  <div class="relative w-[126px] shrink-0">
                    <select
                      id="settings-field-display_density"
                      v-model="draft.display_density"
                      data-testid="settings-field-display_density"
                      class="h-9 w-full appearance-none rounded-[8px] border border-line-strong bg-[var(--lm-input)] pl-2.5 pr-8 text-[12.5px] text-ink outline-none focus:border-accent"
                      :class="fieldRingClass('display_density')"
                    >
                      <option value="default">{{ t('settings.layoutSettings.displayDensityOptions.default', {}) }}</option>
                      <option value="medium">{{ t('settings.layoutSettings.displayDensityOptions.medium', {}) }}</option>
                      <option value="compact">{{ t('settings.layoutSettings.displayDensityOptions.compact', {}) }}</option>
                    </select>
                    <ChevronDown :size="13" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>

                <div
                  v-for="cell in [
                    { key: 'show_quantization_on_card', label: t('settings.layoutSettings.showQuantizationOnCard', {}), cls: 'border-b border-line' },
                    { key: 'blur_mature_content', label: t('settings.contentFiltering.blurNsfwContent', {}), cls: 'border-b border-line sm:border-r' },
                    { key: 'show_only_sfw', label: t('settings.contentFiltering.showOnlySfw', {}), cls: 'border-b border-line' },
                    { key: 'autoplay_video_previews', label: t('settings.videoSettings.autoplayVideoPreviews', {}), cls: 'max-[639px]:border-b max-[639px]:border-line sm:border-r' },
                    { key: 'card_preview_cycle', label: t('settings.cardPreview.cycleOnHover', {}), cls: '' },
                  ]"
                  :key="cell.key"
                  class="flex min-h-[50px] items-center justify-between gap-3 px-[18px] py-2.5"
                  :class="cell.cls"
                >
                  <label :for="`settings-field-${cell.key}`" class="text-[13px] font-medium text-ink">{{ cell.label }}</label>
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft[cell.key as SwitchKey] ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
              </div>

              <div class="mt-3.5 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-layout-extra">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.layoutSettings', {}) }}</div>
                <div class="grid grid-cols-1 sm:grid-cols-2">
                <div
                  v-for="(cell, idx) in layoutCells"
                  :key="cell.key"
                  class="flex min-h-[50px] items-center justify-between gap-3 px-[18px] py-2.5"
                  :class="gridCellClass(idx, layoutCells.length)"
                >
                  <label :for="`settings-field-${cell.key}`" class="text-[13px] font-medium text-ink">{{ cell.label }}</label>
                  <div v-if="cell.kind === 'select'" class="relative w-[142px] shrink-0">
                    <select :id="`settings-field-${cell.key}`" :value="String(draft[cell.key])" @change="onSelectDraft(cell.key, $event)" :data-testid="`settings-field-${cell.key}`" :class="compactSelectCls">
                      <option v-for="o in cell.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="13" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                  <div v-else-if="cell.kind === 'range'" class="flex items-center gap-2">
                    <input :id="`settings-field-${cell.key}`" :value="String(draft[cell.key])" @input="onInputDraft(cell.key, $event)" type="range" min="0" max="20" step="1" :data-testid="`settings-field-${cell.key}`" class="w-[86px] accent-accent" />
                    <span class="w-5 text-right font-mono text-[12px] text-muted">{{ draft[cell.key] }}</span>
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft[cell.key] ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                </div>
              </div>

              <div class="mt-3.5 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-card-content-syntax">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('webui.settings.cardContentSyntax', {}) }}</div>
                <div
                  v-for="(row, rIdx) in contentRows"
                  :key="row.key"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2"
                  :class="row.kind === 'switch' ? 'justify-between' : ''"
                >
                  <label :for="`settings-field-${row.key}`" class="text-[13.5px] font-medium text-ink" :class="row.kind === 'select' ? 'w-[196px] shrink-0 max-[1199px]:w-[170px]' : ''">{{ row.label }}</label>
                  <div v-if="row.kind === 'select'" class="relative w-[210px] shrink-0 max-w-full">
                    <select :id="`settings-field-${row.key}`" :value="String(draft[row.key])" @change="onSelectDraft(row.key, $event)" :data-testid="`settings-field-${row.key}`" class="w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 pr-9 text-[12.5px] text-ink outline-none h-10 focus:border-accent">
                      <option v-for="o in row.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft[row.key] ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] px-[18px] py-2.5">
                  <label for="settings-field-tag_sort_order" class="w-[196px] shrink-0 pt-2 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.tagSortOrder.title', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-tag_sort_order"
                      :value="String(draft.tag_sort_order)"
                      @input="draft.tag_sort_order = ($event.target as HTMLTextAreaElement).value"
                      rows="2"
                      data-testid="settings-field-tag_sort_order"
                      :placeholder="t('settings.tagSortOrder.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('tag_sort_order')"
                    />
                  </div>
                </div>
              </div>
            </section>

            <!-- Library -->
            <section v-else-if="activeSection === 'library'" data-testid="settings-panel-library">
              <h3 class="mb-3 text-[21px] font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.library', {}) }}</h3>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="flex items-center justify-between border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">
                  <span>{{ t('settings.nav.modelPaths', {}) }}</span>
                  <span v-if="loraRoots.length" class="font-mono text-[11.5px] font-normal text-subtle">{{ loraRoots.length }}</span>
                </div>
                <div
                  v-for="(r, idx) in defaultRootRows"
                  :key="r.fieldId"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2"
                >
                  <label :for="`settings-field-${r.fieldId}`" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ r.label }}</label>
                  <div class="relative min-w-[220px] flex-1">
                    <select :id="`settings-field-${r.fieldId}`" :value="String(draft[r.fieldId])" @change="onSelectDraft(r.fieldId, $event)" :data-testid="`settings-field-${r.fieldId}`" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 font-mono text-[12.5px] text-ink outline-none h-10 focus:border-accent', fieldRingClass(r.fieldId)]">
                      <option value="" class="font-sans">{{ t('settings.folderSettings.noDefault', {}) }}</option>
                      <option v-for="o in r.opts" :key="o" :value="o">{{ o }}</option>
                    </select>
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <div class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-unknown_base_model_routing" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.unknownBaseModelRouting.label', {}) }}</label>
                  <div class="relative w-[300px] shrink-0 max-w-full">
                    <select id="settings-field-unknown_base_model_routing" v-model="draft.unknown_base_model_routing" data-testid="settings-field-unknown_base_model_routing" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 text-[12.5px] text-ink outline-none h-10 focus:border-accent', fieldRingClass('unknown_base_model_routing')]">
                      <option value="diffusion_model">{{ t('settings.unknownBaseModelRouting.options.diffusionModel', {}) }}</option>
                      <option value="checkpoint">{{ t('settings.unknownBaseModelRouting.options.checkpoint', {}) }}</option>
                    </select>
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>
                <ul v-if="loraRoots.length" class="max-h-[140px] overflow-y-auto" data-testid="settings-library-roots-list">
                  <li v-for="root in loraRoots" :key="root" class="truncate border-b border-line px-[18px] py-2 font-mono text-[12px] text-ink-soft last:border-b-0" :title="root">{{ root }}</li>
                </ul>
              </div>

<div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.exampleImages', {}) }}</div>

                <div class="flex flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-example_images_path" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.exampleImages.downloadLocation', {}) }}</label>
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
                        class="h-[42px] w-full rounded-[10px] border bg-[var(--lm-input)] pl-10 pr-10 font-mono text-[12.5px] text-ink outline-none transition-colors placeholder:font-sans placeholder:text-subtle focus:border-accent"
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
                  <label :for="`settings-field-${sw.key}`" class="text-[13.5px] font-medium text-ink">{{ sw.label }}</label>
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft[sw.key] ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>

                <div class="flex min-h-[54px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-example_images_open_mode" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.exampleImages.openMode', {}) }}</label>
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
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                  </div>
                </div>

                <div v-if="draft.example_images_open_mode !== 'system'" class="flex min-h-[54px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-example_images_local_root" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.exampleImages.localRoot', {}) }}</label>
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
                  <label for="settings-field-example_images_open_uri_template" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.exampleImages.uriTemplate', {}) }}</label>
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
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.versionScope', {}) }}</div>
                <div
                  v-for="(row, rIdx) in versionRows"
                  :key="row.key"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2"
                  :class="row.kind === 'switch' ? 'justify-between' : ''"
                >
                  <label :for="`settings-field-${row.key}`" class="text-[13.5px] font-medium text-ink" :class="row.kind === 'select' ? 'w-[196px] shrink-0 max-[1199px]:w-[170px]' : ''">{{ row.label }}</label>
                  <div v-if="row.kind === 'select'" class="relative w-[310px] shrink-0 max-w-full">
                    <select :id="`settings-field-${row.key}`" :value="String(draft[row.key])" @change="onSelectDraft(row.key, $event)" :data-testid="`settings-field-${row.key}`" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 text-[12.5px] text-ink outline-none h-10 focus:border-accent', fieldRingClass(row.key)]">
                      <option v-for="o in row.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft[row.key] ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                <div v-if="draft.price_tracking_enabled" class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-1.5">
                  <label for="settings-field-price_check_ttl_hours" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.priceTracking.refreshHours', {}) }}</label>
                  <div class="flex flex-1 items-center">
                    <input id="settings-field-price_check_ttl_hours" v-model="draft.price_check_ttl_hours" type="number" min="1" step="1" data-testid="settings-field-price_check_ttl_hours" class="w-[110px]" :class="[inputCls, fieldRingClass('price_check_ttl_hours')]" />
                  </div>
                </div>
              </div>

              <div class="overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.metadata', {}) }}</div>
                <div
                  v-for="(row, rIdx) in metadataRows"
                  :key="row.key"
                  class="flex min-h-[52px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2"
                  :class="row.kind === 'switch' ? 'justify-between' : ''"
                >
                  <label :for="`settings-field-${row.key}`" class="text-[13.5px] font-medium text-ink" :class="row.kind === 'select' ? 'w-[196px] shrink-0 max-[1199px]:w-[170px]' : ''">{{ row.label }}</label>
                  <div v-if="row.kind === 'select'" class="relative w-[310px] shrink-0 max-w-full">
                    <select :id="`settings-field-${row.key}`" :value="String(draft[row.key])" @change="onSelectDraft(row.key, $event)" :data-testid="`settings-field-${row.key}`" :class="['w-full appearance-none rounded-[9px] border border-line-strong bg-[var(--lm-input)] pl-3 pr-9 text-[12.5px] text-ink outline-none h-10 focus:border-accent', fieldRingClass(row.key)]">
                      <option v-for="o in row.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <ChevronDown :size="14" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft[row.key] ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-metadata_refresh_skip_paths" class="w-[196px] shrink-0 pt-2 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.metadataRefreshSkipPaths.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-metadata_refresh_skip_paths"
                      v-model="metadataSkipText"
                      rows="2"
                      data-testid="settings-field-metadata_refresh_skip_paths"
                      :placeholder="t('settings.metadataRefreshSkipPaths.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('metadata_refresh_skip_paths')"
                    />
                  </div>
                </div>
                <div class="px-[18px] py-3" data-testid="settings-archive-block">
                  <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                    <span class="font-medium text-ink-soft">{{ t('settings.metadataArchive.management', {}) }}</span>
                    <span v-if="archiveStatus" class="font-mono text-[12px] text-muted" data-testid="settings-archive-status">
                      {{ archiveStatus.isAvailable ? t('settings.metadataArchive.statusAvailable', {}) : t('settings.metadataArchive.statusUnavailable', {}) }}<template v-if="archiveStatus.sizeLabel"> · {{ archiveStatus.sizeLabel }}</template>
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-2.5">
                    <button type="button" class="h-9 rounded-[9px] border border-accent-border bg-accent-soft px-3 text-[12.5px] font-semibold text-accent transition-colors hover:opacity-90 disabled:opacity-50" :disabled="archiveBusy" data-testid="settings-archive-download" @click="onDownloadArchive">
                      {{ archiveBusy ? t('settings.metadataArchive.downloadingButton', {}) : t('settings.metadataArchive.downloadButton', {}) }}
                    </button>
                    <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50" :disabled="archiveBusy || !archiveStatus?.isAvailable" data-testid="settings-archive-remove" @click="onRemoveArchive">
                      {{ t('settings.metadataArchive.removeButton', {}) }}
                    </button>
                    <span v-if="archiveProgressText" class="text-[12px] text-muted" data-testid="settings-archive-progress">{{ archiveProgressText }}</span>
                  </div>
                  <p v-if="archiveStatusMsg" role="status" data-testid="settings-archive-feedback" class="mt-2 text-[12px] leading-snug" :class="archiveStatusOk ? 'text-success' : 'text-danger'">{{ archiveStatusMsg }}</p>
                </div>
              </div>
            </section>

            <!-- Organization -->
            <section v-else-if="activeSection === 'organization'" data-testid="settings-panel-organization">
              <h3 class="mb-3 text-[21px] font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.organization', {}) }}</h3>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="flex items-center justify-between gap-3 border-b border-line px-[18px] py-2">
                  <span class="text-[13px] font-semibold text-ink-soft">{{ t('settings.filenameTemplates.title', {}) }}</span>
                  <button
                    type="button"
                    class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-3 text-[12px] font-semibold text-accent transition-colors hover:bg-accent hover:text-accent-ink"
                    data-testid="settings-run-filename-organizer"
                    @click="openFilenameOrganizerFlow"
                  >
                    {{ t('webui.folderOps.filenameTemplate.title', {}) }}
                  </button>
                </div>
                <div
                  v-for="mt in templateTypes"
                  :key="mt.id"
                  class="flex min-h-[54px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2 last:border-b-0"
                >
                  <div class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ mt.label }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2">
                    <div class="flex h-10 min-w-0 flex-1 items-center rounded-[9px] border border-line bg-[var(--lm-input)] px-3 font-mono text-[12.5px]" :title="filenameTemplateFor(mt.id)">
                      <span v-if="filenameTemplateFor(mt.id)" class="truncate text-ink">{{ filenameTemplateFor(mt.id) }}</span>
                      <span v-else class="truncate font-sans text-[13px] text-subtle">{{ t('webui.settings.keepOriginal', {}) }}</span>
                    </div>
                    <a
                      :href="classicBridgeHref('settings', mt.fileTarget)"
                      target="_blank"
                      rel="noopener noreferrer"
                      :title="bridgeNewTabHint"
                      :aria-label="mt.label"
                      :data-testid="`settings-edit-filename-${mt.id}`"
                      class="grid size-9 shrink-0 place-items-center rounded-[9px] border border-line text-muted transition-colors hover:bg-hover hover:text-accent"
                    >
                      <ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </div>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.downloadPathTemplates.title', {}) }}</div>
                <div
                  v-for="mt in templateTypes"
                  :key="mt.id"
                  class="flex min-h-[54px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2 last:border-b-0"
                >
                  <div class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ mt.label }}</div>
                  <div class="flex min-w-[240px] flex-1 items-center gap-2">
                    <div class="flex h-10 min-w-0 flex-1 items-center rounded-[9px] border border-line bg-[var(--lm-input)] px-3 font-mono text-[12.5px] text-ink" :title="pathTemplateFor(mt.id)">
                      <span class="truncate">{{ pathTemplateFor(mt.id) }}</span>
                    </div>
                    <a
                      :href="classicBridgeHref('settings', mt.pathTarget)"
                      target="_blank"
                      rel="noopener noreferrer"
                      :title="bridgeNewTabHint"
                      :aria-label="mt.label"
                      :data-testid="`settings-edit-pathtemplate-${mt.id}`"
                      class="grid size-9 shrink-0 place-items-center rounded-[9px] border border-line text-muted transition-colors hover:bg-hover hover:text-accent"
                    >
                      <ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </div>

                            <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface" data-testid="settings-org-simple-card">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.autoOrganize', {}) }}</div>
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-skip_previously_downloaded_model_versions" class="text-[13.5px] font-medium text-ink">{{ t('settings.skipPreviouslyDownloadedModelVersions.label', {}) }}</label>
                  <button type="button" role="switch" id="settings-field-skip_previously_downloaded_model_versions" data-testid="settings-field-skip_previously_downloaded_model_versions" :aria-checked="draft.skip_previously_downloaded_model_versions ? 'true' : 'false'" class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent" :class="switchBtnClass(draft.skip_previously_downloaded_model_versions)" @click="toggleSwitch('skip_previously_downloaded_model_versions')">
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft.skip_previously_downloaded_model_versions ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-auto_organize_exclusions" class="w-[196px] shrink-0 pt-2 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.autoOrganizeExclusions.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea id="settings-field-auto_organize_exclusions" v-model="autoOrgExclText" rows="2" data-testid="settings-field-auto_organize_exclusions" :placeholder="t('settings.autoOrganizeExclusions.placeholder', {})" class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent" :class="fieldRingClass('auto_organize_exclusions')" />
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-download_skip_base_models" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.downloadSkipBaseModels.label', {}) }}</label>
                  <div class="flex min-w-[240px] flex-1 flex-wrap items-center gap-1.5">
                    <span data-testid="settings-skip-base-chips" class="contents">
                      <span v-for="name in skipBaseModels" :key="name" class="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[12px] text-ink">
                        <span>{{ name }}</span>
                        <button type="button" class="ml-0.5 text-subtle hover:text-danger" :aria-label="'Remove ' + name" :data-testid="`settings-skip-base-remove-${name}`" @click="removeSkipBase(name)"><X :size="11" :stroke-width="2" /></button>
                      </span>
                    </span>
                    <div class="relative">
                      <select id="settings-field-download_skip_base_models" v-model="skipBasePick" data-testid="settings-field-download_skip_base_models" class="h-8 w-[160px] appearance-none rounded-lg border border-line-strong bg-[var(--lm-input)] pl-2.5 pr-7 text-[12px] text-ink outline-none focus:border-accent" @change="addSkipBase">
                        <option value="">+ {{ t('common.actions.add', {}) }}</option>
                        <option v-for="name in remainingBaseOptions" :key="name" :value="name">{{ name }}</option>
                      </select>
                      <ChevronDown :size="12" class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
                    </div>
                  </div>
                </div>
              </div>

<div class="overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="flex min-h-[54px] items-center justify-between gap-4 border-b border-line px-[18px] py-2">
                  <label for="settings-field-unsorted_fallback_enabled" class="text-[13.5px] font-medium text-ink">{{ t('settings.priorityTags.unsortedFallback.label', {}) }}</label>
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
                    <span class="absolute top-[2px] size-4 rounded-full transition-all" :class="draft.unsorted_fallback_enabled ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-muted'" />
                  </button>
                </div>
                <div class="flex min-h-[54px] flex-wrap items-center gap-[18px] border-b border-line px-[18px] py-2">
                  <label for="settings-field-unsorted_fallback_folder" class="w-[196px] shrink-0 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.priorityTags.unsortedFallback.folderLabel', {}) }}</label>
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

                <a :href="classicBridgeHref('settings', 'loraPriorityTagsInput')" target="_blank" rel="noopener noreferrer" :title="bridgeNewTabHint" class="flex min-h-[54px] items-center justify-between gap-3 px-[18px] py-2.5 text-ink transition-colors hover:bg-hover" data-testid="settings-bridge-priority-tags">
                  <span class="text-[13.5px] font-medium text-ink">{{ t('settings.sections.priorityTags', {}) }}</span>
                  <ExternalLink :size="15" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                </a>
              </div>
            </section>

            <!-- ComfyUI Nodes (plugin mode only) -->
            <section v-else-if="activeSection === 'nodes' && !ui.standalone" data-testid="settings-panel-nodes">
              <h3 class="mb-3 text-[21px] font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.comfyuiNodes', {}) }}</h3>

              <div class="mb-3 overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.comfyuiNodes.title', {}) }}</div>
                <div class="px-[18px] py-4">
                  <div class="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      id="settings-field-open_comfyui_settings"
                      data-testid="settings-open-comfyui-settings-btn"
                      class="inline-flex h-10 items-center gap-2 rounded-[10px] bg-accent px-4 text-[13px] font-semibold text-accent-ink transition-opacity hover:opacity-90"
                      @click="onOpenComfyUISettings"
                    >
                      {{ t('settings.comfyuiNodes.openButton', {}) }}
                      <ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <span
                      v-if="comfyFeedback"
                      role="status"
                      data-testid="settings-comfyui-feedback"
                      class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium"
                      :class="comfyFeedback.ok ? 'bg-success/12 text-success' : 'bg-amber/12 text-amber'"
                    >{{ comfyFeedback.text }}</span>
                  </div>
                </div>
              </div>

                            <div class="overflow-hidden rounded-[14px] border border-line bg-surface">
                <div class="border-b border-line px-[18px] py-2 text-[13px] font-semibold text-ink-soft">{{ t('settings.sections.sendToWorkflow', {}) }}</div>
                <div class="flex flex-wrap items-start gap-[18px] border-b border-line px-[18px] py-2.5">
                  <label for="settings-field-s2w_node_classes" class="w-[196px] shrink-0 pt-2 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.sendToWorkflowExclusions.nodeClasses.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-s2w_node_classes"
                      v-model="s2wClassesText"
                      rows="3"
                      data-testid="settings-field-s2w_node_classes"
                      :placeholder="t('settings.sendToWorkflowExclusions.nodeClasses.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('s2w_node_classes')"
                    />
                  </div>
                </div>
                <div class="flex flex-wrap items-start gap-[18px] px-[18px] py-2.5">
                  <label for="settings-field-s2w_title_patterns" class="w-[196px] shrink-0 pt-2 text-[13.5px] font-medium text-ink max-[1199px]:w-[170px]">{{ t('settings.sendToWorkflowExclusions.titlePatterns.label', {}) }}</label>
                  <div class="min-w-[240px] flex-1">
                    <textarea
                      id="settings-field-s2w_title_patterns"
                      v-model="s2wTitlesText"
                      rows="3"
                      data-testid="settings-field-s2w_title_patterns"
                      :placeholder="t('settings.sendToWorkflowExclusions.titlePatterns.placeholder', {})"
                      class="w-full resize-y rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 py-2 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('s2w_title_patterns')"
                    />
                  </div>
                </div>
              </div>

            </section>

            <!-- About -->
            <section v-else data-testid="settings-panel-about">
              <div class="mb-3.5 flex items-center justify-between">
                <h3 class="text-[21px] font-semibold leading-tight tracking-[-0.02em] text-ink-strong">{{ t('settings.nav.about', {}) }}</h3>
                <span v-if="appVersion" class="font-mono text-[12px] text-subtle" data-testid="settings-app-version">{{ appVersion }}</span>
              </div>

              <div class="overflow-hidden rounded-[14px] border border-line bg-surface">
                <a :href="classicModalHref('settings')" target="_blank" rel="noopener noreferrer" :title="bridgeNewTabHint" class="flex min-h-[58px] items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 text-ink transition-colors hover:bg-hover" data-testid="settings-open-full">
                  <span class="flex min-w-0 items-center gap-3">
                    <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-accent" aria-hidden="true"><SlidersHorizontal :size="16" :stroke-width="1.8" /></span>
                    <span class="text-[13.5px] font-medium text-ink">{{ t('webui.settings.fullSettingsLink', {}) }}</span>
                  </span>
                  <ExternalLink :size="15" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                </a>
                <a :href="classicModalHref('help')" target="_blank" rel="noopener noreferrer" :title="bridgeNewTabHint" class="flex min-h-[58px] items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 text-ink transition-colors hover:bg-hover" data-testid="settings-open-help">
                  <span class="flex min-w-0 items-center gap-3">
                    <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-accent" aria-hidden="true"><LifeBuoy :size="16" :stroke-width="1.8" /></span>
                    <span class="text-[13.5px] font-medium text-ink">{{ t('common.actions.help', {}) }}</span>
                  </span>
                  <ExternalLink :size="15" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                </a>
                <a :href="classicModalHref('doctor')" target="_blank" rel="noopener noreferrer" :title="bridgeNewTabHint" class="flex min-h-[58px] items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 text-ink transition-colors hover:bg-hover" data-testid="settings-open-doctor">
                  <span class="flex min-w-0 items-center gap-3">
                    <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-accent" aria-hidden="true"><Stethoscope :size="16" :stroke-width="1.8" /></span>
                    <span class="text-[13.5px] font-medium text-ink">{{ t('doctor.title', {}) }}</span>
                  </span>
                  <ExternalLink :size="15" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                </a>
                <a :href="classicModalHref('update')" target="_blank" rel="noopener noreferrer" :title="bridgeNewTabHint" class="flex min-h-[58px] items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 text-ink transition-colors hover:bg-hover" data-testid="settings-open-update">
                  <span class="flex min-w-0 items-center gap-3">
                    <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-accent" aria-hidden="true"><RefreshCw :size="16" :stroke-width="1.8" /></span>
                    <span class="text-[13.5px] font-medium text-ink">{{ t('update.tabs.updates', {}) }}</span>
                  </span>
                  <ExternalLink :size="15" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                </a>
                <button type="button" class="flex min-h-[58px] w-full items-center justify-between gap-3 px-[18px] py-2.5 text-left text-ink transition-colors hover:bg-hover" data-testid="settings-open-location" @click="onOpenSettingsLocation">
                  <span class="flex min-w-0 items-center gap-3">
                    <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-accent" aria-hidden="true"><FileText :size="16" :stroke-width="1.8" /></span>
                    <span class="font-mono text-[13px] font-medium text-ink">settings.json</span>
                  </span>
                  <span class="flex min-w-0 items-center gap-2 text-muted">
                    <span v-if="settingsFilePath" class="max-w-[260px] truncate font-mono text-[11.5px] text-subtle">{{ settingsFilePath }}</span>
                    <FolderOpen :size="15" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
                  </span>
                </button>
              </div>
            </section>
          </div>
        </div>

        <!-- Footer -->
        <div data-testid="settings-footer" class="flex shrink-0 flex-wrap items-center gap-3 border-t border-line bg-surface px-6 py-3">
          <div class="min-w-0 flex-1 space-y-1.5">
            <p v-if="saveError" role="alert" data-testid="app-settings-error" class="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] leading-snug text-danger">{{ saveError }}</p>
            <span v-if="isDirty" class="inline-flex items-center gap-2 text-[12.5px] font-medium text-amber" data-testid="settings-unsaved-count">
              <span class="size-1.5 rounded-full bg-amber" aria-hidden="true" />{{ t('webui.settings.unsavedCount', { count: unsavedCount }) }}
            </span>
          </div>

          <div v-if="(activeSection === 'about') && !isDirty && !saving" class="ml-auto flex items-center">
            <button
              type="button"
              class="h-[38px] rounded-[9px] border border-line-strong bg-surface px-4 text-[13px] font-medium text-ink-soft transition-colors hover:bg-hover"
              data-testid="app-settings-close-footer"
              @click="requestClose"
            >{{ t('common.actions.close', {}) }}</button>
          </div>
          <div v-else class="ml-auto flex items-center gap-2.5">
            <button
              type="button"
              class="h-[38px] rounded-[9px] border border-line-strong bg-surface px-4 text-[13px] font-medium text-ink-soft transition-colors hover:bg-hover disabled:opacity-50"
              :disabled="saving"
              data-testid="app-settings-cancel"
              @click="requestClose"
            >{{ t('common.actions.cancel', {}) }}</button>
            <button
              type="button"
              class="h-[38px] rounded-[9px] border px-4 text-[13px] transition-colors disabled:pointer-events-none"
              :class="isDirty && !saving ? 'border-accent bg-accent font-semibold text-accent-ink hover:opacity-90' : 'border-line bg-surface-2 font-medium text-muted'"
              :disabled="!isDirty || saving"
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
            <p class="text-[14.5px] font-semibold text-ink">{{ t('settings.backup.importConfirm', {}) }}</p>
            <p v-if="pendingBackupFile" class="mt-1.5 truncate font-mono text-[12px] text-subtle">{{ pendingBackupFile.name }}</p>
            <p class="mt-3 rounded-lg border border-amber/25 bg-amber/10 px-3 py-2 text-[12px] leading-relaxed text-amber">{{ t('webui.settings.backupImportRestartNote', {}) }}</p>
            <div class="mt-4 flex items-center justify-end gap-2.5">
              <button
                ref="backupImportCancelEl"
                type="button"
                class="h-[36px] rounded-[9px] border border-line-strong bg-surface px-3.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-hover disabled:opacity-50"
                :disabled="backupBusy"
                data-testid="settings-backup-import-cancel"
                @click="closeBackupImportConfirm"
              >{{ t('common.actions.cancel', {}) }}</button>
              <button
                type="button"
                class="h-[36px] rounded-[9px] bg-accent px-3.5 text-[13px] font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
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
            :aria-label="t('webui.settings.discardTitle', {})"
            data-testid="settings-discard-confirm"
            class="w-full max-w-[360px] rounded-[14px] border border-line-strong bg-[var(--lm-menu-bg)] p-5 shadow-[var(--lm-menu-shadow)]"
          >
            <p class="text-[15px] font-semibold text-ink">{{ t('webui.settings.discardTitle', {}) }}</p>
            <div class="mt-4 flex items-center justify-end gap-2.5">
              <button
                ref="discardCancelEl"
                type="button"
                class="h-[36px] rounded-[9px] border border-line-strong bg-surface px-3.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-hover"
                data-testid="settings-discard-cancel"
                @click="discardConfirmOpen = false"
              >{{ t('common.actions.cancel', {}) }}</button>
              <button
                type="button"
                class="h-[36px] rounded-[9px] bg-danger-solid px-3.5 text-[13px] font-semibold text-danger-solid-ink transition-opacity hover:opacity-90"
                data-testid="settings-discard-accept"
                @click="discardChanges"
              >{{ t('webui.settings.discardConfirm', {}) }}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
