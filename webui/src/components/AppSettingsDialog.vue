<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ExternalLink,
  FileText,
  FolderOpen,
  LifeBuoy,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Stethoscope,
  Sun,
  X,
} from '@lucide/vue'
import { AVAILABLE_LOCALES, loadI18n, normalizeLocale, t } from '@/i18n'
import {
  fetchLlmModels,
  fetchSettings,
  fetchVersionInfo,
  openSettingsLocation,
  saveAppSettings,
} from '@/api/lora'
import { runtime } from '@/runtime/adapter'
import { assignLocation } from '@/lib/navigation'
import { useUiStore } from '@/stores/ui'
import ThemePresetPicker from '@/components/ThemePresetPicker.vue'
import type { ThemeMode } from '@/runtime/theme'

type UiMode = 'next' | 'legacy'
type SectionId = 'general' | 'interface' | 'library' | 'about'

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
const discardConfirmOpen = ref(false)
const searchQuery = ref('')
const searchOpen = ref(false)
const highlightedField = ref('')
const appVersion = ref('')
const modelOptions = ref<string[]>([])
let highlightTimer: ReturnType<typeof setTimeout> | null = null
let versionLoaded = false
let modelSeq = 0

// Client preset defaults mirror py/services/llm_service.py PROVIDER_PRESETS.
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
] as const

type NonSecretKey = (typeof NON_SECRET_FIELDS)[number]
const SECRET_FIELDS = ['civitai_api_key', 'huggingface_api_key', 'llm_api_key'] as const
type SecretKey = (typeof SECRET_FIELDS)[number]

const draft = reactive<Record<NonSecretKey, string | boolean>>({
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
})
const secretDraft = reactive<Record<SecretKey, string>>({
  civitai_api_key: '',
  huggingface_api_key: '',
  llm_api_key: '',
})
const baseline = ref<Record<NonSecretKey, string | boolean>>({ ...draft })

const navSections = computed<{ id: SectionId; label: string }[]>(() => [
  { id: 'general', label: t('settings.nav.general', {}) },
  { id: 'interface', label: t('settings.nav.interface', {}) },
  { id: 'library', label: t('settings.nav.library', {}) },
  { id: 'about', label: t('settings.nav.about', {}) },
])

const bridgeNewTabHint = computed(() => t('webui.settings.bridgeNewTabHint', {}))
const isDirty = computed(() => unsavedCount.value > 0)
const unsavedCount = computed(() => {
  let n = 0
  for (const key of NON_SECRET_FIELDS) {
    if (draft[key] !== baseline.value[key]) n += 1
  }
  for (const key of SECRET_FIELDS) {
    if (secretDraft[key].trim().length > 0) n += 1
  }
  return n
})

interface IndexedField {
  fieldId: string
  section: SectionId
  label: string
}

const fieldIndex = computed<IndexedField[]>(() => [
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
  { fieldId: 'show_quantization_on_card', section: 'interface', label: t('settings.layoutSettings.showQuantizationOnCard', {}) },
  { fieldId: 'blur_mature_content', section: 'interface', label: t('settings.contentFiltering.blurNsfwContent', {}) },
  { fieldId: 'show_only_sfw', section: 'interface', label: t('settings.contentFiltering.showOnlySfw', {}) },
  { fieldId: 'example_images_path', section: 'library', label: t('settings.exampleImages.localRoot', {}) },
])

const searchResults = computed<IndexedField[]>(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return []
  return fieldIndex.value.filter(
    (f) => f.label.toLowerCase().includes(q) || f.fieldId.toLowerCase().includes(q),
  )
})
const searchResultsOpen = computed(() => searchOpen.value && searchQuery.value.trim().length > 0 && searchResults.value.length > 0)

const themeModes: { id: ThemeMode; labelKey: string }[] = [
  { id: 'light', labelKey: 'header.theme.light' },
  { id: 'dark', labelKey: 'header.theme.dark' },
  { id: 'auto', labelKey: 'header.theme.auto' },
]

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
  for (const k of SECRET_FIELDS) secretDraft[k] = ''
  baseline.value = { ...draft }
  saveError.value = ''
  discardConfirmOpen.value = false
  searchQuery.value = ''
  searchOpen.value = false
}

function normalizeSection(value: string): SectionId {
  return (['general', 'interface', 'library', 'about'] as const).includes(value as SectionId)
    ? (value as SectionId)
    : 'general'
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
  if (isDirty.value) {
    discardConfirmOpen.value = true
    void nextTick(() => discardCancelEl.value?.focus())
    return
  }
  emit('close')
}

function discardChanges(): void {
  discardConfirmOpen.value = false
  syncDraft()
  emit('close')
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
    if (searchQuery.value) {
      searchQuery.value = ''
      searchOpen.value = false
      return
    }
    requestClose()
    return
  }
  if (event.key === 'Tab') {
    const root = discardConfirmOpen.value ? discardCardEl.value : dialogEl.value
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
  // Shield background R/B/D/Ctrl+A shortcuts while keeping typing and native
  // text-selection shortcuts working inside inputs.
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

function buildPayload(): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const key of NON_SECRET_FIELDS) {
    if (draft[key] !== baseline.value[key]) patch[key] = draft[key]
  }
  for (const key of SECRET_FIELDS) {
    const val = secretDraft[key].trim()
    if (val) patch[key] = val
  }
  return patch
}

async function onSave(): Promise<void> {
  if (!isDirty.value || saving.value) return
  const payload = buildPayload()
  const modeChanged = typeof payload.webui_ui_mode === 'string' && payload.webui_ui_mode !== 'next'
  saving.value = true
  saveError.value = ''
  try {
    await saveAppSettings(payload)
    const storePatch: Record<string, unknown> = {}
    for (const key of NON_SECRET_FIELDS) {
      if (key in payload) storePatch[key] = payload[key]
    }
    if ('civitai_api_key' in payload) storePatch.civitai_api_key_set = true
    if ('huggingface_api_key' in payload) storePatch.huggingface_api_key_set = true
    if ('llm_api_key' in payload) storePatch.llm_api_key_set = true
    ui.setSettings({ ...ui.settings, ...storePatch })
    if ('language' in payload) {
      await loadI18n(String(payload.language))
    }
    try {
      const fresh = await fetchSettings()
      if (fresh?.success && fresh.settings) ui.setSettings({ ...ui.settings, ...fresh.settings })
    } catch {
      // Local merged settings already applied; refresh is best-effort.
    }
    saving.value = false
    if (modeChanged) {
      // Backend sets/clears HttpOnly lm_ui_next cookie in the settings response.
      assignLocation(runtime.url('/loras'))
      return
    }
    syncDraft()
    emit('close')
  } catch (error) {
    saveError.value = (error as Error)?.message || t('webui.settings.saveFailed', {})
    saving.value = false
    if ('example_images_path' in payload) activeSection.value = 'library'
  }
}

function classicModalHref(open: string, target?: string): string {
  const base = runtime.legacyUrl('/loras')
  const params = [`open=${encodeURIComponent(open)}`]
  if (target) params.push(`settings_target=${encodeURIComponent(target)}`)
  return `${base}${base.includes('?') ? '&' : '?'}${params.join('&')}`
}

async function onOpenSettingsLocation(): Promise<void> {
  saveError.value = ''
  try {
    const res = await openSettingsLocation()
    const path = res?.path || String(ui.settings.settings_file || '')
    if (res?.success !== false && path && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(path)
      } catch {
        // Clipboard permission denied: path is still visible in About subtitle.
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
  return highlightedField.value === fieldId ? ' ring-2 ring-accent' : ''
}

watch(
  () => activeSection.value,
  (sec) => {
    if (sec === 'about' && !versionLoaded) {
      versionLoaded = true
      void fetchVersionInfo()
        .then((res) => {
          if (res?.version) appVersion.value = res.version
        })
        .catch(() => {})
    }
  },
)

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      syncDraft()
      applyNavRequest()
      void loadModelsForProvider()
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
      class="fixed inset-0 z-[200] grid place-items-center bg-[var(--lm-overlay)] p-3 sm:p-6"
      data-testid="app-settings-backdrop"
      @pointerdown.self="requestClose"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('common.actions.settings', {})"
        class="relative flex h-[min(680px,calc(100vh-48px))] w-[min(960px,calc(100vw-40px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-ink shadow-[var(--lm-shadow)] max-[959px]:h-[calc(100vh-24px)] max-[959px]:w-[calc(100vw-16px)]"
        data-testid="app-settings-dialog"
      >
        <div class="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div class="flex shrink-0 items-center gap-2.5">
            <span class="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
              <SettingsIcon :size="16" :stroke-width="1.8" />
            </span>
            <h2 class="hidden lm-t-h2 font-semibold text-ink-strong sm:block">{{ t('common.actions.settings', {}) }}</h2>
          </div>

          <div class="relative mx-auto w-full max-w-[340px]">
            <Search :size="14" :stroke-width="1.8" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true" />
            <input
              ref="searchInputEl"
              v-model="searchQuery"
              type="text"
              autocomplete="off"
              :placeholder="t('settings.search.placeholder', {})"
              :aria-label="t('settings.search.placeholder', {})"
              data-testid="settings-search"
              class="h-9 w-full rounded-lg border border-line-strong bg-[var(--lm-input)] pl-8 pr-3 lm-t-sm text-ink outline-none placeholder:text-subtle focus:border-accent"
              @focus="searchOpen = true"
              @input="searchOpen = true"
              @keydown.enter.prevent="onSearchEnter"
            />
            <div
              v-if="searchResultsOpen"
              class="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-64 overflow-y-auto rounded-lg border border-line-strong bg-[var(--lm-menu-bg)] p-1 shadow-[var(--lm-menu-shadow)]"
              data-testid="settings-search-results"
            >
              <button
                v-for="item in searchResults"
                :key="item.fieldId"
                type="button"
                class="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left lm-t-sm text-ink hover:bg-hover"
                :data-testid="`settings-search-result-${item.fieldId}`"
                @click="goToField(item)"
              >
                <span class="truncate">{{ item.label }}</span>
                <span class="shrink-0 lm-t-xs text-subtle">{{ navSections.find((s) => s.id === item.section)?.label }}</span>
              </button>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              class="grid size-9 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
              :aria-label="String(ui.settings.settings_file || 'settings.json')"
              :title="String(ui.settings.settings_file || 'settings.json')"
              data-testid="settings-header-location"
              @click="onOpenSettingsLocation"
            >
              <FolderOpen :size="16" :stroke-width="1.8" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="grid size-9 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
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
          <nav
            aria-label="Settings sections"
            data-testid="settings-nav"
            class="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-[var(--lm-rail)] p-2 min-[960px]:w-[190px] min-[960px]:flex-col min-[960px]:gap-0.5 min-[960px]:overflow-y-auto min-[960px]:border-b-0 min-[960px]:border-r min-[960px]:p-3"
          >
            <button
              v-for="sec in navSections"
              :key="sec.id"
              type="button"
              :data-testid="`settings-nav-${sec.id}`"
              :aria-current="activeSection === sec.id ? 'page' : undefined"
              class="min-h-[40px] shrink-0 whitespace-nowrap rounded-lg px-3 text-left lm-t-sm font-medium transition-colors"
              :class="activeSection === sec.id ? 'bg-accent-soft font-semibold text-accent' : 'text-ink-soft hover:bg-hover hover:text-ink'"
              @click="activeSection = sec.id"
            >{{ sec.label }}</button>
          </nav>

          <div class="min-h-0 flex-1 overflow-y-auto px-6 py-5 max-[959px]:px-4 max-[959px]:py-4">
            <!-- General -->
            <section v-if="activeSection === 'general'" data-testid="settings-panel-general" class="space-y-5">
              <div id="settings-field-webui_ui_mode" tabindex="-1" class="rounded-lg outline-none" :class="fieldRingClass('webui_ui_mode')">
                <h3 class="lm-t-sm font-semibold text-ink">{{ t('webui.settings.uiModeLabel', {}) }}</h3>
                <div class="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" :aria-label="t('webui.settings.uiModeLabel', {})">
                  <button
                    type="button"
                    role="radio"
                    :aria-checked="draft.webui_ui_mode === 'next'"
                    class="flex items-center rounded-xl border px-3.5 py-2.5 text-left transition-colors"
                    :class="draft.webui_ui_mode === 'next' ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2 hover:bg-hover'"
                    data-testid="ui-mode-next"
                    @click="draft.webui_ui_mode = 'next'"
                  >
                    <span class="lm-t-base font-semibold text-ink-strong">{{ t('webui.settings.uiModeNext', {}) }}</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    :aria-checked="draft.webui_ui_mode === 'legacy'"
                    class="flex items-center rounded-xl border px-3.5 py-2.5 text-left transition-colors"
                    :class="draft.webui_ui_mode === 'legacy' ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2 hover:bg-hover'"
                    data-testid="ui-mode-legacy"
                    @click="draft.webui_ui_mode = 'legacy'"
                  >
                    <span class="lm-t-base font-semibold text-ink-strong">{{ t('webui.settings.uiModeLegacy', {}) }}</span>
                  </button>
                </div>
              </div>

              <div>
                <label for="settings-field-language" class="mb-1.5 block lm-t-sm font-medium text-ink">{{ t('common.language.select', {}) }}</label>
                <select
                  id="settings-field-language"
                  v-model="draft.language"
                  data-testid="settings-field-language"
                  class="h-9 w-full max-w-[340px] rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 lm-t-sm text-ink outline-none focus:border-accent"
                  :class="fieldRingClass('language')"
                >
                  <option v-for="loc in AVAILABLE_LOCALES" :key="loc.code" :value="loc.code">{{ loc.nativeName }}</option>
                </select>
              </div>

              <div class="space-y-4 border-t border-line pt-4">
                <div>
                  <div class="mb-1.5 flex items-center justify-between gap-2">
                    <label for="settings-field-civitai_api_key" class="lm-t-sm font-medium text-ink">{{ t('settings.civitaiApiKey', {}) }}</label>
                    <span v-if="ui.settings.civitai_api_key_set && !secretDraft.civitai_api_key" class="rounded bg-accent-soft px-1.5 py-0.5 lm-t-xs font-medium text-accent">{{ t('settings.civitaiApiKeyConfigured', {}) }}</span>
                  </div>
                  <input
                    id="settings-field-civitai_api_key"
                    v-model="secretDraft.civitai_api_key"
                    type="password"
                    autocomplete="off"
                    :placeholder="t('settings.civitaiApiKeyPlaceholder', {})"
                    data-testid="settings-field-civitai_api_key"
                    class="h-9 w-full rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-xs text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                    :class="fieldRingClass('civitai_api_key')"
                  />
                </div>

                <div>
                  <div class="mb-1.5 flex items-center justify-between gap-2">
                    <label for="settings-field-huggingface_api_key" class="lm-t-sm font-medium text-ink">{{ t('settings.huggingfaceApiKey', {}) }}</label>
                    <span v-if="ui.settings.huggingface_api_key_set && !secretDraft.huggingface_api_key" class="rounded bg-accent-soft px-1.5 py-0.5 lm-t-xs font-medium text-accent">{{ t('settings.huggingfaceApiKeyConfigured', {}) }}</span>
                  </div>
                  <input
                    id="settings-field-huggingface_api_key"
                    v-model="secretDraft.huggingface_api_key"
                    type="password"
                    autocomplete="off"
                    :placeholder="t('settings.huggingfaceApiKeyPlaceholder', {})"
                    data-testid="settings-field-huggingface_api_key"
                    class="h-9 w-full rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-xs text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                    :class="fieldRingClass('huggingface_api_key')"
                  />
                </div>
              </div>

              <div class="space-y-4 border-t border-line pt-5" data-testid="settings-ai-provider-block">
                <h3 class="lm-t-sm font-semibold text-ink">{{ t('settings.aiProvider.title', {}) }}</h3>
                <div>
                  <label for="settings-field-llm_provider" class="mb-1.5 block lm-t-sm font-medium text-ink">{{ t('settings.aiProvider.provider', {}) }}</label>
                  <select
                    id="settings-field-llm_provider"
                    v-model="draft.llm_provider"
                    data-testid="settings-field-llm_provider"
                    class="h-9 w-full max-w-[340px] rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 lm-t-sm text-ink outline-none focus:border-accent"
                    :class="fieldRingClass('llm_provider')"
                    @change="onProviderChange"
                  >
                    <option v-for="p in AI_PROVIDERS" :key="p.id" :value="p.id">{{ t(`settings.aiProvider.providerOptions.${p.id}`, {}) }}</option>
                  </select>
                </div>
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label for="settings-field-llm_model" class="mb-1.5 block lm-t-sm font-medium text-ink">{{ t('settings.aiProvider.model', {}) }}</label>
                    <input
                      id="settings-field-llm_model"
                      v-model="draft.llm_model"
                      type="text"
                      list="settings-llm-model-list"
                      autocomplete="off"
                      :placeholder="t('settings.aiProvider.modelPlaceholder', {})"
                      data-testid="settings-field-llm_model"
                      class="h-9 w-full rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-xs text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('llm_model')"
                    />
                    <datalist id="settings-llm-model-list">
                      <option v-for="m in modelOptions" :key="m" :value="m" />
                    </datalist>
                  </div>
                  <div>
                    <div class="mb-1.5 flex items-center justify-between gap-2">
                      <label for="settings-field-llm_api_key" class="lm-t-sm font-medium text-ink">{{ t('settings.aiProvider.apiKey', {}) }}</label>
                      <span v-if="ui.settings.llm_api_key_set && !secretDraft.llm_api_key" class="rounded bg-accent-soft px-1.5 py-0.5 lm-t-xs font-medium text-accent">{{ t('settings.aiProvider.apiKeyConfigured', {}) }}</span>
                    </div>
                    <input
                      id="settings-field-llm_api_key"
                      v-model="secretDraft.llm_api_key"
                      type="password"
                      autocomplete="off"
                      :placeholder="t('settings.aiProvider.apiKeyPlaceholder', {})"
                      data-testid="settings-field-llm_api_key"
                      class="h-9 w-full rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-xs text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                      :class="fieldRingClass('llm_api_key')"
                    />
                  </div>
                </div>
                <div>
                  <label for="settings-field-llm_api_base" class="mb-1.5 block lm-t-sm font-medium text-ink">{{ t('settings.aiProvider.apiBase', {}) }}</label>
                  <input
                    id="settings-field-llm_api_base"
                    v-model="draft.llm_api_base"
                    type="text"
                    autocomplete="off"
                    :placeholder="t('settings.aiProvider.apiBasePlaceholder', {})"
                    data-testid="settings-field-llm_api_base"
                    class="h-9 w-full rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-xs text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                    :class="fieldRingClass('llm_api_base')"
                  />
                </div>
              </div>
            </section>

            <!-- Interface -->
            <section v-else-if="activeSection === 'interface'" data-testid="settings-panel-interface" class="space-y-5">
              <div id="settings-field-theme_mode" tabindex="-1" class="rounded-lg outline-none" :class="fieldRingClass('theme_mode')">
                <h3 class="mb-2 lm-t-sm font-semibold text-ink">{{ t('header.theme.appearance', {}) }}</h3>
                <div class="mb-3 inline-flex items-center rounded-lg border border-line-strong bg-surface-2 p-0.5" role="group" :aria-label="t('header.theme.appearance', {})">
                  <button
                    v-for="m in themeModes"
                    :key="m.id"
                    type="button"
                    :data-testid="`settings-theme-${m.id}`"
                    :aria-pressed="ui.themeMode === m.id ? 'true' : 'false'"
                    class="inline-flex h-8 items-center gap-1.5 rounded-md px-3 lm-t-sm transition-colors"
                    :class="ui.themeMode === m.id ? 'bg-surface font-semibold text-accent shadow-sm' : 'text-muted hover:text-ink'"
                    @click="ui.setThemeMode(m.id)"
                  >
                    <Sun v-if="m.id === 'light'" :size="13" :stroke-width="1.8" aria-hidden="true" />
                    <Moon v-else-if="m.id === 'dark'" :size="13" :stroke-width="1.8" aria-hidden="true" />
                    <Monitor v-else :size="13" :stroke-width="1.8" aria-hidden="true" />
                    {{ t(m.labelKey, {}) }}
                  </button>
                </div>
                <ThemePresetPicker />
              </div>

              <div class="border-t border-line pt-4">
                <label for="settings-field-display_density" class="mb-1.5 block lm-t-sm font-medium text-ink">{{ t('settings.layoutSettings.displayDensity', {}) }}</label>
                <select
                  id="settings-field-display_density"
                  v-model="draft.display_density"
                  data-testid="settings-field-display_density"
                  class="h-9 w-full max-w-[340px] rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 lm-t-sm text-ink outline-none focus:border-accent"
                  :class="fieldRingClass('display_density')"
                >
                  <option value="default">{{ t('settings.layoutSettings.displayDensityOptions.default', {}) }}</option>
                  <option value="medium">{{ t('settings.layoutSettings.displayDensityOptions.medium', {}) }}</option>
                  <option value="compact">{{ t('settings.layoutSettings.displayDensityOptions.compact', {}) }}</option>
                </select>
              </div>

              <div class="space-y-3 border-t border-line pt-4">
                <label class="flex items-center gap-2.5 lm-t-sm text-ink">
                  <input v-model="draft.show_quantization_on_card" type="checkbox" data-testid="settings-field-show_quantization_on_card" class="size-4 accent-[var(--lm-accent)]" />
                  <span>{{ t('settings.layoutSettings.showQuantizationOnCard', {}) }}</span>
                </label>
                <label class="flex items-center gap-2.5 lm-t-sm text-ink">
                  <input v-model="draft.blur_mature_content" type="checkbox" data-testid="settings-field-blur_mature_content" class="size-4 accent-[var(--lm-accent)]" />
                  <span>{{ t('settings.contentFiltering.blurNsfwContent', {}) }}</span>
                </label>
                <label class="flex items-center gap-2.5 lm-t-sm text-ink">
                  <input v-model="draft.show_only_sfw" type="checkbox" data-testid="settings-field-show_only_sfw" class="size-4 accent-[var(--lm-accent)]" />
                  <span>{{ t('settings.contentFiltering.showOnlySfw', {}) }}</span>
                </label>
              </div>
            </section>

            <!-- Library -->
            <section v-else-if="activeSection === 'library'" data-testid="settings-panel-library" class="space-y-5">
              <div>
                <label for="settings-field-example_images_path" class="mb-1.5 block lm-t-sm font-medium text-ink">{{ t('settings.exampleImages.localRoot', {}) }}</label>
                <input
                  id="settings-field-example_images_path"
                  v-model="draft.example_images_path"
                  type="text"
                  autocomplete="off"
                  :placeholder="t('settings.exampleImages.downloadLocationPlaceholder', {})"
                  data-testid="settings-field-example_images_path"
                  class="h-10 w-full rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 font-mono lm-t-xs text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-accent"
                  :class="fieldRingClass('example_images_path')"
                />
              </div>
            </section>

            <!-- About -->
            <section v-else data-testid="settings-panel-about" class="space-y-4">
              <p v-if="appVersion" class="font-mono lm-t-xs text-subtle" data-testid="settings-app-version">{{ appVersion }}</p>
              <div class="flex flex-col gap-1">
                <a :href="classicModalHref('settings')" target="_blank" rel="noopener noreferrer" class="flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-ink transition-colors hover:bg-hover" data-testid="settings-open-full">
                  <span class="flex min-w-0 items-center gap-2.5">
                    <SettingsIcon :size="15" :stroke-width="1.8" class="flex-none text-muted" aria-hidden="true" />
                    <span class="flex min-w-0 flex-col">
                      <span class="lm-t-sm text-ink">{{ t('webui.settings.fullSettingsLink', {}) }}</span>
                      <span class="lm-t-xs text-muted">{{ bridgeNewTabHint }}</span>
                    </span>
                  </span>
                  <ExternalLink :size="13" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                </a>
                <a :href="classicModalHref('help')" target="_blank" rel="noopener noreferrer" class="flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-ink transition-colors hover:bg-hover" data-testid="settings-open-help">
                  <span class="flex min-w-0 items-center gap-2.5">
                    <LifeBuoy :size="15" :stroke-width="1.8" class="flex-none text-muted" aria-hidden="true" />
                    <span class="flex min-w-0 flex-col">
                      <span class="lm-t-sm text-ink">{{ t('common.actions.help', {}) }}</span>
                      <span class="lm-t-xs text-muted">{{ bridgeNewTabHint }}</span>
                    </span>
                  </span>
                  <ExternalLink :size="13" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                </a>
                <a :href="classicModalHref('doctor')" target="_blank" rel="noopener noreferrer" class="flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-ink transition-colors hover:bg-hover" data-testid="settings-open-doctor">
                  <span class="flex min-w-0 items-center gap-2.5">
                    <Stethoscope :size="15" :stroke-width="1.8" class="flex-none text-muted" aria-hidden="true" />
                    <span class="flex min-w-0 flex-col">
                      <span class="lm-t-sm text-ink">{{ t('doctor.title', {}) }}</span>
                      <span class="lm-t-xs text-muted">{{ bridgeNewTabHint }}</span>
                    </span>
                  </span>
                  <ExternalLink :size="13" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                </a>
                <a :href="classicModalHref('update')" target="_blank" rel="noopener noreferrer" class="flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-ink transition-colors hover:bg-hover" data-testid="settings-open-update">
                  <span class="flex min-w-0 items-center gap-2.5">
                    <RefreshCw :size="15" :stroke-width="1.8" class="flex-none text-muted" aria-hidden="true" />
                    <span class="flex min-w-0 flex-col">
                      <span class="lm-t-sm text-ink">{{ t('update.tabs.updates', {}) }}</span>
                      <span class="lm-t-xs text-muted">{{ bridgeNewTabHint }}</span>
                    </span>
                  </span>
                  <ExternalLink :size="13" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                </a>
                <button type="button" class="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-ink transition-colors hover:bg-hover" data-testid="settings-open-location" @click="onOpenSettingsLocation">
                  <span class="flex min-w-0 items-center gap-2.5">
                    <FileText :size="15" :stroke-width="1.8" class="flex-none text-muted" aria-hidden="true" />
                    <span class="flex min-w-0 flex-col">
                      <span class="lm-t-sm text-ink">settings.json</span>
                      <span v-if="ui.settings.settings_file" class="truncate font-mono lm-t-xs text-muted">{{ ui.settings.settings_file }}</span>
                      <span v-else class="lm-t-xs text-muted">{{ bridgeNewTabHint }}</span>
                    </span>
                  </span>
                </button>
              </div>
            </section>
          </div>
        </div>

        <div class="flex shrink-0 flex-wrap items-center gap-3 border-t border-line px-5 py-3">
          <div class="min-w-0 flex-1">
            <p v-if="saveError" role="alert" data-testid="app-settings-error" class="mb-1.5 rounded-md border border-danger/35 bg-danger/10 px-2.5 py-1.5 lm-t-xs text-danger">{{ saveError }}</p>
            <span v-if="isDirty" class="lm-t-xs font-medium text-amber" data-testid="settings-unsaved-count">{{ t('webui.settings.unsavedCount', { count: unsavedCount }) }}</span>
          </div>
          <div class="ml-auto flex items-center gap-2">
            <button
              type="button"
              class="h-[34px] rounded-lg border border-line-strong px-3.5 lm-t-sm text-ink-soft transition-colors hover:bg-hover disabled:opacity-50"
              :disabled="saving"
              data-testid="app-settings-cancel"
              @click="requestClose"
            >{{ t('common.actions.cancel', {}) }}</button>
            <button
              type="button"
              class="h-[34px] rounded-lg bg-accent px-4 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
              :disabled="!isDirty || saving"
              data-testid="app-settings-apply"
              @click="onSave"
            >{{ saving ? t('webui.settings.saving', {}) : t('webui.settings.saveChanges', {}) }}</button>
          </div>
        </div>

        <div v-if="discardConfirmOpen" class="absolute inset-0 z-20 grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="settings-discard-backdrop">
          <div
            ref="discardCardEl"
            role="alertdialog"
            aria-modal="true"
            :aria-label="t('webui.settings.discardTitle', {})"
            data-testid="settings-discard-confirm"
            class="w-full max-w-[340px] rounded-xl border border-line-strong bg-[var(--lm-menu-bg)] p-4 shadow-[var(--lm-menu-shadow)]"
          >
            <p class="lm-t-base font-semibold text-ink">{{ t('webui.settings.discardTitle', {}) }}</p>
            <div class="mt-4 flex items-center justify-end gap-2">
              <button
                ref="discardCancelEl"
                type="button"
                class="h-[34px] rounded-lg border border-line-strong px-3.5 lm-t-sm text-ink-soft transition-colors hover:bg-hover"
                data-testid="settings-discard-cancel"
                @click="discardConfirmOpen = false"
              >{{ t('common.actions.cancel', {}) }}</button>
              <button
                type="button"
                class="h-[34px] rounded-lg bg-danger-solid px-3.5 lm-t-sm font-semibold text-danger-solid-ink transition-opacity hover:opacity-90"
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
