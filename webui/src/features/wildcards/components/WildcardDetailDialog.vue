<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  Check,
  Copy,
  Dices,
  LoaderCircle,
  Settings2,
  Trash2,
  X,
} from '@lucide/vue'
import type { WildcardConflict, WildcardEntrySummary, WildcardResource } from '@/api/wildcards'
import {
  activateWildcard,
  deactivateWildcard,
  deleteWildcard,
  fetchWildcardContent,
  fetchWildcardEntries,
} from '@/api/wildcards'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import WildcardActivateDialog from './WildcardActivateDialog.vue'
import {
  entryEffectiveKey,
  errorMessageOf,
  extractWildcardFailure,
  formatWildcardReference,
  isConflictFailure,
  wildcardFormatLabel,
} from '../utils'

const props = defineProps<{
  resource: WildcardResource
}>()

const emit = defineEmits<{
  close: []
  updated: [resource: WildcardResource]
  deleted: [filePath: string]
}>()

const VALUES_PAGE_SIZE = 100
const KEY_RENDER_LIMIT = 300

const toast = useToastStore()
const current = ref<WildcardResource>(props.resource)
const activeTab = ref<'keys' | 'source'>('keys')
const keyFilter = ref('')
const selectedKey = ref('')
const values = ref<string[]>([])
const valuesTotal = ref(0)
const valuesLoading = ref(false)
const valuesError = ref('')
const valuesSourcePath = ref('')
const randomPick = ref<string | null>(null)
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

const actionBusy = ref(false)
const showActivateSettings = ref(false)
const activateInitialConflicts = ref<WildcardConflict[]>([])
const activateInitialError = ref('')

const confirmDelete = ref(false)
const deleting = ref(false)

const sourcePaths = computed(() => {
  const unique = new Set<string>()
  for (const entry of entries.value) {
    if (entry.source_path) unique.add(entry.source_path)
  }
  return Array.from(unique)
})
const selectedSourcePath = ref('')
const sourceContent = ref('')
const sourceLoading = ref(false)
const sourceError = ref('')

const entries = computed<WildcardEntrySummary[]>(() => current.value.entries || [])
const filteredEntries = computed(() => {
  const q = keyFilter.value.trim().toLowerCase()
  if (!q) return entries.value
  return entries.value.filter((entry) =>
    entry.key.toLowerCase().includes(q) || (entry.effective_key || '').toLowerCase().includes(q),
  )
})
const visibleEntries = computed(() => filteredEntries.value.slice(0, KEY_RENDER_LIMIT))
const selectedEntry = computed<WildcardEntrySummary | null>(
  () => entries.value.find((entry) => entry.key === selectedKey.value) || null,
)
const referenceText = computed(() =>
  selectedEntry.value ? formatWildcardReference(entryEffectiveKey(selectedEntry.value)) : '',
)
const canCopy = computed(() => Boolean(selectedEntry.value) && !selectedEntry.value?.reference_problem)
const copyTooltip = computed(() => {
  const reason = selectedEntry.value?.reference_problem
  if (reason) {
    const params = { reason }
    return t('wildcards.details.unreferenceableKey', params)
  }
  return t('wildcards.details.copyKey', {})
})
const copyButtonLabel = computed(() =>
  copied.value ? t('wildcards.details.copied', {}) : t('wildcards.details.copyKey', {}),
)
const renderLimitText = computed(() => {
  const params = { shown: KEY_RENDER_LIMIT, total: filteredEntries.value.length }
  return t('wildcards.details.renderLimit', params)
})
const offsetInfoText = computed(() => {
  const from = values.value.length ? 1 : 0
  const params = { from, to: values.value.length, total: valuesTotal.value }
  return t('modulePages.wildcardsOffsetInfo', params)
})
const formatLabel = computed(() => wildcardFormatLabel(current.value))
const namespaceLabel = computed(() => current.value.activation_namespace || '')

let entriesSeq = 0
let sourceSeq = 0

async function loadValues(reset: boolean): Promise<void> {
  const entry = selectedEntry.value
  if (!entry) return
  const seq = ++entriesSeq
  const offset = reset ? 0 : values.value.length
  valuesLoading.value = true
  valuesError.value = ''
  try {
    const res = await fetchWildcardEntries(current.value.file_path, entry.key, offset, VALUES_PAGE_SIZE)
    if (seq !== entriesSeq) return
    const chunk = Array.isArray(res.values) ? res.values : []
    values.value = reset ? chunk : [...values.value, ...chunk]
    valuesTotal.value = typeof res.total === 'number' ? res.total : values.value.length
    if (res.source_path) valuesSourcePath.value = res.source_path
    else if (entry.source_path) valuesSourcePath.value = entry.source_path
  } catch {
    if (seq !== entriesSeq) return
    valuesError.value = t('wildcards.details.loadFailed', {})
    if (reset) values.value = []
  } finally {
    if (seq === entriesSeq) valuesLoading.value = false
  }
}

function selectEntry(entry: WildcardEntrySummary): void {
  selectedKey.value = entry.key
  values.value = []
  valuesTotal.value = 0
  randomPick.value = null
  copied.value = false
  valuesSourcePath.value = entry.source_path || ''
  void loadValues(true)
}

async function loadSource(): Promise<void> {
  const path = selectedSourcePath.value || sourcePaths.value[0] || current.value.file_name || ''
  selectedSourcePath.value = path
  if (!path) {
    sourceError.value = t('wildcards.details.loadFailed', {})
    sourceContent.value = ''
    return
  }
  const seq = ++sourceSeq
  sourceLoading.value = true
  sourceError.value = ''
  try {
    const res = await fetchWildcardContent(current.value.file_path, path)
    if (seq !== sourceSeq) return
    sourceContent.value = res.content || ''
  } catch {
    if (seq !== sourceSeq) return
    sourceError.value = t('wildcards.details.loadFailed', {})
    sourceContent.value = ''
  } finally {
    if (seq === sourceSeq) sourceLoading.value = false
  }
}

function selectTab(tab: 'keys' | 'source'): void {
  activeTab.value = tab
  if (tab === 'source') void loadSource()
}

async function copyReference(): Promise<void> {
  if (!canCopy.value || !referenceText.value) return
  try {
    await navigator.clipboard.writeText(referenceText.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1600)
  } catch {
    toast.error(t('wildcards.details.copyKey', {}))
  }
}

function randomSample(): void {
  if (!values.value.length) return
  const index = Math.floor(Math.random() * values.value.length)
  randomPick.value = values.value[index] ?? null
}

function problemLabel(reason?: string | null): string {
  const params = { reason: reason || '' }
  return t('wildcards.details.unreferenceableKey', params)
}

function applyResource(next: WildcardResource | undefined): void {
  if (!next) return
  current.value = next
  emit('updated', next)
  if (!entries.value.some((entry) => entry.key === selectedKey.value)) {
    const first = entries.value[0]
    if (first) selectEntry(first)
  }
}

async function quickActivate(): Promise<void> {
  if (actionBusy.value) return
  actionBusy.value = true
  try {
    const res = await activateWildcard(current.value.file_path)
    applyResource(res.resource || { ...current.value, active: true })
    toast.success(t('wildcards.messages.activated', {}))
  } catch (error) {
    const failure = extractWildcardFailure(error)
    if (isConflictFailure(failure)) {
      openActivationSettings(failure.conflicts, failure.message)
    } else {
      const params = { message: failure.message }
      toast.error(t('modulePages.wildcardsActivateFailed', params))
    }
  } finally {
    actionBusy.value = false
  }
}

async function deactivate(): Promise<void> {
  if (actionBusy.value) return
  actionBusy.value = true
  try {
    const res = await deactivateWildcard(current.value.file_path)
    applyResource(res.resource || { ...current.value, active: false })
    toast.success(t('wildcards.messages.deactivated', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toast.error(t('modulePages.wildcardsDeactivateFailed', params))
  } finally {
    actionBusy.value = false
  }
}

function openActivationSettings(
  initialConflicts: WildcardConflict[] = [],
  initialError = '',
): void {
  activateInitialConflicts.value = initialConflicts
  activateInitialError.value = initialError
  showActivateSettings.value = true
}

async function onDeleteConfirmed(): Promise<void> {
  if (deleting.value) return
  deleting.value = true
  try {
    await deleteWildcard(current.value.file_path)
    toast.success(t('modulePages.wildcardsDeleteDone', {}))
    emit('deleted', current.value.file_path)
    emit('close')
  } catch (error) {
    toast.error(errorMessageOf(error))
    confirmDelete.value = false
  } finally {
    deleting.value = false
  }
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key !== 'Escape') return
  if (showActivateSettings.value) return
  ev.stopPropagation()
  ev.preventDefault()
  emit('close')
}

watch(
  () => props.resource,
  (next) => {
    current.value = next
  },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  const first = entries.value[0]
  if (first) selectEntry(first)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[108] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="wildcard-detail-overlay"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wildcard-detail-title"
        class="flex h-[min(780px,calc(100vh-32px))] w-[min(1120px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-[var(--lm-shadow)]"
        data-testid="wildcard-detail-dialog"
        @click.stop
      >
        <!-- Header -->
        <div class="shrink-0 border-b border-line px-5 pb-3.5 pt-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <h2 id="wildcard-detail-title" class="truncate text-[16px] font-semibold text-ink-strong" :title="current.file_path">
                  {{ current.file_name || current.model_name || current.file_path }}
                </h2>
                <span
                  class="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                  :class="current.active ? 'bg-accent text-accent-ink' : 'border border-line bg-surface-2 text-muted'"
                  data-testid="detail-active-badge"
                >
                  {{ current.active ? t('modulePages.wildcardsActiveBadge', {}) : t('modulePages.wildcardsInactiveBadge', {}) }}
                </span>
                <span class="rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-ink-soft">
                  {{ formatLabel }}
                </span>
              </div>
              <p class="mt-1 break-all font-mono text-[11.5px] text-muted" :title="current.file_path">{{ current.file_path }}</p>
              <p v-if="namespaceLabel" class="mt-1 text-[11.5px] text-subtle">
                {{ t('modulePages.wildcardsNamespaceLabel', {}) }}:
                <span class="font-mono text-ink-soft">{{ namespaceLabel }}</span>
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                v-if="!current.active"
                type="button"
                class="inline-flex h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink hover:bg-accent/90 disabled:opacity-50"
                :disabled="actionBusy"
                data-testid="detail-activate-btn"
                @click="quickActivate"
              >
                {{ t('wildcards.actions.activate', {}) }}
              </button>
              <button
                v-else
                type="button"
                class="inline-flex h-[34px] items-center rounded-lg border border-line-strong bg-transparent px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-50"
                :disabled="actionBusy"
                data-testid="detail-deactivate-btn"
                @click="deactivate"
              >
                {{ t('wildcards.actions.deactivate', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-[34px] items-center gap-1.5 rounded-lg border border-line-strong bg-transparent px-3 text-[12px] font-medium text-ink-soft hover:bg-hover hover:text-ink"
                data-testid="detail-activation-settings"
                @click="openActivationSettings()"
              >
                <Settings2 :size="14" aria-hidden="true" />
                {{ t('wildcards.activation.settingsTitle', {}) }}
              </button>
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink"
                :aria-label="t('common.actions.close', {})"
                data-testid="detail-close-btn"
                @click="emit('close')"
              >
                <X :size="17" />
              </button>
            </div>
          </div>

          <!-- Tabs + delete -->
          <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1 rounded-[10px] border border-line bg-surface-2 p-0.5">
              <button
                type="button"
                class="rounded-lg px-3 py-1 text-[12px] font-medium transition-colors"
                :class="activeTab === 'keys' ? 'bg-accent-soft text-ink font-semibold' : 'text-muted hover:text-ink'"
                data-testid="detail-tab-keys"
                @click="selectTab('keys')"
              >
                {{ t('wildcards.details.keys', {}) }}
              </button>
              <button
                type="button"
                class="rounded-lg px-3 py-1 text-[12px] font-medium transition-colors"
                :class="activeTab === 'source' ? 'bg-accent-soft text-ink font-semibold' : 'text-muted hover:text-ink'"
                data-testid="detail-tab-source"
                @click="selectTab('source')"
              >
                {{ t('modulePages.wildcardsSourceTab', {}) }}
              </button>
            </div>

            <div class="flex items-center gap-2">
              <button
                v-if="!confirmDelete"
                type="button"
                class="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] text-muted hover:bg-hover hover:text-danger"
                :title="t('modulePages.wildcardsDeleteResource', {})"
                data-testid="detail-delete-btn"
                @click="confirmDelete = true"
              >
                <Trash2 :size="13" aria-hidden="true" />
                {{ t('modulePages.wildcardsDeleteResource', {}) }}
              </button>
              <div v-else class="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1">
                <span class="text-[11.5px] text-danger">{{ t('modulePages.wildcardsDeleteConfirmHint', {}) }}</span>
                <button
                  type="button"
                  class="text-[11.5px] font-medium text-ink-soft hover:underline"
                  data-testid="detail-delete-cancel"
                  @click="confirmDelete = false"
                >
                  {{ t('common.actions.cancel', {}) }}
                </button>
                <button
                  type="button"
                  class="rounded bg-danger px-2 py-0.5 text-[11.5px] font-semibold text-white disabled:opacity-50"
                  :disabled="deleting"
                  data-testid="detail-delete-confirm"
                  @click="onDeleteConfirmed"
                >
                  {{ t('common.actions.confirm', {}) }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Keys tab: two columns -->
        <div v-if="activeTab === 'keys'" class="flex min-h-0 flex-1 flex-col md:flex-row">
          <!-- Left: keys -->
          <div class="flex max-h-[240px] w-full shrink-0 flex-col border-b border-line md:max-h-none md:w-[340px] md:border-b-0 md:border-r">
            <div class="border-b border-line px-3.5 py-2.5">
              <div class="mb-2 flex items-center justify-between text-[11.5px]">
                <span class="font-medium text-ink-soft">{{ t('wildcards.details.keys', {}) }}</span>
                <span class="text-subtle">{{ t('wildcards.card.keys', { count: entries.length }) }}</span>
              </div>
              <input
                v-model="keyFilter"
                type="search"
                autocomplete="off"
                :placeholder="t('wildcards.details.filterKeys', {})"
                :aria-label="t('wildcards.details.filterKeys', {})"
                class="h-8 w-full rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-2.5 text-[12px] text-ink outline-none focus:border-accent-border"
                data-testid="detail-key-filter"
              />
            </div>

            <div class="min-h-0 flex-1 overflow-y-auto p-1.5" data-testid="detail-keys-list">
              <p v-if="!entries.length" class="px-3 py-6 text-center text-[12px] text-subtle">
                {{ t('wildcards.details.empty', {}) }}
              </p>
              <p v-else-if="!filteredEntries.length" class="px-3 py-6 text-center text-[12px] text-subtle">
                {{ t('wildcards.details.noMatches', {}) }}
              </p>
              <template v-else>
                <button
                  v-for="entry in visibleEntries"
                  :key="entry.key"
                  type="button"
                  class="mb-0.5 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors"
                  :class="selectedKey === entry.key ? 'bg-accent-soft' : 'hover:bg-hover'"
                  data-testid="detail-key-item"
                  :data-key="entry.key"
                  @click="selectEntry(entry)"
                >
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="truncate font-mono text-[12px] font-medium text-ink" :title="entryEffectiveKey(entry)">
                        {{ entryEffectiveKey(entry) }}
                      </span>
                      <AlertTriangle
                        v-if="entry.reference_problem"
                        :size="12"
                        class="shrink-0 text-amber"
                        :aria-label="problemLabel(entry.reference_problem)"
                      />
                    </div>
                    <div v-if="entryEffectiveKey(entry) !== entry.key" class="mt-0.5 truncate font-mono text-[11px] text-subtle">
                      {{ entry.key }}
                    </div>
                  </div>
                  <span class="shrink-0 text-[11px] text-subtle" data-testid="detail-key-value-count">
                    {{ t('wildcards.details.valueCount', { count: entry.values_count || 0 }) }}
                  </span>
                </button>
                <p v-if="filteredEntries.length > KEY_RENDER_LIMIT" class="px-3 py-2 text-[11px] text-subtle">
                  {{ renderLimitText }}
                </p>
              </template>
            </div>
          </div>

          <!-- Right: values -->
          <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-ground/30">
            <div class="shrink-0 border-b border-line px-4 py-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-[11px] font-medium text-muted">{{ t('modulePages.wildcardsReferenceLabel', {}) }}</div>
                  <div class="truncate font-mono text-[13px] font-semibold text-ink" data-testid="detail-reference">
                    {{ referenceText }}
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink hover:bg-accent/90 disabled:opacity-45"
                    :disabled="!canCopy"
                    :title="copyTooltip"
                    :data-copied="copied ? 'true' : 'false'"
                    data-testid="detail-copy-ref"
                    @click="copyReference"
                  >
                    <Check v-if="copied" :size="13" aria-hidden="true" />
                    <Copy v-else :size="13" aria-hidden="true" />
                    <span data-testid="detail-copy-label">{{ copyButtonLabel }}</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-transparent px-3 text-[12px] font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-45"
                    :disabled="!values.length"
                    data-testid="detail-random-sample"
                    @click="randomSample"
                  >
                    <Dices :size="13" aria-hidden="true" />
                    {{ t('modulePages.wildcardsRandomSample', {}) }}
                  </button>
                </div>
              </div>

              <div
                v-if="randomPick !== null"
                class="mt-2.5 flex items-start justify-between gap-2 rounded-xl border border-accent-border bg-accent-soft px-3 py-2"
                data-testid="detail-random-value"
              >
                <div class="min-w-0">
                  <div class="text-[11px] font-medium text-ink-soft">{{ t('modulePages.wildcardsRandomSample', {}) }}</div>
                  <div class="mt-0.5 break-words text-[12.5px] text-ink">{{ randomPick }}</div>
                </div>
                <button
                  type="button"
                  class="grid size-5 shrink-0 place-items-center rounded text-muted hover:text-ink"
                  :aria-label="t('common.actions.close', {})"
                  @click="randomPick = null"
                >
                  <X :size="12" />
                </button>
              </div>
            </div>

            <div class="flex items-center justify-between border-b border-line px-4 py-2 text-[11.5px] text-subtle">
              <span>{{ t('wildcards.details.values', {}) }}</span>
              <span v-if="valuesTotal" data-testid="detail-offset-info">{{ offsetInfoText }}</span>
            </div>

            <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <p v-if="!selectedEntry" class="py-10 text-center text-[12.5px] text-subtle">
                {{ t('wildcards.details.selectKey', {}) }}
              </p>
              <p v-else-if="valuesLoading && !values.length" class="py-10 text-center text-[12.5px] text-muted" data-testid="detail-values-loading">
                {{ t('wildcards.details.loading', {}) }}
              </p>
              <div v-else-if="valuesError && !values.length" class="py-10 text-center">
                <p class="text-[12.5px] text-danger" data-testid="detail-values-error">{{ valuesError }}</p>
                <button
                  type="button"
                  class="mt-3 rounded-lg border border-line-strong px-3 py-1 text-[12px] text-ink-soft hover:bg-hover"
                  @click="loadValues(true)"
                >
                  {{ t('common.actions.retry', {}) }}
                </button>
              </div>
              <p v-else-if="!values.length" class="py-10 text-center text-[12.5px] text-subtle" data-testid="detail-values-empty">
                {{ t('wildcards.details.noValues', {}) }}
              </p>
              <ul v-else class="space-y-1" data-testid="detail-values-list">
                <li
                  v-for="(val, idx) in values"
                  :key="idx"
                  class="rounded-lg border border-line bg-surface px-3 py-2 text-[12.5px] leading-snug text-ink"
                  data-testid="detail-value-item"
                >
                  {{ val }}
                </li>
              </ul>

              <div class="mt-3 flex items-center justify-center gap-3 pb-2">
                <span v-if="valuesError && values.length" class="text-[11.5px] text-danger">{{ valuesError }}</span>
                <button
                  v-if="selectedEntry && values.length < valuesTotal"
                  type="button"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-[12px] font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
                  :disabled="valuesLoading"
                  data-testid="detail-load-more"
                  @click="loadValues(false)"
                >
                  <LoaderCircle v-if="valuesLoading" :size="13" class="animate-spin" aria-hidden="true" />
                  {{ t('webui.library.loadMore', {}) }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Source tab -->
        <div v-else class="flex min-h-0 flex-1 flex-col bg-ground/30">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <label class="flex items-center gap-2 text-[11.5px] font-medium text-ink-soft">
              <span class="font-mono">{{ selectedSourcePath || current.file_name }}</span>
              <select
                v-if="sourcePaths.length > 1"
                v-model="selectedSourcePath"
                class="h-8 rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-2 font-mono text-[12px] text-ink outline-none"
                data-testid="detail-source-select"
                @change="loadSource"
              >
                <option v-for="p in sourcePaths" :key="p" :value="p">{{ p }}</option>
              </select>
            </label>
            <span class="font-mono text-[11px] text-subtle">{{ current.file_path }}</span>
          </div>
          <div class="min-h-0 flex-1 overflow-auto p-4">
            <p v-if="sourceLoading" class="py-10 text-center text-[12.5px] text-muted">{{ t('wildcards.details.loading', {}) }}</p>
            <p v-else-if="sourceError" class="py-10 text-center text-[12.5px] text-danger" data-testid="detail-source-error">{{ sourceError }}</p>
            <pre
              v-else
              class="whitespace-pre-wrap break-words rounded-xl border border-line bg-surface p-3 font-mono text-[12px] leading-relaxed text-ink"
              data-testid="detail-source-content"
            >{{ sourceContent }}</pre>
          </div>
        </div>
      </div>

      <WildcardActivateDialog
        v-if="showActivateSettings"
        :resource="current"
        :initial-conflicts="activateInitialConflicts"
        :initial-error="activateInitialError"
        @close="showActivateSettings = false"
        @activated="(payload) => applyResource(payload.resource)"
      />
    </div>
  </Teleport>
</template>
