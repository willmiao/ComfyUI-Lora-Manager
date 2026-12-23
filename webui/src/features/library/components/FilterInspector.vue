<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import { t } from '@/i18n'
import { readStorage, writeStorage } from '@/runtime/theme'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import {
  fetchBaseModels,
  fetchLoraModelTypes,
  fetchLoraTopTags,
  saveAppSettings,
  searchLoraTags,
} from '@/api/lora'
import { useLibraryRouteState, type LibraryFilters } from '../libraryQuery'
import {
  ADVANCED_LICENSE_KEYS,
  AUTO_TAG_OPTIONS,
  NO_TAGS_FILTER_KEY,
  activeFilterCount,
  buildFilterPresetsSetting,
  cycleTriState,
  filtersToClassicShape,
  presetEntryToPatch,
  readLoraPresets,
  removePresetEntry,
  toggleTriTagArrays,
  upsertPresetEntry,
  validatePresetName,
  type FilterPresetEntry,
  type TriState,
} from '../filterState'

type FacetState = TriState | 'off'

const emit = defineEmits<{
  close: []
}>()

const { filters, update } = useLibraryRouteState()
const ui = useUiStore()
const toast = useToastStore()

const CHIP_BASE = 'rounded-md border px-2 py-1 text-xs font-medium transition-colors'

const PRIMARY_LICENSE_ITEMS = [
  { key: 'noCredit', labelKey: 'header.filter.noCreditRequired', fallback: 'No Credit Required' },
  { key: 'allowSelling', labelKey: 'header.filter.allowSellingGeneratedContent', fallback: 'Allow Selling' },
] as const

const ADVANCED_LICENSE_LABELS: Record<string, { labelKey: string; fallback: string }> = {
  sellModel: { labelKey: 'header.filter.sellModel', fallback: 'Sell Model' },
  genServices: { labelKey: 'header.filter.generationServices', fallback: 'Generation Services' },
  merges: { labelKey: 'header.filter.createMerges', fallback: 'Create Merges' },
  mergeRelicense: { labelKey: 'header.filter.mergeRelicense', fallback: 'Different Merge Permissions' },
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
const activePreset = ref<string>(readStorage('loras_active_preset') || '')
const presets = computed(() => readLoraPresets(ui.settings))
const presetInputOpen = ref(false)
const presetNameDraft = ref('')
const presetNameError = ref('')
const presetNameInputEl = ref<HTMLInputElement | null>(null)
const overwriteConfirmed = ref(false)
const deleteConfirmName = ref<string>('')
let deleteTimer: ReturnType<typeof setTimeout> | null = null

// License
const moreLicensesOpen = ref<boolean>(readStorage('license_advanced_expanded') === 'true')

const activeCount = computed(() => activeFilterCount(filters.value))

const displayedBaseModels = computed(() => {
  const query = baseQuery.value.trim().toLowerCase()
  const matches = baseModels.value.filter((item) => !query || item.name.toLowerCase().includes(query))
  const limit = query ? 20 : 14
  const result = matches.slice(0, limit)
  const shown = new Set(result.map((item) => item.name))
  for (const name of filters.value.baseModels) {
    if (shown.has(name)) continue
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

function triChipClass(state: FacetState): string {
  if (state === 'include') return `${CHIP_BASE} border-accent-border bg-accent-soft text-accent`
  if (state === 'exclude') return `${CHIP_BASE} border-danger/40 bg-danger/10 text-danger`
  return `${CHIP_BASE} border-line bg-surface-2 text-ink-soft hover:bg-hover`
}

function clearActivePreset(): void {
  activePreset.value = ''
  writeStorage('loras_active_preset', '')
}

function applyManual(patch: Partial<LibraryFilters>): void {
  clearActivePreset()
  void update(patch)
}

function clearAllFilters(): void {
  clearActivePreset()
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
    },
    { push: true },
  )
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
    searchLoraTags(query, 20, undefined, controller.signal)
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
  return MODEL_TYPE_LABELS[type] || type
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
      const fetched = await fetchBaseModels()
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
  writeStorage('loras_active_preset', p.name)
}

function openPresetInput(): void {
  presetInputOpen.value = true
  presetNameError.value = ''
  overwriteConfirmed.value = false
  void nextTick(() => presetNameInputEl.value?.focus())
}

function closePresetInput(): void {
  presetInputOpen.value = false
  presetNameError.value = ''
  overwriteConfirmed.value = false
}

watch(presetNameDraft, () => {
  overwriteConfirmed.value = false
})

async function submitPresetSave(): Promise<void> {
  const name = presetNameDraft.value.trim()
  const err = validatePresetName(name)
  if (err) {
    presetNameError.value = err
    return
  }
  const exists = presets.value.some((p) => p.name === name)
  if (exists && !overwriteConfirmed.value) {
    overwriteConfirmed.value = true
    presetNameError.value = 'Preset exists — click Save again to overwrite'
    return
  }
  try {
    const entry: FilterPresetEntry = {
      name,
      filters: filtersToClassicShape(filters.value),
      createdAt: Date.now(),
    }
    const nextList = upsertPresetEntry(presets.value, entry)
    const nextSetting = buildFilterPresetsSetting(ui.settings, nextList)
    await saveAppSettings({ filter_presets: nextSetting })
    ui.settings.filter_presets = nextSetting
    presetInputOpen.value = false
    presetNameDraft.value = ''
    presetNameError.value = ''
    overwriteConfirmed.value = false
    activePreset.value = name
    writeStorage('loras_active_preset', name)
    toast.success(t('toast.presets.created', { name }, `Preset "${name}" created`))
  } catch (error) {
    toast.error(t('toast.presets.saveFailed', {}, 'Could not save preset'))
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

async function deletePreset(name: string): Promise<void> {
  try {
    const nextList = removePresetEntry(presets.value, name)
    const nextSetting = buildFilterPresetsSetting(ui.settings, nextList)
    await saveAppSettings({ filter_presets: nextSetting })
    ui.settings.filter_presets = nextSetting
    if (activePreset.value === name) clearActivePreset()
    deleteConfirmName.value = ''
    toast.success(t('toast.presets.deleted', { name }, `Preset "${name}" deleted`))
  } catch {
    toast.error(t('toast.presets.deleteFailed', {}, 'Could not delete preset'))
  }
}

// Escape handling
function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  const hasVisibleModal = Array.from(
    document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="alertdialog"]'),
  ).some((el) => !el.hidden && el.getClientRects().length > 0)
  if (hasVisibleModal) return
  if (presetInputOpen.value) {
    event.preventDefault()
    event.stopImmediatePropagation()
    closePresetInput()
    return
  }
  event.preventDefault()
  event.stopImmediatePropagation()
  emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
  fetchBaseModels()
    .then((list) => {
      baseModels.value = Array.isArray(list) ? list : []
    })
    .catch(() => {
      baseModels.value = []
    })
  fetchLoraTopTags(20)
    .then((list) => {
      topTags.value = Array.isArray(list) ? list : []
    })
    .catch(() => {
      topTags.value = []
    })
  fetchLoraModelTypes(20)
    .then((list) => {
      modelTypes.value = Array.isArray(list) ? list : []
    })
    .catch(() => {
      modelTypes.value = []
    })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  if (tagDebounceTimer) clearTimeout(tagDebounceTimer)
  if (deleteTimer) clearTimeout(deleteTimer)
  if (tagAbort) tagAbort.abort()
})
</script>

<template>
  <aside
    data-testid="filter-inspector"
    aria-label="Filters"
    class="flex h-full w-[352px] max-w-[88vw] flex-none flex-col border-l border-line bg-surface text-ink"
  >
    <header class="flex flex-none items-center justify-between gap-2 border-b border-line px-4 py-3.5">
      <div class="flex items-center gap-2">
        <h2 class="lm-t-h2 font-semibold text-ink">{{ t('header.filter.title', {}, 'Filter Models') }}</h2>
        <span
          data-testid="filter-inspector-count"
          class="rounded-full bg-surface-2 px-2 py-0.5 font-mono text-xs text-ink-soft"
        >{{ activeCount }}</span>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          data-testid="filter-reset"
          class="text-xs font-medium text-ink-soft hover:text-accent"
          @click="clearAllFilters"
        >
          {{ t('common.actions.reset', {}, 'Reset') }}
        </button>
        <button
          type="button"
          data-testid="filter-inspector-close"
          :aria-label="t('common.actions.close', {}, 'Close')"
          class="rounded p-1 text-ink-soft hover:bg-hover hover:text-ink"
          @click="emit('close')"
        >
          <X :size="16" />
        </button>
      </div>
    </header>

    <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
      <!-- 1. Saved presets -->
      <section data-testid="filter-presets-section" class="space-y-2">
        <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-soft">
          {{ t('header.filter.presets', {}, 'Presets') }}
        </h3>
        <div v-if="presets.length" class="flex flex-wrap gap-1.5">
          <div
            v-for="p in presets"
            :key="p.name"
            class="flex items-center overflow-hidden rounded-md border"
            :class="activePreset === p.name ? 'border-accent-border bg-accent-soft' : 'border-line bg-surface-2'"
          >
            <button
              type="button"
              data-testid="filter-preset-chip"
              :data-name="p.name"
              :data-active="activePreset === p.name ? 'true' : 'false'"
              class="px-2 py-1 text-xs font-medium transition-colors"
              :class="activePreset === p.name ? 'text-accent' : 'text-ink-soft hover:text-ink'"
              @click="applyPreset(p)"
            >
              {{ p.name }}
            </button>
            <button
              type="button"
              data-testid="filter-preset-delete"
              :data-name="p.name"
              :data-confirm="deleteConfirmName === p.name ? 'true' : 'false'"
              :aria-label="t('header.filter.presetDeleteTooltip', {}, 'Delete preset')"
              class="px-1.5 py-1 text-xs transition-colors"
              :class="deleteConfirmName === p.name ? 'text-danger' : 'text-ink-soft hover:text-danger'"
              @click.stop="onPresetDeleteClick(p.name)"
            >
              {{ deleteConfirmName === p.name ? '!' : '×' }}
            </button>
          </div>
        </div>

        <div v-if="!presetInputOpen">
          <button
            type="button"
            data-testid="filter-preset-save-open"
            :disabled="activeFilterCount(filters) === 0 || Boolean(activePreset)"
            class="rounded-md border border-line bg-surface-2 px-2 py-1 text-xs font-medium text-ink-soft transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-45"
            @click="openPresetInput"
          >
            {{ t('header.filter.saveCurrentPreset', {}, '+ Save current') }}
          </button>
        </div>
        <div v-else class="space-y-1.5 rounded-md border border-line bg-surface-2 p-2">
          <input
            ref="presetNameInputEl"
            v-model="presetNameDraft"
            type="text"
            data-testid="filter-preset-name-input"
            maxlength="30"
            :placeholder="t('header.filter.presetNamePlaceholder', {}, 'Preset name...')"
            class="w-full rounded border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent"
            @keydown.enter="submitPresetSave"
            @keydown.esc.stop="closePresetInput"
          />
          <p v-if="presetNameError" data-testid="filter-preset-name-error" class="text-[11px] text-danger">
            {{ presetNameError }}
          </p>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="filter-preset-save-confirm"
              class="rounded bg-accent px-2 py-1 text-xs font-semibold text-accent-ink hover:opacity-90"
              @click="submitPresetSave"
            >
              {{ t('common.actions.save', {}, 'Save') }}
            </button>
            <button
              type="button"
              data-testid="filter-preset-save-cancel"
              class="rounded px-2 py-1 text-xs text-ink-soft hover:bg-hover hover:text-ink"
              @click="closePresetInput"
            >
              {{ t('common.cancel', {}, 'Cancel') }}
            </button>
          </div>
        </div>
      </section>

      <!-- 2. Base model -->
      <section class="space-y-2">
        <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-soft">
          {{ t('header.filter.baseModel', {}, 'Base Model') }}
        </h3>
        <input
          v-model="baseQuery"
          type="search"
          data-testid="filter-base-search"
          :placeholder="t('header.filter.baseModelSearchPlaceholder', {}, 'Search base models...')"
          class="w-full rounded-md border border-line bg-surface-2 px-2 py-1 text-xs text-ink outline-none focus:border-accent"
        />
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
            {{ item.name }}<span v-if="item.count !== undefined" class="ml-1 opacity-70">{{ item.count }}</span>
          </button>
        </div>
      </section>

      <!-- 3. Tags -->
      <section class="space-y-2">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-soft">
              {{ t('header.filter.modelTags', {}, 'Tags') }}
            </h3>
            <span class="font-mono text-[11px] text-ink-soft">
              {{ filters.tagInclude.length }}/{{ filters.tagExclude.length }}
            </span>
          </div>
          <div class="flex overflow-hidden rounded-md border border-line text-xs">
            <button
              type="button"
              data-testid="filter-tag-logic-any"
              :aria-pressed="filters.tagLogic === 'any'"
              class="px-2 py-0.5 font-medium transition-colors"
              :class="filters.tagLogic === 'any' ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-ink-soft'"
              @click="applyManual({ tagLogic: 'any' })"
            >
              {{ t('header.filter.any', {}, 'Any') }}
            </button>
            <button
              type="button"
              data-testid="filter-tag-logic-all"
              :aria-pressed="filters.tagLogic === 'all'"
              class="px-2 py-0.5 font-medium transition-colors"
              :class="filters.tagLogic === 'all' ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-ink-soft'"
              @click="applyManual({ tagLogic: 'all' })"
            >
              {{ t('header.filter.all', {}, 'All') }}
            </button>
          </div>
        </div>
        <input
          ref="tagInputEl"
          v-model="tagQuery"
          type="search"
          data-testid="filter-tag-search"
          :placeholder="t('header.filter.tagSearchPlaceholder', {}, 'Search tags...')"
          class="w-full rounded-md border border-line bg-surface-2 px-2 py-1 text-xs text-ink outline-none focus:border-accent"
        />
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="tag in displayedTags"
            :key="tag"
            type="button"
            data-testid="filter-tag-chip"
            :data-tag="tag"
            :data-state="stateOfTag(tag)"
            :class="triChipClass(stateOfTag(tag))"
            @click="toggleTag(tag)"
          >
            {{ tag }}<span v-if="tagCountMap.get(tag)" class="ml-1 opacity-70">{{ tagCountMap.get(tag) }}</span>
          </button>
          <button
            v-if="!tagQuery.trim()"
            type="button"
            data-testid="filter-tag-no-tags"
            :data-state="stateOfTag(NO_TAGS_FILTER_KEY)"
            :class="triChipClass(stateOfTag(NO_TAGS_FILTER_KEY))"
            @click="toggleTag(NO_TAGS_FILTER_KEY)"
          >
            {{ t('header.filter.noTags', {}, 'No tags') }}
          </button>
        </div>
      </section>

      <!-- 4. Model types & Auto tags -->
      <section class="space-y-3">
        <div class="space-y-2">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-soft">
            {{ t('header.filter.modelTypes', {}, 'Model Types') }}
          </h3>
          <div class="flex flex-wrap gap-1.5">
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
              {{ modelTypeLabel(item.type) }}<span v-if="item.count !== undefined" class="ml-1 opacity-70">{{ item.count }}</span>
            </button>
          </div>
        </div>
        <div class="space-y-2">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-soft">
            {{ t('header.filter.autoTags', {}, 'Auto Tags') }}
          </h3>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in AUTO_TAG_OPTIONS"
              :key="opt"
              type="button"
              data-testid="filter-auto-chip"
              :data-auto="opt"
              :data-state="autoState(opt)"
              :class="triChipClass(autoState(opt))"
              @click="toggleAutoTag(opt)"
            >
              {{ opt }}
            </button>
          </div>
        </div>
      </section>

      <!-- 5. License -->
      <section class="space-y-2">
        <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-soft">
          {{ t('header.filter.license', {}, 'License') }}
        </h3>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="item in PRIMARY_LICENSE_ITEMS"
            :key="item.key"
            type="button"
            data-testid="filter-license-chip"
            :data-license="item.key"
            :data-state="licenseState(item.key)"
            :class="triChipClass(licenseState(item.key))"
            @click="toggleLicense(item.key)"
          >
            {{ t(item.labelKey, {}, item.fallback) }}
          </button>
        </div>
        <button
          type="button"
          data-testid="filter-license-more"
          :aria-expanded="moreLicensesOpen"
          class="flex items-center gap-1.5 text-xs font-medium text-ink-soft hover:text-ink"
          @click="toggleMoreLicenses"
        >
          <span>{{ t('header.filter.morePermissions', {}, 'More Permissions') }}</span>
          <span
            v-if="advancedActiveCount > 0"
            data-testid="filter-license-more-count"
            class="rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-mono text-accent"
          >{{ advancedActiveCount }}</span>
        </button>
        <div v-if="moreLicensesOpen" class="flex flex-wrap gap-1.5">
          <button
            v-for="key in ADVANCED_LICENSE_KEYS"
            :key="key"
            type="button"
            data-testid="filter-license-chip"
            :data-license="key"
            :data-state="licenseState(key)"
            :class="triChipClass(licenseState(key))"
            @click="toggleLicense(key)"
          >
            {{ t(ADVANCED_LICENSE_LABELS[key].labelKey, {}, ADVANCED_LICENSE_LABELS[key].fallback) }}
          </button>
        </div>
      </section>
    </div>

    <footer class="flex-none border-t border-line p-3.5">
      <button
        type="button"
        data-testid="filter-done"
        class="w-full rounded-lg bg-accent px-3 py-2 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90"
        @click="emit('close')"
      >
        {{ t('common.actions.done', {}, 'Done') }}
      </button>
    </footer>
  </aside>
</template>
