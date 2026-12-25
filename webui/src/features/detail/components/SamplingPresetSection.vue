<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { LoaderCircle, RotateCcw, Save, Send } from '@lucide/vue'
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
const samplerOptions = ref<string[]>(FALLBACK_SAMPLERS)
const schedulerOptions = ref<string[]>(FALLBACK_SCHEDULERS)

function toStr(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function hasOverride(overrides: Record<string, unknown>, field: FieldKey): boolean {
  return Object.prototype.hasOwnProperty.call(overrides || {}, field)
}

function sameValue(field: FieldKey, left: unknown, right: unknown): boolean {
  if (field === 'steps' || field === 'cfg') {
    return Number(left) === Number(right) && left !== '' && right !== '' && left !== undefined && right !== undefined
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

const overrideCount = computed(() => Object.keys(recommended.overrides || {}).length)

const sourceText = computed(() => {
  if (mode.value === 'custom') {
    return custom.value
      ? t('modals.model.samplingPresets.customSaved', {})
      : t('modals.model.samplingPresets.customNew', {})
  }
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

function switchMode(next: PresetMode) {
  if (mode.value === next) return
  mode.value = next
  resetDraft()
}

function restoreField(field: FieldKey) {
  draft[field] = toStr(recommended.inferred[field])
}

async function load(): Promise<void> {
  loading.value = true
  loadFailed.value = false
  try {
    const data = await fetchSamplingPresets(props.filePath)
    applyRecommended(data)
    custom.value = data.custom || null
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

async function onRestoreAll(): Promise<void> {
  if (saving.value || loading.value || !overrideCount.value) return
  saving.value = true
  try {
    const data = await saveSamplingPresetOverrides(props.filePath, { reset: true })
    applyRecommended(data)
    resetDraft()
    toast.success(t('modals.model.samplingPresets.savedRecommended', {}))
  } catch (error) {
    toast.error((error as Error)?.message || t('modals.model.samplingPresets.saveRecommendedFailed', {}))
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
      <h2 class="font-sans text-[13px] font-semibold text-ink">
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
        <button
          v-if="mode === 'recommended' && overrideCount > 0"
          type="button"
          class="lm-field-edit-btn lm-edit-btn-quiet"
          :disabled="saving || loading"
          :title="t('modals.model.samplingPresets.restoreAll', {})"
          :aria-label="t('modals.model.samplingPresets.restoreAll', {})"
          data-testid="sampling-restore-all"
          @click="onRestoreAll"
        >
          <RotateCcw :size="12" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="loadFailed && !loading" class="mt-2 flex items-center justify-between gap-2 text-xs text-danger" role="status">
      <span>{{ t('modals.model.samplingPresets.loadFailed', {}) }}</span>
      <button type="button" class="text-accent underline" data-testid="sampling-retry" @click="load">{{ t('common.actions.retry', {}) }}</button>
    </div>

    <div v-else class="mt-2 grid grid-cols-2 gap-x-2.5 gap-y-2 @lg:grid-cols-4">
      <label class="flex min-w-0 flex-col gap-1">
        <span class="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>{{ fieldLabel('steps') }}</span>
          <button
            v-if="mode === 'recommended' && hasOverride(recommended.overrides, 'steps')"
            type="button"
            class="text-accent hover:underline"
            :title="t('modals.model.samplingPresets.restoreField', {})"
            data-testid="sampling-restore-steps"
            @click.prevent="restoreField('steps')"
          ><RotateCcw :size="10" aria-hidden="true" /></button>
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
        <span class="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>{{ fieldLabel('cfg') }}</span>
          <button
            v-if="mode === 'recommended' && hasOverride(recommended.overrides, 'cfg')"
            type="button"
            class="text-accent hover:underline"
            :title="t('modals.model.samplingPresets.restoreField', {})"
            data-testid="sampling-restore-cfg"
            @click.prevent="restoreField('cfg')"
          ><RotateCcw :size="10" aria-hidden="true" /></button>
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
        <span class="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>{{ fieldLabel('sampler') }}</span>
          <button
            v-if="mode === 'recommended' && hasOverride(recommended.overrides, 'sampler')"
            type="button"
            class="text-accent hover:underline"
            :title="t('modals.model.samplingPresets.restoreField', {})"
            data-testid="sampling-restore-sampler"
            @click.prevent="restoreField('sampler')"
          ><RotateCcw :size="10" aria-hidden="true" /></button>
        </span>
        <select
          v-model="draft.sampler"
          :disabled="loading || saving"
          :aria-label="fieldLabel('sampler')"
          class="h-7 w-full min-w-0 rounded-md border border-line-strong bg-surface px-1.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
          data-testid="sampling-field-sampler"
        >
          <option v-for="opt in optionsFor('sampler')" :key="opt" :value="opt">{{ opt }}</option>
        </select>
      </label>
      <label class="flex min-w-0 flex-col gap-1">
        <span class="flex items-center justify-between text-[11px] font-medium text-muted">
          <span>{{ fieldLabel('scheduler') }}</span>
          <button
            v-if="mode === 'recommended' && hasOverride(recommended.overrides, 'scheduler')"
            type="button"
            class="text-accent hover:underline"
            :title="t('modals.model.samplingPresets.restoreField', {})"
            data-testid="sampling-restore-scheduler"
            @click.prevent="restoreField('scheduler')"
          ><RotateCcw :size="10" aria-hidden="true" /></button>
        </span>
        <select
          v-model="draft.scheduler"
          :disabled="loading || saving"
          :aria-label="fieldLabel('scheduler')"
          class="h-7 w-full min-w-0 rounded-md border border-line-strong bg-surface px-1.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
          data-testid="sampling-field-scheduler"
        >
          <option v-for="opt in optionsFor('scheduler')" :key="opt" :value="opt">{{ opt }}</option>
        </select>
      </label>
    </div>

    <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
      <p class="min-w-0 flex-1 text-[11px] leading-snug text-subtle" data-testid="sampling-source-text" :title="sourceText">
        {{ sourceText }}
      </p>
      <div class="flex flex-none items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
          :disabled="loading || saving || !isDirty"
          data-testid="sampling-save"
          @click="onSave"
        >
          <LoaderCircle v-if="saving" :size="12" class="animate-spin" aria-hidden="true" />
          <Save v-else :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ saving ? t('modals.model.samplingPresets.saving', {}) : mode === 'recommended' ? t('modals.model.samplingPresets.saveRecommended', {}) : custom ? t('modals.model.samplingPresets.update', {}) : t('modals.model.samplingPresets.saveCustom', {}) }}
        </button>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg border border-accent-border bg-accent-soft px-2.5 text-xs font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink disabled:opacity-50"
          :disabled="loading || saving || standalone"
          :title="standalone ? t('modals.model.samplingPresets.sendStandalone', {}) : t('modals.model.samplingPresets.send', {})"
          data-testid="sampling-send"
          @click="onSend"
        >
          <Send :size="11" :stroke-width="1.8" aria-hidden="true" />
          {{ t('modals.model.samplingPresets.send', {}) }}
        </button>
      </div>
    </div>
  </section>
</template>
