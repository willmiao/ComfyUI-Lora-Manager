<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, Copy, LoaderCircle, SlidersHorizontal, TriangleAlert, X, Zap } from '@lucide/vue'
import {
  activateWildcard,
  fetchWildcardEntryValues,
  type ResourcePageError,
} from '@/api/resourcePages'
import { copyText } from '@/lib/clipboard'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

interface WildcardEntry {
  key: string
  effective_key?: string
  values_count?: number
  source_path?: string
  reference_problem?: string | null
}

const MAX_RENDERED_KEYS = 300
const VALUES_PAGE = 200

const props = withDefaults(
  defineProps<{
    filePath: string
    model: Record<string, unknown>
    settingsOpen?: boolean
  }>(),
  { settingsOpen: false },
)

const emit = defineEmits<{
  'update:settingsOpen': [value: boolean]
  'resource-updated': [resource: Record<string, unknown>]
}>()

const toast = useToastStore()

const entries = computed<WildcardEntry[]>(() =>
  Array.isArray(props.model.entries) ? (props.model.entries as WildcardEntry[]) : [],
)
const active = computed(() => Boolean(props.model.active))
const namespace = computed(() => String(props.model.activation_namespace || ''))
const aliases = computed<Record<string, string>>(() => {
  const raw = props.model.activation_aliases
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {}
})
const keyCount = computed(() => Number(props.model.entry_count ?? entries.value.length) || entries.value.length)
const errorLines = computed<string[]>(() =>
  Array.isArray(props.model.errors) ? (props.model.errors as unknown[]).map(String).filter(Boolean) : [],
)
const unreferenceableCount = computed(() => entries.value.filter((e) => Boolean(e.reference_problem)).length)

const filterQuery = ref('')
const selectedKey = ref<string | null>(null)
const values = ref<string[]>([])
const valuesTotal = ref(0)
const valuesLoading = ref(false)
const valuesError = ref('')
const loadingMore = ref(false)
let valuesRequestSeq = 0

const filteredEntries = computed<WildcardEntry[]>(() => {
  const query = filterQuery.value.trim().toLowerCase()
  const list = !query
    ? entries.value
    : entries.value.filter((entry) =>
        `${displayKey(entry)} ${entry.source_path || ''}`.toLowerCase().includes(query),
      )
  return list.slice(0, MAX_RENDERED_KEYS)
})

const selectedEntry = computed<WildcardEntry | null>(
  () => entries.value.find((entry) => entry.key === selectedKey.value) || null,
)

function displayKey(entry: WildcardEntry): string {
  if (!entry) return ''
  return active.value ? entry.effective_key || entry.key || '' : entry.key || entry.effective_key || ''
}

function referenceCode(entry: WildcardEntry | null): string {
  if (!entry) return ''
  const key = displayKey(entry)
  return key ? `__${key}__` : ''
}

async function loadValues(entry: WildcardEntry | null, append = false): Promise<void> {
  const seq = ++valuesRequestSeq
  if (!entry || !props.filePath) {
    values.value = []
    valuesTotal.value = 0
    valuesError.value = ''
    return
  }
  if (append) loadingMore.value = true
  else valuesLoading.value = true
  valuesError.value = ''
  try {
    const offset = append ? values.value.length : 0
    const data = await fetchWildcardEntryValues(props.filePath, entry.key, offset, VALUES_PAGE)
    if (seq !== valuesRequestSeq) return
    values.value = append ? [...values.value, ...data.values] : [...data.values]
    valuesTotal.value = Number(data.total ?? values.value.length) || values.value.length
  } catch (error) {
    if (seq !== valuesRequestSeq) return
    if (!append) values.value = []
    valuesError.value = (error as Error)?.message || t('wildcards.details.loadFailed', {})
  } finally {
    if (seq === valuesRequestSeq) {
      valuesLoading.value = false
      loadingMore.value = false
    }
  }
}

function selectEntry(entry: WildcardEntry | null): void {
  selectedKey.value = entry ? entry.key : null
  void loadValues(entry)
}

watch(
  () => [props.filePath, entries.value.map((e) => e.key).join('\u0000')],
  () => {
    const found = filteredEntries.value.find((e) => e.key === selectedKey.value) || filteredEntries.value[0] || null
    selectedKey.value = found ? found.key : null
    void loadValues(found)
  },
  { immediate: true },
)

async function onCopyReference(): Promise<void> {
  const code = referenceCode(selectedEntry.value)
  if (!code) return
  try {
    await copyText(code)
    toast.success(t('wildcards.details.copied', {}))
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}))
  }
}

/* ----------------------- Activation settings modal ----------------------- */
const namespaceDraft = ref('')
const aliasDraft = ref('')
const savingSettings = ref(false)
const settingsError = ref('')

const singleEntry = computed(() => entries.value.length === 1)
const sourceKey = computed(() => (singleEntry.value ? entries.value[0]!.key : ''))

const referencePreview = computed(() => {
  if (!entries.value.length) return '—'
  const normalize = (v: string) => v.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase()
  const ns = normalize(namespaceDraft.value.trim())
  const original = sourceKey.value || entries.value[0]!.key
  const alias = singleEntry.value ? normalize(aliasDraft.value.trim()) : original
  const joined = singleEntry.value && !alias ? '' : [ns, alias || original].filter(Boolean).join('/')
  return joined ? `__${joined}__` : '—'
})

function syncDraftsFromModel(): void {
  namespaceDraft.value = namespace.value
  aliasDraft.value = singleEntry.value ? aliases.value[sourceKey.value] || sourceKey.value : ''
  settingsError.value = ''
}

function closeSettings(): void {
  if (savingSettings.value) return
  emit('update:settingsOpen', false)
}

watch(
  () => props.settingsOpen,
  (open) => {
    if (open) syncDraftsFromModel()
  },
)

function formatActivationError(error: unknown): string {
  const payload = (error as ResourcePageError | undefined)?.payload
  const conflicts = payload && Array.isArray(payload.conflicts) ? (payload.conflicts as Array<Record<string, unknown>>) : []
  if (conflicts.length) {
    return conflicts
      .map((item) => {
        const owners = Array.isArray(item.owners)
          ? item.owners.map((owner) => String((owner as Record<string, unknown>)?.resource_id || '')).filter(Boolean).join(', ')
          : ''
        return `${String(item.key || '')}: ${owners}`.trim()
      })
      .join('\n')
  }
  return (error as Error)?.message || t('wildcards.activation.failed', {})
}

async function onSaveSettings(): Promise<void> {
  if (savingSettings.value) return
  savingSettings.value = true
  settingsError.value = ''
  try {
    const nextAliases: Record<string, string> = singleEntry.value
      ? { [sourceKey.value]: aliasDraft.value.trim() }
      : {}
    const response = await activateWildcard(props.filePath, namespaceDraft.value.trim() || '', nextAliases)
    const resource = {
      ...props.model,
      ...(response.resource || {}),
      active: (response.resource?.active as boolean | undefined) ?? true,
    }
    emit('resource-updated', resource)
    emit('update:settingsOpen', false)
    toast.success(active.value ? t('wildcards.messages.settingsSaved', {}) : t('wildcards.messages.activated', {}))
  } catch (error) {
    settingsError.value = formatActivationError(error)
  } finally {
    savingSettings.value = false
  }
}

function onWindowKeydownCapture(event: KeyboardEvent): void {
  if (!props.settingsOpen) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    closeSettings()
  }
}

onMounted(() => window.addEventListener('keydown', onWindowKeydownCapture, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onWindowKeydownCapture, true))
</script>

<template>
  <section class="mt-3 rounded-xl border border-line bg-surface/60 px-3 py-2.5" data-testid="wildcard-detail-panel">
    <div v-if="errorLines.length" class="mb-2 rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-xs text-danger" role="alert" data-testid="wildcard-errors">
      {{ errorLines.join(' · ') }}
    </div>
    <div
      v-if="unreferenceableCount"
      class="mb-2 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-xs text-ink-soft"
      role="status"
      data-testid="wildcard-unreferenceable-warning"
    >
      {{ t('wildcards.messages.unreferenceableKeys', { count: unreferenceableCount }) }}
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <h2 class="lm-t-base font-sans font-semibold text-ink">{{ t('wildcards.details.keys', {}) }}</h2>
        <span class="lm-t-micro rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-muted tabular-nums" data-testid="wildcard-key-count">{{ keyCount }}</span>
        <span v-if="active" class="lm-t-micro rounded-md bg-accent-soft px-1.5 py-0.5 font-semibold text-accent">{{ t('update.banners.active', {}) }}</span>
      </div>
      <div class="flex items-center gap-1.5">
        <input
          v-model="filterQuery"
          type="search"
          class="h-7 w-36 rounded-md border border-line-strong bg-surface px-2 text-xs text-ink focus:border-accent focus:outline-none"
          :placeholder="t('wildcards.details.filterKeys', {})"
          :aria-label="t('wildcards.details.filterKeys', {})"
          data-testid="wildcard-key-filter"
        />
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
          :aria-label="t('wildcards.activation.settingsTitle', {})"
          :title="t('wildcards.activation.settingsTitle', {})"
          data-testid="wildcard-panel-settings"
          @click="emit('update:settingsOpen', true)"
        >
          <SlidersHorizontal :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="entries.length" class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(150px,38%)_1fr]">
      <div class="max-h-[224px] min-h-[120px] overflow-y-auto rounded-lg border border-line bg-surface" role="listbox" :aria-label="t('wildcards.details.keys', {})">
        <button
          v-for="entry in filteredEntries"
          :key="entry.key"
          type="button"
          role="option"
          :aria-selected="selectedKey === entry.key ? 'true' : 'false'"
          class="flex w-full items-center justify-between gap-2 border-b border-line/60 px-2.5 py-1.5 text-left text-xs transition-colors last:border-b-0 hover:bg-hover"
          :class="selectedKey === entry.key ? 'bg-accent-soft text-ink-strong' : 'text-ink'"
          :data-key="entry.key"
          :title="[displayKey(entry), entry.source_path, entry.reference_problem].filter(Boolean).join('\n')"
          data-testid="wildcard-key-row"
          @click="selectEntry(entry)"
        >
          <span class="lm-t-label flex min-w-0 items-center gap-1 truncate font-mono">
            <TriangleAlert v-if="entry.reference_problem" :size="12" :stroke-width="2" class="flex-none text-warning" aria-hidden="true" />
            <span class="truncate">{{ displayKey(entry) }}</span>
          </span>
          <span class="lm-t-micro flex-none font-mono text-muted tabular-nums">{{ entry.values_count ?? 0 }}</span>
        </button>
        <p v-if="!filteredEntries.length" class="px-2.5 py-3 text-center text-xs text-muted" data-testid="wildcard-no-key-matches">
          {{ filterQuery.trim() ? t('wildcards.details.noMatches', {}) : t('wildcards.details.empty', {}) }}
        </p>
      </div>

      <div class="flex min-w-0 flex-col rounded-lg border border-line bg-surface">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-2.5 py-1.5">
          <div class="min-w-0 flex-1">
            <div class="lm-t-micro font-medium text-muted">
              {{ t('wildcards.details.values', {}) }}
              <span v-if="selectedEntry" class="font-mono text-ink">· {{ selectedEntry.values_count ?? 0 }}</span>
            </div>
            <code v-if="selectedEntry" class="mt-0.5 block w-fit max-w-full overflow-x-auto whitespace-nowrap py-0.5 font-mono text-xs font-semibold leading-relaxed text-accent" data-testid="wildcard-reference-code">{{ referenceCode(selectedEntry) }}</code>
          </div>
          <button
            type="button"
            class="lm-field-edit-btn lm-edit-btn-quiet"
            :disabled="!selectedEntry || Boolean(selectedEntry.reference_problem)"
            :title="t('wildcards.details.copyKey', {})"
            :aria-label="t('wildcards.details.copyKey', {})"
            data-testid="wildcard-copy-reference"
            @click="onCopyReference"
          >
            <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>
        <div class="max-h-[176px] min-h-[84px] overflow-y-auto px-2.5 py-2" data-testid="wildcard-values-preview">
          <p v-if="!selectedEntry" class="text-xs text-subtle">{{ t('wildcards.details.selectKey', {}) }}</p>
          <p v-else-if="valuesLoading" class="flex items-center gap-1.5 text-xs text-muted">
            <LoaderCircle :size="12" :stroke-width="2" class="animate-spin" aria-hidden="true" />
            {{ t('wildcards.details.loading', {}) }}
          </p>
          <p v-else-if="valuesError" class="text-xs text-danger">{{ valuesError }}</p>
          <p v-else-if="!values.length" class="text-xs text-muted">{{ t('wildcards.details.noValues', {}) }}</p>
          <ul v-else class="lm-t-label space-y-0.5 font-mono leading-relaxed text-ink-soft">
            <li v-for="(value, idx) in values" :key="`${idx}-${value.slice(0, 12)}`" class="break-words">{{ value }}</li>
          </ul>
          <button
            v-if="selectedEntry && !valuesLoading && !valuesError && values.length < valuesTotal"
            type="button"
            class="mt-2 text-xs font-medium text-accent hover:underline"
            :disabled="loadingMore"
            data-testid="wildcard-load-more-values"
            @click="loadValues(selectedEntry, true)"
          >
            {{ values.length }} / {{ valuesTotal }}
          </button>
        </div>
      </div>
    </div>
    <p v-else class="mt-2 text-xs text-muted">{{ t('wildcards.details.empty', {}) }}</p>

    <!-- Activation settings dialog -->
    <Teleport to="body">
      <div
        v-if="settingsOpen"
        class="fixed inset-0 z-[95] flex items-center justify-center bg-black/45 p-4"
        data-testid="wildcard-settings-backdrop"
        @click.self="closeSettings"
      >
        <div
          role="dialog"
          aria-modal="true"
          :aria-label="t('wildcards.activation.settingsTitle', {})"
          class="w-full max-w-[460px] rounded-2xl border border-line bg-ground p-4 shadow-2xl"
          data-testid="wildcard-settings-dialog"
        >
          <div class="flex items-start justify-between gap-3">
            <div>
              <h3 class="lm-t-dialog font-sans font-semibold text-ink-strong">{{ t('wildcards.activation.settingsTitle', {}) }}</h3>
              <p class="mt-0.5 text-xs text-muted">{{ t('wildcards.activation.settingsDescription', {}) }}</p>
            </div>
            <button type="button" class="lm-field-edit-btn lm-edit-btn-quiet" :disabled="savingSettings" :aria-label="t('common.actions.cancel', {})" @click="closeSettings">
              <X :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>

          <div class="mt-3.5 space-y-3">
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-ink-soft">{{ t('wildcards.activation.keyPrefix', {}) }}</span>
              <input
                v-model="namespaceDraft"
                type="text"
                class="h-8 w-full rounded-lg border border-line-strong bg-surface px-2.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                :placeholder="t('wildcards.activation.namespacePlaceholder', {})"
                data-testid="wildcard-namespace-input"
              />
              <span class="lm-t-micro mt-1 block text-subtle">{{ t('wildcards.activation.keyPrefixHelp', {}) }}</span>
            </label>

            <label v-if="singleEntry" class="block">
              <span class="mb-1 block text-xs font-medium text-ink-soft">{{ t('wildcards.activation.keyLabel', {}) }}</span>
              <input
                v-model="aliasDraft"
                type="text"
                class="h-8 w-full rounded-lg border border-line-strong bg-surface px-2.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                data-testid="wildcard-alias-input"
              />
              <span class="lm-t-micro mt-1 block text-subtle">{{ t('wildcards.activation.aliasHelp', {}) }}</span>
            </label>

            <div class="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-xs">
              <span class="text-muted">{{ t('wildcards.activation.referencePreview', {}) }}</span>
              <code class="py-0.5 font-mono font-semibold leading-relaxed text-accent" data-testid="wildcard-reference-preview">{{ referencePreview }}</code>
            </div>

            <pre v-if="settingsError" role="alert" class="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 font-sans text-xs text-danger" data-testid="wildcard-settings-error">{{ settingsError }}</pre>
          </div>

          <div class="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              class="inline-flex h-8 items-center rounded-lg border border-line-strong bg-surface px-3 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
              :disabled="savingSettings"
              data-testid="wildcard-settings-cancel"
              @click="closeSettings"
            >{{ t('common.actions.cancel', {}) }}</button>
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:opacity-50"
              :disabled="savingSettings"
              data-testid="wildcard-settings-save"
              @click="onSaveSettings"
            >
              <LoaderCircle v-if="savingSettings" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
              <Zap v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
              {{ active ? t('wildcards.activation.save', {}) : t('wildcards.activation.saveActivate', {}) }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>
