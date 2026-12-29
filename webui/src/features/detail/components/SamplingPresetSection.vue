<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RotateCcw } from '@lucide/vue'
import {
  FALLBACK_SAMPLERS,
  FALLBACK_SCHEDULERS,
  fetchSamplingPresets,
  loadSamplingPresetOptions,
  saveCustomSamplingPreset,
  saveSamplingPresetOverrides,
  type SamplingPresetValues,
} from '@/api/samplingPresets'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

type FieldKey = 'steps' | 'cfg' | 'sampler' | 'scheduler'
type PresetMode = 'recommended' | 'custom'

const FIELDS: readonly FieldKey[] = ['steps', 'cfg', 'sampler', 'scheduler']
const DEFAULT_CUSTOM: Required<SamplingPresetValues> = { steps: 20, cfg: 7, sampler: 'euler', scheduler: 'normal' }

const props = withDefaults(
  defineProps<{
    filePath: string
    subType?: string
    standalone?: boolean
  }>(),
  { subType: 'checkpoint', standalone: false },
)

const emit = defineEmits<{
  send: [values: Record<string, unknown>]
}>()

const toast = useToastStore()
const mode = ref<PresetMode>('recommended')
const loading = ref(false)
const saving = ref(false)
const loadFailed = ref(false)
const custom = ref<SamplingPresetValues | null>(null)
const recommended = reactive<{
  values: SamplingPresetValues
  inferred: SamplingPresetValues
  overrides: Record<string, unknown>
  status: string
  example_count: number
}>({ values: {}, inferred: {}, overrides: {}, status: '', example_count: 0 })

const draft = reactive<Record<FieldKey, string>>({ steps: '', cfg: '', sampler: '', scheduler: '' })
const draftCache: Partial<Record<PresetMode, Record<FieldKey, string>>> = {}
const samplerOptions = ref<string[]>(FALLBACK_SAMPLERS)
const schedulerOptions = ref<string[]>(FALLBACK_SCHEDULERS)

function toStr(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function hasOverride(overrides: Record<string, unknown>, field: FieldKey): boolean {
  return Object.prototype.hasOwnProperty.call(overrides || {}, field)
}

function sameValue(field: FieldKey, left: unknown, right: unknown): boolean {
  const leftEmpty = left === undefined || left === null || String(left).trim() === ''
  const rightEmpty = right === undefined || right === null || String(right).trim() === ''
  if (leftEmpty || rightEmpty) return leftEmpty && rightEmpty
  if (field === 'steps' || field === 'cfg') {
    return Number(left) === Number(right)
  }
  return String(left ?? '') === String(right ?? '')
}

function coerceValue(field: FieldKey, raw: string): unknown {
  const trimmed = String(raw ?? '').trim()
  if (field === 'steps') {
    const n = Number(trimmed)
    return Number.isFinite(n) ? Math.trunc(n) : trimmed
  }
  if (field === 'cfg') {
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : trimmed
  }
  return trimmed
}

function applyRecommended(data: { recommended?: Partial<typeof recommended> }) {
  const r = data.recommended || {}
  recommended.values = { ...(r.values || {}) }
  recommended.inferred = { ...(r.inferred || r.values || {}) }
  recommended.overrides = { ...(r.overrides || {}) }
  recommended.status = String(r.status || '')
  recommended.example_count = Number(r.example_count ?? 0) || 0
}

function customBaseValues(): SamplingPresetValues {
  return { ...DEFAULT_CUSTOM, ...recommended.values, ...(custom.value || {}) }
}

function resetDraft() {
  const source = mode.value === 'recommended' ? recommended.values : customBaseValues()
  for (const field of FIELDS) draft[field] = toStr(source[field])
}

const displayedValues = computed(() => {
  const out: SamplingPresetValues = {}
  for (const field of FIELDS) out[field] = coerceValue(field, draft[field]) as never
  return out
})

function pendingOverrideChanges(): Record<string, unknown> {
  const changes: Record<string, unknown> = {}
  for (const field of FIELDS) {
    const overridden = hasOverride(recommended.overrides, field)
    const val = draft[field]
    if (overridden && sameValue(field, val, recommended.inferred[field])) {
      changes[field] = null
    } else if (overridden && sameValue(field, val, recommended.overrides[field])) {
      continue
    } else if (!overridden && sameValue(field, val, recommended.inferred[field])) {
      continue
    } else {
      changes[field] = coerceValue(field, val)
    }
  }
  return changes
}

const isDirty = computed(() => {
  if (mode.value === 'recommended') return Object.keys(pendingOverrideChanges()).length > 0
  if (!custom.value) return true
  const base = customBaseValues()
  return FIELDS.some((field) => !sameValue(field, draft[field], toStr(base[field])))
})

const hasValues = computed(() => FIELDS.some((field) => String(draft[field] ?? '').trim() !== ''))

const sourceText = computed(() => {
  const count = recommended.example_count
  if (recommended.status === 'available') {
    return t('modals.model.samplingPresets.inferred', { count })
  }
  if (recommended.status === 'partial') {
    return t('modals.model.samplingPresets.inferredPartial', { count })
  }
  if (recommended.status === 'no_examples') {
    return t('modals.model.samplingPresets.noExamples', {})
  }
  if (recommended.status === 'no_sampling_metadata') {
    return t('modals.model.samplingPresets.noSamplingMetadata', {})
  }
  return t('modals.model.samplingPresets.noMetadata', {})
})

function optionsFor(field: FieldKey): string[] {
  const base = field === 'sampler' ? samplerOptions.value : schedulerOptions.value
  const current = draft[field].trim()
  return current && !base.includes(current) ? [current, ...base] : base
}

function fieldLabel(field: FieldKey): string {
  const key = field
  if (key === 'steps') return t('modals.model.samplingPresets.steps', {})
  if (key === 'cfg') return t('modals.model.samplingPresets.cfg', {})
  if (key === 'sampler') return t('modals.model.samplingPresets.sampler', {})
  return t('modals.model.samplingPresets.scheduler', {})
}

const sendTitle = computed(() => {
  if (props.standalone) return t('modals.model.samplingPresets.sendStandalone', {})
  if (!hasValues.value) return t('modals.model.samplingPresets.sendEmpty', {})
  return t('loras.bulkOperations.sendToWorkflow', {})
})

function switchMode(next: PresetMode) {
  if (mode.value === next) return
  draftCache[mode.value] = { ...draft }
  mode.value = next
  const cached = draftCache[next]
  if (cached) {
    for (const field of FIELDS) draft[field] = cached[field]
  } else {
    resetDraft()
  }
}

function isDraftFieldDirty(field: FieldKey): boolean {
  return !sameValue(field, draft[field], recommended.values[field])
}

function canRestoreField(field: FieldKey): boolean {
  return mode.value === 'recommended' && (isDraftFieldDirty(field) || hasOverride(recommended.overrides, field))
}

function fieldRestoreTitle(field: FieldKey): string {
  return isDraftFieldDirty(field)
    ? t('common.actions.reset', {})
    : t('modals.model.samplingPresets.restoreField', {})
}

function restoreField(field: FieldKey) {
  // Unsaved edits revert to the saved value; an unchanged saved override reverts
  // to the inferred value so Save removes that override.
  const base = isDraftFieldDirty(field) ? recommended.values[field] : recommended.inferred[field]
  draft[field] = toStr(base)
}

async function load(): Promise<void> {
  loading.value = true
  loadFailed.value = false
  try {
    const data = await fetchSamplingPresets(props.filePath)
    applyRecommended(data)
    custom.value = data.custom || null
    delete draftCache.recommended
    delete draftCache.custom
    resetDraft()
  } catch (error) {
    loadFailed.value = true
    toast.error((error as Error)?.message || t('modals.model.samplingPresets.loadFailed', {}))
  } finally {
    loading.value = false
  }
}

async function onSave(): Promise<void> {
  if (saving.value || loading.value) return
  saving.value = true
  try {
    if (mode.value === 'recommended') {
      const changes = pendingOverrideChanges()
      if (!Object.keys(changes).length) return
      const data = await saveSamplingPresetOverrides(props.filePath, { overrides: changes })
      applyRecommended(data)
      delete draftCache.recommended
      resetDraft()
      toast.success(t('modals.model.samplingPresets.savedRecommended', {}))
    } else {
      const preset: SamplingPresetValues = {
        steps: Number(draft.steps),
        cfg: Number(draft.cfg),
        sampler: draft.sampler.trim(),
        scheduler: draft.scheduler.trim(),
      }
      const data = await saveCustomSamplingPreset(props.filePath, preset)
      applyRecommended(data)
      custom.value = data.custom || preset
      delete draftCache.custom
      resetDraft()
      toast.success(t('modals.model.samplingPresets.saved', {}))
    }
  } catch (error) {
    toast.error(
      (error as Error)?.message ||
        (mode.value === 'recommended'
          ? t('modals.model.samplingPresets.saveRecommendedFailed', {})
          : t('modals.model.samplingPresets.saveFailed', {})),
    )
  } finally {
    saving.value = false
  }
}

function onSend(): void {
  emit('send', { ...displayedValues.value })
}

watch(
  () => props.filePath,
  () => {
    if (props.filePath) void load()
  },
)

onMounted(() => {
  void load()
  void loadSamplingPresetOptions().then((opts) => {
    samplerOptions.value = opts.samplers.length ? opts.samplers : FALLBACK_SAMPLERS
    schedulerOptions.value = opts.schedulers.length ? opts.schedulers : FALLBACK_SCHEDULERS
  })
})

onBeforeUnmount(() => {
  // Options promise is cached module-wide; nothing local to abort.
})
</script>

<template>
  <section class="mt-3 rounded-xl border border-line bg-surface/60 px-3 py-2.5" data-testid="sampling-preset-section">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="lm-t-base font-sans font-semibold text-ink">
        {{ t('modals.model.samplingPresets.title', {}) }}
      </h2>
      <div class="flex items-center gap-1.5">
        <div class="flex items-center rounded-lg border border-line bg-surface-2 p-0.5" role="group" :aria-label="t('modals.model.samplingPresets.title', {})">
          <button
            type="button"
            class="h-6 rounded-md px-2 text-xs font-medium transition-colors"
            :class="mode === 'recommended' ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'"
            :aria-pressed="mode === 'recommended'"
            data-testid="sampling-mode-recommended"
            @click="switchMode('recommended')"
          >{{ t('modals.model.samplingPresets.recommended', {}) }}</button>
          <button
            type="button"
            class="h-6 rounded-md px-2 text-xs font-medium transition-colors"
            :class="mode === 'custom' ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'"
            :aria-pressed="mode === 'custom'"
            data-testid="sampling-mode-custom"
            @click="switchMode('custom')"
          >{{ t('modals.model.samplingPresets.custom', {}) }}</button>
        </div>
      </div>
    </div>

    <div v-if="loadFailed && !loading" class="mt-2 flex items-center justify-between gap-2 text-xs text-danger" role="status">
      <span>{{ t('modals.model.samplingPresets.loadFailed', {}) }}</span>
      <button type="button" class="text-accent underline" data-testid="sampling-retry" @click="load">{{ t('common.actions.retry', {}) }}</button>
    </div>

    <template v-else>
      <p
        v-if="mode === 'recommended'"
        class="lm-t-label mt-1 leading-snug text-subtle"
        role="status"
        data-testid="sampling-source-text"
      >{{ sourceText }}</p>

      <div class="mt-2 grid grid-cols-2 gap-x-2.5 gap-y-2 @lg:grid-cols-4">
        <label class="flex min-w-0 flex-col gap-1">
          <span class="lm-t-label flex items-center gap-1 font-medium text-muted">
            <span>{{ fieldLabel('steps') }}</span>
            <button
              v-if="canRestoreField('steps')"
              type="button"
              class="text-accent hover:underline"
              :aria-label="fieldRestoreTitle('steps')"
              :title="fieldRestoreTitle('steps')"
              data-testid="sampling-restore-steps"
              @click.prevent="restoreField('steps')"
            ><RotateCcw :size="12" :stroke-width="2" aria-hidden="true" /></button>
          </span>
          <input
            v-model="draft.steps"
            type="number"
            min="1"
            step="1"
            :disabled="loading || saving"
            class="h-7 w-full rounded-md border border-line-strong bg-surface px-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            data-testid="sampling-field-steps"
          />
        </label>
        <label class="flex min-w-0 flex-col gap-1">
          <span class="lm-t-label flex items-center gap-1 font-medium text-muted">
            <span>{{ fieldLabel('cfg') }}</span>
            <button
              v-if="canRestoreField('cfg')"
              type="button"
              class="text-accent hover:underline"
              :aria-label="fieldRestoreTitle('cfg')"
              :title="fieldRestoreTitle('cfg')"
              data-testid="sampling-restore-cfg"
              @click.prevent="restoreField('cfg')"
            ><RotateCcw :size="12" :stroke-width="2" aria-hidden="true" /></button>
          </span>
          <input
            v-model="draft.cfg"
            type="number"
            min="0"
            step="0.1"
            :disabled="loading || saving"
            class="h-7 w-full rounded-md border border-line-strong bg-surface px-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            data-testid="sampling-field-cfg"
          />
        </label>
        <label class="flex min-w-0 flex-col gap-1">
          <span class="lm-t-label flex items-center gap-1 font-medium text-muted">
            <span>{{ fieldLabel('sampler') }}</span>
            <button
              v-if="canRestoreField('sampler')"
              type="button"
              class="text-accent hover:underline"
              :aria-label="fieldRestoreTitle('sampler')"
              :title="fieldRestoreTitle('sampler')"
              data-testid="sampling-restore-sampler"
              @click.prevent="restoreField('sampler')"
            ><RotateCcw :size="12" :stroke-width="2" aria-hidden="true" /></button>
          </span>
          <select
            v-model="draft.sampler"
            :disabled="loading || saving"
            :aria-label="fieldLabel('sampler')"
            class="lm-t-label h-7 w-full min-w-0 rounded-md border border-line-strong bg-surface px-1.5 font-mono text-ink focus:border-accent focus:outline-none"
            data-testid="sampling-field-sampler"
          >
            <option v-for="opt in optionsFor('sampler')" :key="opt" :value="opt">{{ opt }}</option>
          </select>
        </label>
        <label class="flex min-w-0 flex-col gap-1">
          <span class="lm-t-label flex items-center gap-1 font-medium text-muted">
            <span>{{ fieldLabel('scheduler') }}</span>
            <button
              v-if="canRestoreField('scheduler')"
              type="button"
              class="text-accent hover:underline"
              :aria-label="fieldRestoreTitle('scheduler')"
              :title="fieldRestoreTitle('scheduler')"
              data-testid="sampling-restore-scheduler"
              @click.prevent="restoreField('scheduler')"
            ><RotateCcw :size="12" :stroke-width="2" aria-hidden="true" /></button>
          </span>
          <select
            v-model="draft.scheduler"
            :disabled="loading || saving"
            :aria-label="fieldLabel('scheduler')"
            class="lm-t-label h-7 w-full min-w-0 rounded-md border border-line-strong bg-surface px-1.5 font-mono text-ink focus:border-accent focus:outline-none"
            data-testid="sampling-field-scheduler"
          >
            <option v-for="opt in optionsFor('scheduler')" :key="opt" :value="opt">{{ opt }}</option>
          </select>
        </label>
      </div>

      <div class="mt-2.5 flex items-center justify-end gap-1.5">
        <button
          type="button"
          class="inline-flex h-7 items-center rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-default disabled:opacity-50 disabled:hover:bg-surface disabled:hover:text-ink-soft"
          :disabled="loading || saving || !isDirty"
          data-testid="sampling-save"
          @click="onSave"
        >{{ saving ? t('modals.model.samplingPresets.saving', {}) : t('common.actions.save', {}) }}</button>
        <button
          type="button"
          class="inline-flex h-7 items-center rounded-md border border-accent-border bg-accent-soft px-2.5 text-xs font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-accent-border disabled:hover:bg-accent-soft disabled:hover:text-accent"
          :disabled="loading || saving || standalone || !hasValues"
          :title="sendTitle"
          data-testid="sampling-send"
          @click="onSend"
        >{{ t('loras.bulkOperations.sendToWorkflow', {}) }}</button>
      </div>
    </template>
  </section>
</template>
