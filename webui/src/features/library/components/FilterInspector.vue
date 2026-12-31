<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, ChevronDown, ChevronUp, Minus, Search, X } from '@lucide/vue'
import { i18nState, t } from '@/i18n'
import { formatCompactCount, formatCountTitle } from '@/lib/format'
import { readStorage, writeStorage } from '@/runtime/theme'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { saveAppSettings } from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import { pageStorageKeys } from '@/lib/storageKeys'
import { getSubtypeBadge } from '@/lib/model'
import { useLibraryRouteState, type LibraryFilters } from '../libraryQuery'
import {
  ADVANCED_LICENSE_KEYS,
  AUTO_TAG_OPTIONS,
  EMPTY_WILDCARD_MARKER,
  LORA_AVAILABILITY_OPTIONS,
  NO_TAGS_FILTER_KEY,
  activeFilterCount,
  buildFilterPresetsSetting,
  cycleTriState,
  filtersToClassicShape,
  presetEntryToPatch,
  readFilterPresets,
  removePresetEntry,
  supportsModelTypeFilters,
  toggleTriTagArrays,
  upsertPresetEntry,
  validatePresetName,
  type FilterPresetEntry,
  type TriState,
} from '../filterState'

type FacetState = TriState | 'off'

const props = withDefaults(
  defineProps<{
    total?: number
    apiPrefix?: string
    /** Let the parent handle Escape instead of closing the panel (used by docked bulk selection). */
    delegateEscape?: boolean
  }>(),
  { apiPrefix: 'loras', delegateEscape: false },
)
const modelApi = createModelApi(props.apiPrefix)
const isRecipe = props.apiPrefix === 'recipes'
const showModelTypeFilters = computed(() => supportsModelTypeFilters(props.apiPrefix))
const pagePresetKeys = pageStorageKeys(props.apiPrefix)
const activePresetStorageKey = pagePresetKeys.activePreset
const presetLastUsedStorageKey = pagePresetKeys.presetLastUsed

const emit = defineEmits<{
  close: []
}>()

const { filters, update } = useLibraryRouteState(props.apiPrefix)
const ui = useUiStore()
const toast = useToastStore()

const CHIP_BASE = 'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[7px] border px-2 lm-t-label font-medium transition-colors'
const CHIP_COUNT_CLASS = 'flex-none font-mono lm-t-micro text-subtle tabular-nums'
const chipCountLocale = () => (i18nState.locale && i18nState.locale !== 'en' ? i18nState.locale : 'en-US')
const formatChipCount = (value: number): string => formatCompactCount(value, chipCountLocale())
const chipCountTitle = (label: string, value: number): string => formatCountTitle(label, value, chipCountLocale())

interface LicenseItemSpec {
  key: string
  labelKey: string
  fallback: string
  tooltipKey: string
  tooltipFallback: string
}

const PRIMARY_LICENSE_ITEMS: readonly LicenseItemSpec[] = [
  {
    key: 'noCredit',
    labelKey: 'header.filter.noCreditRequired',
    fallback: 'No credit required',
    tooltipKey: 'header.filter.noCreditRequiredTooltip',
    tooltipFallback: 'Use the model without crediting the creator',
  },
  {
    key: 'allowSelling',
    labelKey: 'header.filter.allowSellingGeneratedContent',
    fallback: 'Allow selling',
    tooltipKey: 'header.filter.allowSellingGeneratedContentTooltip',
    tooltipFallback: 'Allow selling generated images',
  },
]

const ADVANCED_LICENSE_LABELS: Record<string, LicenseItemSpec> = {
  sellModel: {
    key: 'sellModel',
    labelKey: 'header.filter.sellModel',
    fallback: 'Sell Model',
    tooltipKey: 'header.filter.sellModelTooltip',
    tooltipFallback: 'Allow selling the model itself or merged versions of it',
  },
  genServices: {
    key: 'genServices',
    labelKey: 'header.filter.generationServices',
    fallback: 'Generation Services',
    tooltipKey: 'header.filter.generationServicesTooltip',
    tooltipFallback: 'Allow offering the model through Civitai or other generation services',
  },
  merges: {
    key: 'merges',
    labelKey: 'header.filter.createMerges',
    fallback: 'Create Merges',
    tooltipKey: 'header.filter.createMergesTooltip',
    tooltipFallback: 'Allow sharing models created by merging this model with others',
  },
  mergeRelicense: {
    key: 'mergeRelicense',
    labelKey: 'header.filter.mergeRelicense',
    fallback: 'Different Merge Permissions',
    tooltipKey: 'header.filter.mergeRelicenseTooltip',
    tooltipFallback: 'Allow merged models to use different permissions than this model',
  },
}

const MODEL_TYPE_LABELS: Record<string, string> = {
  lora: 'LoRA',
  locon: 'LyCORIS',
  dora: 'DoRA',
}

// Facets
const baseModels = ref<Array<{ name: string; count?: number }>>([])
const topTags = ref<Array<{ tag: string; count?: number }>>([])
const searchedTags = ref<Array<{ tag: string; count?: number }>>([])
const modelTypes = ref<Array<{ type: string; count?: number }>>([])

const baseQuery = ref('')
const tagQuery = ref('')
const tagInputEl = ref<HTMLInputElement | null>(null)

let tagDebounceTimer: ReturnType<typeof setTimeout> | null = null
let tagAbort: AbortController | null = null
let tagRequestSeq = 0

// Presets
const PRESET_INLINE_LIMIT = 3
const activePreset = ref<string>(readStorage(activePresetStorageKey) || '')
const presets = computed(() => readFilterPresets(ui.settings, props.apiPrefix))
const presetLastUsed = ref<Record<string, number>>(readPresetLastUsedMap())
const presetInputOpen = ref(false)
const presetNameDraft = ref('')
const presetNameError = ref('')
const presetNameWarning = ref(false)
const presetNameInputEl = ref<HTMLInputElement | null>(null)
const overwriteConfirmed = ref(false)
const deleteConfirmName = ref<string>('')
let deleteTimer: ReturnType<typeof setTimeout> | null = null
const presetMoreOpen = ref(false)
const presetMoreRootEl = ref<HTMLElement | null>(null)

function readPresetLastUsedMap(): Record<string, number> {
  try {
    const raw = readStorage(presetLastUsedStorageKey)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    }
    return out
  } catch {
    return {}
  }
}

function persistPresetLastUsed(): void {
  writeStorage(presetLastUsedStorageKey, JSON.stringify(presetLastUsed.value))
}

function recordPresetUsed(name: string): void {
  const prevMax = Math.max(0, ...Object.values(presetLastUsed.value))
  const lastUsed = Math.max(Date.now(), prevMax + 1)
  presetLastUsed.value = { ...presetLastUsed.value, [name]: lastUsed }
  persistPresetLastUsed()
}

function forgetPresetUsed(name: string): void {
  if (!(name in presetLastUsed.value)) return
  const next = { ...presetLastUsed.value }
  delete next[name]
  presetLastUsed.value = next
  persistPresetLastUsed()
}

// Inline chips keep their saved order to avoid shuffling on every click. Only an
// active preset from the overflow is promoted into the last inline slot so the
// selected filter is never hidden inside the dropdown. Dropdown items are MRU.
const inlinePresets = computed<FilterPresetEntry[]>(() => {
  const list = presets.value
  const head = list.slice(0, PRESET_INLINE_LIMIT)
  const active = activePreset.value
  if (!active || head.some((p) => p.name === active)) return head
  const activeEntry = list.find((p) => p.name === active)
  if (!activeEntry) return head
  return [...head.slice(0, PRESET_INLINE_LIMIT - 1), activeEntry]
})

const overflowPresets = computed<FilterPresetEntry[]>(() => {
  const inlineNames = new Set(inlinePresets.value.map((p) => p.name))
  return presets.value
    .map((p, index) => ({ p, index, lastUsed: presetLastUsed.value[p.name] || 0 }))
    .filter((item) => !inlineNames.has(item.p.name))
    .sort((a, b) => (b.lastUsed - a.lastUsed) || (a.index - b.index))
    .map((item) => item.p)
})

// License
const moreLicensesOpen = ref<boolean>(readStorage('license_advanced_expanded') === 'true')

const activeCount = computed(() => activeFilterCount(filters.value))

const tagSummaryText = computed(() => {
  const inc = filters.value.tagInclude.length
  const exc = filters.value.tagExclude.length
  if (inc === 0 && exc === 0) return ''
  if (exc === 0) return `+${inc}`
  if (inc === 0) return `−${exc}`
  return `+${inc} / −${exc}`
})

const tagSummaryTooltip = computed(() =>
  t('webui.filter.tagCountsTooltip', { include: filters.value.tagInclude.length, exclude: filters.value.tagExclude.length }),
)

const doneLabel = computed(() =>
  props.total != null
    ? t('webui.filter.showResultsCount', { count: props.total })
    : t('webui.filter.showResults', {}),
)

const displayedBaseModels = computed(() => {
  const query = baseQuery.value.trim().toLowerCase()
  const matches = baseModels.value.filter(
    (item) => item.name !== EMPTY_WILDCARD_MARKER && (!query || item.name.toLowerCase().includes(query)),
  )
  const limit = query ? 20 : 14
  const result = matches.slice(0, limit)
  const shown = new Set(result.map((item) => item.name))
  for (const name of filters.value.baseModels) {
    // Wildcard patterns that match nothing use an internal sentinel, never a chip label.
    if (name === EMPTY_WILDCARD_MARKER || shown.has(name)) continue
    const facet = baseModels.value.find((item) => item.name === name)
    result.push(facet || { name })
    shown.add(name)
  }
  return result
})

const tagCountMap = computed(() => {
  const map = new Map<string, number | undefined>()
  for (const item of topTags.value) map.set(item.tag, item.count)
  for (const item of searchedTags.value) map.set(item.tag, item.count)
  return map
})

const displayedTags = computed<string[]>(() => {
  const base = tagQuery.value.trim() ? searchedTags.value : topTags.value
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of base) {
    if (!item.tag || item.tag === NO_TAGS_FILTER_KEY || seen.has(item.tag)) continue
    seen.add(item.tag)
    out.push(item.tag)
  }
  for (const tag of [...filters.value.tagInclude, ...filters.value.tagExclude]) {
    if (!tag || tag === NO_TAGS_FILTER_KEY || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
  }
  return out
})

const advancedActiveCount = computed(() =>
  ADVANCED_LICENSE_KEYS.filter((key) => {
    const state = filters.value.license[key]
    return state === 'include' || state === 'exclude'
  }).length,
)

const savePresetDisabledReason = computed(() => {
  if (activeCount.value === 0) {
    return t('header.filter.savePresetDisabledNoFilters', {})
  }
  if (activePreset.value) {
    return t('header.filter.savePresetDisabledActive', {})
  }
  return ''
})

const savePresetTooltip = computed(() =>
  savePresetDisabledReason.value || t('header.filter.savePreset', {}),
)

function triChipClass(state: FacetState): string {
  if (state === 'include') return `${CHIP_BASE} border-accent-border bg-accent-soft text-ink-strong`
  if (state === 'exclude') return `${CHIP_BASE} border-danger/40 bg-danger/10 text-danger`
  return `${CHIP_BASE} border-line bg-transparent text-ink-soft hover:bg-hover hover:text-ink`
}

function triMarkerIcon(state: FacetState) {
  if (state === 'include') return Check
  if (state === 'exclude') return Minus
  return null
}

function triStateLabel(state: FacetState): string {
  if (state === 'include') return t('webui.filter.stateInclude', {})
  if (state === 'exclude') return t('modals.exclude.confirm', {})
  return t('webui.filter.stateOff', {})
}

function triChipAriaLabel(label: string, state: FacetState): string {
  const next: FacetState = state === 'off' ? 'include' : state === 'include' ? 'exclude' : 'off'
  return `${label}: ${triStateLabel(state)} → ${triStateLabel(next)}`
}

function triCycleTitle(): string {
  return t('webui.filter.triStateCycleTooltip', {})
}

function presetDeleteLabel(name: string): string {
  return deleteConfirmName.value === name
    ? t('header.filter.presetDeleteConfirmClick', {})
    : t('header.filter.presetDeleteTooltip', {})
}

function clearActivePreset(): void {
  activePreset.value = ''
  writeStorage(activePresetStorageKey, '')
}

function applyManual(patch: Partial<LibraryFilters>): void {
  clearActivePreset()
  void update(patch)
}

function refreshActivePreset(): void {
  activePreset.value = readStorage(activePresetStorageKey) || ''
}

function clearAllFilters(): void {
  // Reset scope is facets plus in-panel filter search boxes only; top search (`q`),
  // favorites (`fav`) and other unrelated library route state are intentionally preserved.
  clearActivePreset()
  localStorage.removeItem(activePresetStorageKey)
  tagQuery.value = ''
  baseQuery.value = ''
  void update(
    {
      baseModels: [],
      modelTypes: [],
      tagInclude: [],
      tagExclude: [],
      tagLogic: 'any',
      autoTagInclude: [],
      autoTagExclude: [],
      license: {},
      loraAvail: [],
      hasWorkflow: false,
    },
    { push: true },
  )
}

function toggleLoraAvail(value: string): void {
  const cur = filters.value.loraAvail || []
  const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]
  applyManual({ loraAvail: next })
}

// Base models
function isBaseSelected(name: string): boolean {
  return filters.value.baseModels.includes(name)
}

function toggleBaseModel(name: string): void {
  const next = isBaseSelected(name)
    ? filters.value.baseModels.filter((item) => item !== name)
    : [...filters.value.baseModels, name]
  applyManual({ baseModels: next })
}

// Tags
function stateOfTag(tag: string): FacetState {
  if (filters.value.tagInclude.includes(tag)) return 'include'
  if (filters.value.tagExclude.includes(tag)) return 'exclude'
  return 'off'
}

function toggleTag(tag: string): void {
  const next = toggleTriTagArrays(filters.value.tagInclude, filters.value.tagExclude, tag)
  applyManual({ tagInclude: next.include, tagExclude: next.exclude })
}

watch(tagQuery, (value) => {
  if (tagDebounceTimer) {
    clearTimeout(tagDebounceTimer)
    tagDebounceTimer = null
  }
  if (tagAbort) {
    tagAbort.abort()
    tagAbort = null
  }
  const query = value.trim()
  if (!query) {
    searchedTags.value = []
    return
  }
  tagDebounceTimer = setTimeout(() => {
    tagDebounceTimer = null
    const controller = new AbortController()
    tagAbort = controller
    const seq = ++tagRequestSeq
    modelApi.searchTags(query, 20, controller.signal)
      .then((results) => {
        if (seq !== tagRequestSeq || controller.signal.aborted) return
        searchedTags.value = Array.isArray(results) ? results : []
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') return
        if (seq === tagRequestSeq) searchedTags.value = []
      })
  }, 150)
})

// Model types & auto tags
function modelTypeLabel(type: string): string {
  return MODEL_TYPE_LABELS[type] || getSubtypeBadge(type).full
}

function toggleModelType(type: string): void {
  const next = filters.value.modelTypes.includes(type)
    ? filters.value.modelTypes.filter((item) => item !== type)
    : [...filters.value.modelTypes, type]
  applyManual({ modelTypes: next })
}

function autoState(opt: string): FacetState {
  if (filters.value.autoTagInclude.includes(opt)) return 'include'
  if (filters.value.autoTagExclude.includes(opt)) return 'exclude'
  return 'off'
}

function toggleAutoTag(opt: string): void {
  const next = toggleTriTagArrays(filters.value.autoTagInclude, filters.value.autoTagExclude, opt)
  applyManual({ autoTagInclude: next.include, autoTagExclude: next.exclude })
}

// License
function licenseState(key: string): FacetState {
  const state = filters.value.license[key]
  return state === 'include' || state === 'exclude' ? state : 'off'
}

function toggleLicense(key: string): void {
  const nextState = cycleTriState(filters.value.license[key])
  const license = { ...filters.value.license }
  if (nextState) license[key] = nextState
  else delete license[key]
  applyManual({ license })
}

function toggleMoreLicenses(): void {
  moreLicensesOpen.value = !moreLicensesOpen.value
  writeStorage('license_advanced_expanded', String(moreLicensesOpen.value))
}

// Presets
async function applyPreset(p: FilterPresetEntry): Promise<void> {
  if (activePreset.value === p.name) {
    clearAllFilters()
    return
  }
  let knownNames = baseModels.value.map((b) => b.name)
  if (!knownNames.length) {
    try {
      const fetched = await modelApi.baseModels()
      if (Array.isArray(fetched) && fetched.length) {
        baseModels.value = fetched
        knownNames = fetched.map((b) => b.name)
      }
    } catch {
      // Keep existing facet names when refresh fails.
    }
  }
  const patch = presetEntryToPatch(p, knownNames)
  await update(patch, { push: true })
  activePreset.value = p.name
  writeStorage(activePresetStorageKey, p.name)
  recordPresetUsed(p.name)
}

function openPresetInput(): void {
  refreshActivePreset()
  presetMoreOpen.value = false
  presetInputOpen.value = true
  presetNameError.value = ''
  presetNameWarning.value = false
  overwriteConfirmed.value = false
  void nextTick(() => presetNameInputEl.value?.focus())
}

function closePresetInput(): void {
  presetInputOpen.value = false
  presetNameError.value = ''
  presetNameWarning.value = false
  overwriteConfirmed.value = false
}

watch(presetNameDraft, () => {
  overwriteConfirmed.value = false
  presetNameError.value = ''
  presetNameWarning.value = false
})

async function submitPresetSave(): Promise<void> {
  const name = presetNameDraft.value.trim()
  const err = validatePresetName(name)
  if (err) {
    presetNameError.value = err
    presetNameWarning.value = false
    return
  }
  const exists = presets.value.some((p) => p.name === name)
  if (exists && !overwriteConfirmed.value) {
    overwriteConfirmed.value = true
    presetNameWarning.value = true
    presetNameError.value = t('header.filter.presetOverwriteConfirm', { name })
    return
  }
  try {
    const entry: FilterPresetEntry = {
      name,
      filters: filtersToClassicShape(filters.value),
      createdAt: Date.now(),
    }
    const nextList = upsertPresetEntry(presets.value, entry)
    const nextSetting = buildFilterPresetsSetting(ui.settings, props.apiPrefix, nextList)
    await saveAppSettings({ filter_presets: nextSetting })
    ui.settings.filter_presets = nextSetting
    presetInputOpen.value = false
    presetNameDraft.value = ''
    presetNameError.value = ''
    presetNameWarning.value = false
    overwriteConfirmed.value = false
    activePreset.value = name
    writeStorage(activePresetStorageKey, name)
    recordPresetUsed(name)
    toast.success(t('toast.presets.created', { name }))
  } catch (error) {
    toast.error(t('toast.presets.saveFailed', {}))
  }
}

function onPresetDeleteClick(name: string): void {
  if (deleteConfirmName.value === name) {
    if (deleteTimer) {
      clearTimeout(deleteTimer)
      deleteTimer = null
    }
    void deletePreset(name)
    return
  }
  deleteConfirmName.value = name
  if (deleteTimer) clearTimeout(deleteTimer)
  deleteTimer = setTimeout(() => {
    deleteConfirmName.value = ''
    deleteTimer = null
  }, 3000)
}

function togglePresetMore(): void {
  presetMoreOpen.value = !presetMoreOpen.value
}

async function applyOverflowPreset(p: FilterPresetEntry): Promise<void> {
  presetMoreOpen.value = false
  await applyPreset(p)
}

function onDocumentClick(event: MouseEvent): void {
  if (!presetMoreOpen.value) return
  const root = presetMoreRootEl.value
  if (root && event.target instanceof Node && root.contains(event.target)) return
  presetMoreOpen.value = false
}

async function deletePreset(name: string): Promise<void> {
  try {
    const nextList = removePresetEntry(presets.value, name)
    const nextSetting = buildFilterPresetsSetting(ui.settings, props.apiPrefix, nextList)
    await saveAppSettings({ filter_presets: nextSetting })
    ui.settings.filter_presets = nextSetting
    if (activePreset.value === name) clearActivePreset()
    forgetPresetUsed(name)
    deleteConfirmName.value = ''
    toast.success(t('toast.presets.deleted', { name }))
  } catch {
    toast.error(t('toast.presets.deleteFailed', {}))
  }
}

// Escape handling
function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  const hasVisibleModal = Array.from(
    document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="alertdialog"]'),
  ).some((el) => !el.hidden && el.getClientRects().length > 0)
  if (hasVisibleModal) return
  if (document.querySelector('[data-testid="context-menu-backdrop"]')) return
  if (presetMoreOpen.value) {
    event.preventDefault()
    event.stopImmediatePropagation()
    presetMoreOpen.value = false
    return
  }
  const hasOpenMenuOutsidePanel = Array.from(
    document.querySelectorAll<HTMLElement>('[role="menu"]'),
  ).some((el) => {
    if (el.closest('[data-testid="filter-inspector"]')) return false
    if (el.hidden || el.getAttribute('aria-hidden') === 'true' || el.getAttribute('data-state') === 'closed') return false
    return el.getClientRects().length > 0 || el.getAttribute('data-state') === 'open'
  })
  if (hasOpenMenuOutsidePanel) return
  if (event.target instanceof Element && event.target.closest('[role="menu"]')) return
  if (presetInputOpen.value) {
    event.preventDefault()
    event.stopImmediatePropagation()
    closePresetInput()
    return
  }
  if (event.target instanceof Element) {
    const tag = event.target.tagName.toLowerCase()
    const editable = targetIsContentEditable(event.target)
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || editable) return
  }
  if (props.delegateEscape) return
  event.preventDefault()
  event.stopImmediatePropagation()
  emit('close')
}

function targetIsContentEditable(target: Element): boolean {
  if (target instanceof HTMLElement && target.isContentEditable) return true
  return Boolean(target.closest('[contenteditable]:not([contenteditable="false"])'))
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
  window.addEventListener('focus', refreshActivePreset)
  window.addEventListener('click', onDocumentClick)
  // Legacy header.html renders Base Model and Tags on every page; only Model types
  // (and its companion Auto Tags) is restricted to loras/checkpoints/other.
  modelApi.baseModels()
    .then((list) => {
      baseModels.value = Array.isArray(list) ? list : []
    })
    .catch(() => {
      baseModels.value = []
    })
  modelApi.topTags(20)
    .then((list) => {
      topTags.value = Array.isArray(list) ? list : []
    })
    .catch(() => {
      topTags.value = []
    })
  if (showModelTypeFilters.value) {
    modelApi.modelTypes(20)
      .then((list) => {
        modelTypes.value = Array.isArray(list) ? list : []
      })
      .catch(() => {
        modelTypes.value = []
      })
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  window.removeEventListener('focus', refreshActivePreset)
  window.removeEventListener('click', onDocumentClick)
  if (tagDebounceTimer) clearTimeout(tagDebounceTimer)
  if (deleteTimer) clearTimeout(deleteTimer)
  if (tagAbort) tagAbort.abort()
})
</script>

<template>
  <aside
    data-testid="filter-inspector"
    :aria-label="t('webui.filter.title', {})"
    class="flex h-full w-[352px] max-w-[88vw] flex-none flex-col border-l border-line bg-surface text-ink"
  >
    <header class="flex flex-none items-center justify-between gap-2 px-4 pt-3.5 pb-2.5">
      <div class="flex items-center gap-2">
        <h2 class="font-sans text-sm font-semibold text-ink">{{ t('webui.filter.title', {}) }}</h2>
      </div>
      <div class="flex items-center gap-1">
        <button
          type="button"
          data-testid="filter-reset"
          class="h-7 rounded-md px-2 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
          @click="clearAllFilters"
        >
          {{ t('common.actions.reset', {}) }}
        </button>
        <button
          type="button"
          data-testid="filter-inspector-close"
          :aria-label="t('common.actions.close', {})"
          class="inline-flex size-7 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-hover hover:text-ink"
          @click="emit('close')"
        >
          <X :size="16" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
      <!-- 1. Saved presets -->
      <section
        v-if="!isRecipe"
        data-testid="filter-presets-section"
        class="space-y-2 pt-1"
        @pointerenter="refreshActivePreset"
        @focusin="refreshActivePreset"
      >
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-sans lm-t-label font-semibold text-ink">
            {{ t('header.filter.presets', {}) }}
          </h3>
          <span v-if="!presetInputOpen" class="inline-flex" :title="savePresetTooltip">
            <button
              type="button"
              data-testid="filter-preset-save-open"
              :disabled="activeCount === 0 || Boolean(activePreset)"
              class="h-6 rounded-md px-1.5 lm-t-label font-medium text-accent transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
              @click="openPresetInput"
            >
              {{ t('header.filter.saveCurrentPreset', {}) }}
            </button>
          </span>
        </div>

        <div v-if="presets.length" class="flex flex-wrap gap-1.5">
          <div
            v-for="p in inlinePresets"
            :key="p.name"
            class="group inline-flex h-7 items-center overflow-hidden rounded-[7px] border transition-colors"
            :class="activePreset === p.name ? 'border-accent-border bg-accent-soft' : 'border-line bg-transparent hover:bg-hover'"
          >
            <button
              type="button"
              data-testid="filter-preset-chip"
              :data-name="p.name"
              :data-active="activePreset === p.name ? 'true' : 'false'"
              :aria-pressed="activePreset === p.name"
              :title="activePreset === p.name ? t('webui.filter.presetActiveTooltip', {}) : t('header.filter.presetClickTooltip', { name: p.name })"
              class="inline-flex h-full items-center gap-1 px-2 lm-t-label font-medium transition-colors"
              :class="activePreset === p.name ? 'text-ink-strong' : 'text-ink-soft hover:text-ink'"
              @click="applyPreset(p)"
            >
              <Check v-if="activePreset === p.name" :size="12" :stroke-width="2" class="flex-none text-accent" aria-hidden="true" />
              <span class="max-w-[96px] truncate" :title="p.name">{{ p.name }}</span>
            </button>
            <button
              type="button"
              data-testid="filter-preset-delete"
              :data-name="p.name"
              :data-confirm="deleteConfirmName === p.name ? 'true' : 'false'"
              :aria-label="presetDeleteLabel(p.name)"
              :title="presetDeleteLabel(p.name)"
              class="mr-1 inline-flex items-center justify-center rounded-[5px] px-1 lm-t-label transition-opacity"
              :class="deleteConfirmName === p.name ? 'whitespace-nowrap bg-danger/20 font-semibold text-danger' : 'text-muted opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus:opacity-100 hover:text-danger hover:opacity-100'"
              @click.stop="onPresetDeleteClick(p.name)"
            >
              <template v-if="deleteConfirmName === p.name">{{ t('common.actions.confirm', {}) }}</template>
              <X v-else :size="12" :stroke-width="2" aria-hidden="true" />
            </button>
          </div>

          <div v-if="overflowPresets.length" ref="presetMoreRootEl" class="relative">
            <button
              type="button"
              data-testid="filter-preset-more"
              aria-haspopup="menu"
              :aria-expanded="presetMoreOpen"
              class="inline-flex h-7 items-center gap-1 rounded-[7px] border border-line bg-surface-2 px-2 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              @click="togglePresetMore"
            >
              <span>{{ t('webui.filter.morePresets', {}) }}</span>
              <ChevronDown :size="12" :stroke-width="2" aria-hidden="true" />
            </button>
            <div
              v-if="presetMoreOpen"
              role="menu"
              :aria-label="t('header.filter.presets', {})"
              class="absolute right-0 z-30 mt-1 w-48 rounded-lg border border-line-strong bg-surface p-1 shadow-[var(--lm-menu-shadow)]"
            >
              <div
                v-for="p in overflowPresets"
                :key="p.name"
                class="flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-hover"
                :class="activePreset === p.name ? 'bg-accent-soft' : ''"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="filter-preset-more-item"
                  :data-name="p.name"
                  :data-active="activePreset === p.name ? 'true' : 'false'"
                  :title="p.name"
                  class="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-1 text-left lm-t-label font-medium text-ink-soft hover:text-ink"
                  @click="applyOverflowPreset(p)"
                >
                  <span class="w-3.5 flex-none" aria-hidden="true"><Check v-if="activePreset === p.name" :size="12" :stroke-width="2" class="text-accent" /></span>
                  <span class="truncate">{{ p.name }}</span>
                </button>
                <button
                  type="button"
                  data-testid="filter-preset-delete"
                  :data-name="p.name"
                  :data-confirm="deleteConfirmName === p.name ? 'true' : 'false'"
                  :aria-label="presetDeleteLabel(p.name)"
                  :title="presetDeleteLabel(p.name)"
                  class="inline-flex shrink-0 items-center justify-center rounded-[5px] px-1.5 py-0.5 lm-t-label"
                  :class="deleteConfirmName === p.name ? 'bg-danger/20 font-semibold text-danger' : 'text-muted hover:text-danger'"
                  @click.stop="onPresetDeleteClick(p.name)"
                >
                  <template v-if="deleteConfirmName === p.name">{{ t('common.actions.confirm', {}) }}</template>
                  <X v-else :size="12" :stroke-width="2" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div v-if="presetInputOpen" class="space-y-1.5">
          <div class="flex items-center gap-2 rounded-md border border-line-strong bg-ground px-2.5 py-1.5 focus-within:border-accent">
            <input
              ref="presetNameInputEl"
              v-model="presetNameDraft"
              type="text"
              data-testid="filter-preset-name-input"
              maxlength="30"
              :placeholder="t('header.filter.presetNamePlaceholder', {})"
              class="min-w-0 flex-1 bg-transparent lm-t-label text-ink outline-none placeholder:text-muted"
              @keydown.enter="submitPresetSave"
              @keydown.esc.stop="closePresetInput"
            />
          </div>
          <div class="flex items-center gap-2">
            <p
              v-if="presetNameError"
              data-testid="filter-preset-name-error"
              class="min-w-0 flex-1 lm-t-micro"
              :class="presetNameWarning ? 'text-amber' : 'text-danger'"
            >
              {{ presetNameError }}
            </p>
            <div class="ml-auto flex flex-none items-center gap-1">
              <button
                type="button"
                data-testid="filter-preset-save-confirm"
                class="rounded-md bg-accent px-2 py-1 lm-t-label font-semibold text-accent-ink hover:opacity-90"
                @click="submitPresetSave"
              >
                {{ t('common.actions.save', {}) }}
              </button>
              <button
                type="button"
                data-testid="filter-preset-save-cancel"
                class="rounded-md px-2 py-1 lm-t-label text-ink-soft hover:bg-hover hover:text-ink"
                @click="closePresetInput"
              >
                {{ t('common.cancel', {}) }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. Base model (legacy header.html shows this on all pages) -->
      <section data-testid="filter-base-section" class="mt-3 space-y-2 border-t border-line pt-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-sans lm-t-label font-semibold text-ink">
            {{ t('header.filter.baseModel', {}) }}
          </h3>
          <span
            v-if="filters.baseModels.length > 0"
            data-testid="filter-base-selected-count"
            class="lm-t-label text-muted tabular-nums"
          >{{ filters.baseModels.length }}</span>
        </div>
        <div class="flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-ground px-2.5 focus-within:border-accent">
          <Search :size="14" :stroke-width="1.8" class="shrink-0 text-muted" aria-hidden="true" />
          <input
            v-model="baseQuery"
            type="text"
            data-testid="filter-base-search"
            :placeholder="t('header.filter.baseModelSearchPlaceholder', {})"
            class="min-w-0 flex-1 bg-transparent lm-t-label text-ink outline-none placeholder:text-muted"
            @keydown.esc.stop.prevent="baseQuery = ''"
          />
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="item in displayedBaseModels"
            :key="item.name"
            type="button"
            data-testid="filter-base-chip"
            :data-base="item.name"
            :aria-pressed="isBaseSelected(item.name)"
            :data-selected="isBaseSelected(item.name) ? 'true' : 'false'"
            :class="isBaseSelected(item.name) ? triChipClass('include') : triChipClass('off')"
            @click="toggleBaseModel(item.name)"
          >
            <Check v-if="isBaseSelected(item.name)" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
            {{ item.name === '__unknown__' ? t('common.status.unknown', {}) : item.name }}
            <span
              v-if="item.count !== undefined"
              :class="CHIP_COUNT_CLASS"
              :title="chipCountTitle(item.name, item.count)"
            >{{ formatChipCount(item.count) }}</span>
          </button>
        </div>
        <p v-if="!displayedBaseModels.length" data-testid="filter-base-empty" class="py-1 lm-t-label text-muted">
          {{ baseQuery.trim() ? t('header.filter.noBaseModelMatches', {}) : t('header.filter.noBaseModelsAvailable', {}) }}
        </p>
      </section>

      <!-- 3. Tags (legacy header.html shows Tags on all pages) -->
      <section data-testid="filter-tags-section" class="mt-3 space-y-2 border-t border-line pt-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h3 class="font-sans lm-t-label font-semibold text-ink">
              {{ isRecipe ? t('webui.recipes.tagsLabel', {}) : t('header.filter.modelTags', {}) }}
            </h3>
            <span
              v-if="tagSummaryText"
              data-testid="filter-tag-summary"
              class="lm-t-label text-muted tabular-nums"
              :title="tagSummaryTooltip"
              :aria-label="tagSummaryTooltip"
            >{{ tagSummaryText }}</span>
          </div>
          <div
            class="flex items-center rounded-md border border-line bg-ground p-0.5"
            role="group"
            :aria-label="t('webui.filter.tagLogicLabel', {})"
          >
            <button
              type="button"
              data-testid="filter-tag-logic-any"
              :aria-pressed="filters.tagLogic === 'any'"
              :title="t('header.filter.tagLogicAny', {})"
              class="h-[21px] rounded-[4px] px-2 lm-t-micro transition-colors"
              :class="filters.tagLogic === 'any' ? 'bg-surface-3 font-semibold text-ink' : 'text-muted hover:text-ink'"
              @click="applyManual({ tagLogic: 'any' })"
            >
              {{ t('header.filter.any', {}) }}
            </button>
            <button
              type="button"
              data-testid="filter-tag-logic-all"
              :aria-pressed="filters.tagLogic === 'all'"
              :title="t('header.filter.tagLogicAll', {})"
              class="h-[21px] rounded-[4px] px-2 lm-t-micro transition-colors"
              :class="filters.tagLogic === 'all' ? 'bg-surface-3 font-semibold text-ink' : 'text-muted hover:text-ink'"
              @click="applyManual({ tagLogic: 'all' })"
            >
              {{ t('header.filter.all', {}) }}
            </button>
          </div>
        </div>
        <div class="flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-ground px-2.5 focus-within:border-accent">
          <Search :size="14" :stroke-width="1.8" class="shrink-0 text-muted" aria-hidden="true" />
          <input
            ref="tagInputEl"
            v-model="tagQuery"
            type="text"
            data-testid="filter-tag-search"
            :placeholder="t('header.filter.tagSearchPlaceholder', {})"
            class="min-w-0 flex-1 bg-transparent lm-t-label text-ink outline-none placeholder:text-muted"
            @keydown.esc.stop.prevent="tagQuery = ''"
          />
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="tag in displayedTags"
            :key="tag"
            type="button"
            data-testid="filter-tag-chip"
            :data-tag="tag"
            :data-state="stateOfTag(tag)"
            :aria-pressed="stateOfTag(tag) === 'include'"
            :aria-label="triChipAriaLabel(tag, stateOfTag(tag))"
            :title="triCycleTitle()"
            :class="triChipClass(stateOfTag(tag))"
            @click="toggleTag(tag)"
          >
            <component :is="triMarkerIcon(stateOfTag(tag))" v-if="triMarkerIcon(stateOfTag(tag))" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
            {{ tag }}
            <span
              v-if="tagCountMap.get(tag) !== undefined"
              :class="CHIP_COUNT_CLASS"
              :title="chipCountTitle(tag, tagCountMap.get(tag)!)"
            >{{ formatChipCount(tagCountMap.get(tag)!) }}</span>
          </button>
          <button
            v-if="!tagQuery.trim()"
            type="button"
            data-testid="filter-tag-no-tags"
            :data-state="stateOfTag(NO_TAGS_FILTER_KEY)"
            :aria-pressed="stateOfTag(NO_TAGS_FILTER_KEY) === 'include'"
            :aria-label="triChipAriaLabel(t('header.filter.noTags', {}), stateOfTag(NO_TAGS_FILTER_KEY))"
            :title="triCycleTitle()"
            :class="[triChipClass(stateOfTag(NO_TAGS_FILTER_KEY)), 'border-dashed']"
            @click="toggleTag(NO_TAGS_FILTER_KEY)"
          >
            <component :is="triMarkerIcon(stateOfTag(NO_TAGS_FILTER_KEY))" v-if="triMarkerIcon(stateOfTag(NO_TAGS_FILTER_KEY))" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
            {{ t('header.filter.noTags', {}) }}
          </button>
        </div>
        <p
          v-if="tagQuery.trim() && !displayedTags.length"
          data-testid="filter-tag-empty"
          class="py-1 lm-t-label text-muted"
        >
          {{ t('header.filter.noTagMatches', {}) }}
        </p>
      </section>

      <!-- 4. Model types & Auto tags: legacy header.html limits Model types to
           loras/checkpoints/other, and createAutoTagFilters() only runs where that
           section exists (so embeddings, workflows and wildcards hide both). -->
      <section v-if="showModelTypeFilters" data-testid="filter-model-types-section" class="mt-3 space-y-3 border-t border-line pt-3">
        <div class="space-y-2">
          <h3 class="font-sans lm-t-label font-semibold text-ink">
            {{ t('header.filter.modelTypes', {}) }}
          </h3>
          <div class="flex min-w-0 flex-wrap gap-1.5">
            <button
              v-for="item in modelTypes"
              :key="item.type"
              type="button"
              data-testid="filter-type-chip"
              :data-type="item.type"
              :aria-pressed="filters.modelTypes.includes(item.type)"
              :class="filters.modelTypes.includes(item.type) ? triChipClass('include') : triChipClass('off')"
              @click="toggleModelType(item.type)"
            >
              <Check v-if="filters.modelTypes.includes(item.type)" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
              {{ modelTypeLabel(item.type) }}
              <span
                v-if="item.count !== undefined"
                :class="CHIP_COUNT_CLASS"
                :title="chipCountTitle(modelTypeLabel(item.type), item.count)"
              >{{ formatChipCount(item.count) }}</span>
            </button>
          </div>
        </div>
        <div class="space-y-2">
          <h3 class="font-sans lm-t-label font-semibold text-ink">
            {{ t('header.filter.autoTags', {}) }}
          </h3>
          <div class="flex min-w-0 flex-wrap gap-1.5">
            <button
              v-for="opt in AUTO_TAG_OPTIONS"
              :key="opt"
              type="button"
              data-testid="filter-auto-chip"
              :data-auto="opt"
              :data-state="autoState(opt)"
              :aria-pressed="autoState(opt) === 'include'"
              :aria-label="triChipAriaLabel(opt, autoState(opt))"
              :title="triCycleTitle()"
              :class="triChipClass(autoState(opt))"
              @click="toggleAutoTag(opt)"
            >
              <component :is="triMarkerIcon(autoState(opt))" v-if="triMarkerIcon(autoState(opt))" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
              {{ opt }}
            </button>
          </div>
        </div>
      </section>

      <!-- Recipe-specific facets: LoRA availability + embedded workflow -->
      <section v-if="isRecipe" class="mt-3 space-y-2 border-t border-line pt-3" data-testid="filter-recipe-avail-section">
        <h3 class="font-sans lm-t-label font-semibold text-ink">
          {{ t('webui.recipes.availLabel', {}) }}
        </h3>
        <div class="flex min-w-0 flex-wrap gap-1.5">
          <button
            v-for="opt in LORA_AVAILABILITY_OPTIONS"
            :key="opt.value"
            type="button"
            :data-testid="`filter-lora-avail-${opt.value}`"
            :data-avail="opt.value"
            :aria-pressed="filters.loraAvail?.includes(opt.value) ? 'true' : 'false'"
            :class="triChipClass(filters.loraAvail?.includes(opt.value) ? 'include' : 'off')"
            @click="toggleLoraAvail(opt.value)"
          >
            <Check v-if="filters.loraAvail?.includes(opt.value)" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
            {{ t(opt.labelKey, {}) }}
          </button>
        </div>
        <div class="pt-1">
          <button
            type="button"
            data-testid="filter-has-workflow-chip"
            :aria-pressed="filters.hasWorkflow ? 'true' : 'false'"
            :class="triChipClass(filters.hasWorkflow ? 'include' : 'off')"
            @click="applyManual({ hasWorkflow: !filters.hasWorkflow })"
          >
            <Check v-if="filters.hasWorkflow" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
            {{ t('webui.recipes.embeddedWorkflowLabel', {}) }}
          </button>
        </div>
      </section>

      <!-- 5. License (legacy `current_page != 'recipes'` keeps License on workflows/wildcards too) -->
      <section v-if="!isRecipe" data-testid="filter-license-section" class="mt-3 space-y-2 border-t border-line pt-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-sans lm-t-label font-semibold text-ink">
            {{ t('header.filter.license', {}) }}
          </h3>
          <button
            type="button"
            data-testid="filter-license-more"
            :aria-expanded="moreLicensesOpen"
            class="inline-flex h-6 items-center gap-1 rounded px-1 lm-t-label font-medium text-accent transition-colors hover:bg-accent-soft"
            @click="toggleMoreLicenses"
          >
            <span>{{ t('header.filter.morePermissions', {}) }}</span>
            <span
              v-if="advancedActiveCount > 0"
              data-testid="filter-license-more-count"
              class="rounded bg-accent-soft px-1 font-mono lm-t-micro text-accent"
            >{{ advancedActiveCount }}</span>
            <ChevronUp v-if="moreLicensesOpen" :size="14" :stroke-width="1.8" aria-hidden="true" />
            <ChevronDown v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="item in PRIMARY_LICENSE_ITEMS"
            :key="item.key"
            type="button"
            data-testid="filter-license-chip"
            :data-license="item.key"
            :data-state="licenseState(item.key)"
            :aria-pressed="licenseState(item.key) === 'include'"
            :aria-label="triChipAriaLabel(t(item.labelKey, {}, item.fallback), licenseState(item.key))"
            :title="t(item.tooltipKey, {}, item.tooltipFallback)"
            :class="triChipClass(licenseState(item.key))"
            @click="toggleLicense(item.key)"
          >
            <component :is="triMarkerIcon(licenseState(item.key))" v-if="triMarkerIcon(licenseState(item.key))" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
            {{ t(item.labelKey, {}, item.fallback) }}
          </button>
          <template v-if="moreLicensesOpen">
            <button
              v-for="key in ADVANCED_LICENSE_KEYS"
              :key="key"
              type="button"
              data-testid="filter-license-chip"
              :data-license="key"
              :data-state="licenseState(key)"
              :aria-pressed="licenseState(key) === 'include'"
              :aria-label="triChipAriaLabel(t(ADVANCED_LICENSE_LABELS[key].labelKey, {}, ADVANCED_LICENSE_LABELS[key].fallback), licenseState(key))"
              :title="t(ADVANCED_LICENSE_LABELS[key].tooltipKey, {}, ADVANCED_LICENSE_LABELS[key].tooltipFallback)"
              :class="triChipClass(licenseState(key))"
              @click="toggleLicense(key)"
            >
              <component :is="triMarkerIcon(licenseState(key))" v-if="triMarkerIcon(licenseState(key))" :size="12" :stroke-width="2" class="flex-none" aria-hidden="true" />
              {{ t(ADVANCED_LICENSE_LABELS[key].labelKey, {}, ADVANCED_LICENSE_LABELS[key].fallback) }}
            </button>
          </template>
        </div>
      </section>
    </div>

    <footer class="flex-none border-t border-line px-4 pt-3 pb-3.5">
      <button
        type="button"
        data-testid="filter-done"
        class="flex h-9 w-full items-center justify-center rounded-lg bg-accent px-3.5 lm-t-label font-semibold text-accent-ink transition-opacity hover:opacity-90"
        @click="emit('close')"
      >
        <span>{{ doneLabel }}</span>
      </button>
    </footer>
  </aside>
</template>
