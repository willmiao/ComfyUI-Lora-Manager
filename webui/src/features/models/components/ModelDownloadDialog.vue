<script setup lang="ts">
import { ref, watch } from 'vue'
import { LoaderCircle, X } from '@lucide/vue'
import { t } from '@/i18n'
import type { CivitaiVersion } from '@/api/types'
import {
  downloadModelVersion,
  fetchCivitaiModelByVersionId,
  fetchCivitaiVersionsForModel,
  type ModelModulePrefix,
} from '@/api/modelModules'
import { useToastStore } from '@/stores/toasts'
import { mt } from '../i18n'
import { parseCivitaiTarget } from '../utils'

const props = withDefaults(
  defineProps<{
    open: boolean
    prefix: ModelModulePrefix
    roots?: string[]
  }>(),
  { roots: () => [] },
)

const emit = defineEmits<{
  close: []
  downloaded: []
}>()

const toasts = useToastStore()
const input = ref('')
const idKind = ref<'model' | 'version'>('model')
const versions = ref<CivitaiVersion[]>([])
const selectedVersionId = ref<string>('')
const modelId = ref<string>('')
const selectedRoot = ref('')
const loading = ref(false)
const submitting = ref(false)
const error = ref('')

watch(
  () => props.open,
  (open) => {
    if (!open) return
    input.value = ''
    idKind.value = 'model'
    versions.value = []
    selectedVersionId.value = ''
    modelId.value = ''
    selectedRoot.value = props.roots[0] || ''
    loading.value = false
    submitting.value = false
    error.value = ''
  },
)

watch(
  () => props.roots,
  (roots) => {
    if (!selectedRoot.value || !roots.includes(selectedRoot.value)) {
      selectedRoot.value = roots[0] || ''
    }
  },
)

function extractModelIdFromVersionPayload(data: Record<string, unknown>): string {
  const direct = data.modelId
  if (direct !== undefined && direct !== null && String(direct)) return String(direct)
  const nestedModel = data.model as { id?: unknown } | undefined
  if (nestedModel && nestedModel.id !== undefined && nestedModel.id !== null) return String(nestedModel.id)
  const nestedData = data.data as Record<string, unknown> | undefined
  if (nestedData) return extractModelIdFromVersionPayload(nestedData)
  return ''
}

async function lookupVersions(): Promise<void> {
  error.value = ''
  const parsed = parseCivitaiTarget(input.value)
  if (!parsed) {
    error.value = mt('mfInvalidUrl')
    return
  }
  const target: { modelId?: string; versionId?: string } = { ...parsed }
  if (!target.modelId && target.versionId) {
    // Pure numeric input is treated according to the ID-kind selector.
    if (idKind.value === 'model') target.modelId = target.versionId
  } else if (idKind.value === 'version' && target.modelId && !target.versionId) {
    target.versionId = target.modelId
    target.modelId = undefined
  }

  loading.value = true
  try {
    if (!target.modelId && target.versionId) {
      const vData = await fetchCivitaiModelByVersionId(props.prefix, target.versionId)
      target.modelId = extractModelIdFromVersionPayload(vData)
      modelId.value = target.modelId
      try {
        if (target.modelId) {
          versions.value = await fetchCivitaiVersionsForModel(props.prefix, target.modelId)
        }
      } catch {
        versions.value = []
      }
      if (!versions.value.length && vData.id) {
        versions.value = [vData as unknown as CivitaiVersion]
      }
      selectedVersionId.value = target.versionId
      return
    }

    modelId.value = target.modelId || ''
    versions.value = await fetchCivitaiVersionsForModel(props.prefix, target.modelId!)
    const preferred = target.versionId
      ? versions.value.find((v) => String(v.id) === target.versionId)
      : undefined
    selectedVersionId.value = String((preferred || versions.value[0])?.id ?? '')
    if (!selectedVersionId.value && !versions.value.length) {
      error.value = t('header.filter.noBaseModelMatches', {})
    }
  } catch (err) {
    versions.value = []
    selectedVersionId.value = ''
    error.value = (err as Error)?.message || String(err)
  } finally {
    loading.value = false
  }
}

async function confirmDownload(): Promise<void> {
  if (submitting.value || !selectedRoot.value) return
  error.value = ''
  const versionId = selectedVersionId.value
  if (!versionId) {
    error.value = mt('mfSelectVersion')
    return
  }
  submitting.value = true
  try {
    const res = await downloadModelVersion({
      model_id: modelId.value || undefined,
      model_version_id: versionId,
      model_root: selectedRoot.value,
    })
    toasts.success(
      res.download_id ? `${mt('mfDownloadQueued')} (${res.download_id})` : mt('mfDownloadQueued'),
    )
    emit('downloaded')
    emit('close')
  } catch (err) {
    error.value = (err as Error)?.message || String(err)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[96] flex items-center justify-center bg-[var(--lm-overlay)] p-4 backdrop-blur-[3px]"
      data-testid="model-download-overlay"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        class="w-[min(520px,calc(100vw-32px))] rounded-[14px] border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
        data-testid="model-download-dialog"
        @click.stop
      >
        <div class="flex items-center justify-between gap-3">
          <h3 class="text-[15px] font-semibold text-ink">{{ mt('mfDownloadTitle') }}</h3>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="model-download-close"
            @click="emit('close')"
          >
            <X :size="16" />
          </button>
        </div>

        <div class="mt-4 space-y-3">
          <label class="block text-[12px] font-medium text-ink-soft" for="mf-download-input">
            {{ mt('mfDownloadInputLabel') }}
          </label>
          <div class="flex gap-2">
            <input
              id="mf-download-input"
              v-model="input"
              type="text"
              :placeholder="mt('mfDownloadInputPlaceholder')"
              class="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-[var(--lm-input)] px-3 font-mono text-[12px] text-ink outline-none focus:border-accent-border"
              data-testid="model-download-input"
              @keyup.enter="lookupVersions"
            />
            <select
              v-model="idKind"
              class="h-9 rounded-[10px] border border-line bg-[var(--lm-input)] px-2 text-[11.5px] text-ink outline-none"
              data-testid="model-download-id-kind"
              :title="mt('mfIdKindModel')"
            >
              <option value="model">{{ mt('mfIdKindModel') }}</option>
              <option value="version">{{ mt('mfIdKindVersion') }}</option>
            </select>
            <button
              type="button"
              class="h-9 shrink-0 rounded-[10px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
              :disabled="loading || !input.trim()"
              data-testid="model-download-lookup"
              @click="lookupVersions"
            >
              <LoaderCircle v-if="loading" :size="14" class="animate-spin" />
              <span v-else>{{ mt('mfLookup') }}</span>
            </button>
          </div>

          <div v-if="versions.length" class="space-y-1.5">
            <label class="block text-[12px] font-medium text-ink-soft">{{ mt('mfSelectVersion') }}</label>
            <div class="max-h-[180px] space-y-1 overflow-y-auto rounded-[10px] border border-line bg-surface-2 p-1.5">
              <label
                v-for="v in versions"
                :key="v.id"
                class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink hover:bg-hover"
              >
                <span class="flex min-w-0 items-center gap-2">
                  <input
                    v-model="selectedVersionId"
                    type="radio"
                    :value="String(v.id)"
                    name="mf-download-version"
                    data-testid="model-download-version-radio"
                  />
                  <span class="truncate">{{ v.name || `#${v.id}` }}</span>
                </span>
                <span v-if="v.baseModel" class="shrink-0 text-[11px] text-muted">{{ v.baseModel }}</span>
              </label>
            </div>
          </div>

          <div class="space-y-1.5">
            <label class="block text-[12px] font-medium text-ink-soft">{{ mt('mfTargetRoot') }}</label>
            <select
              v-if="roots.length"
              v-model="selectedRoot"
              class="h-9 w-full rounded-[10px] border border-line bg-[var(--lm-input)] px-2.5 font-mono text-[12px] text-ink outline-none"
              data-testid="model-download-root"
            >
              <option v-for="r in roots" :key="r" :value="r">{{ r }}</option>
            </select>
            <p v-else class="rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12px] text-muted" data-testid="model-download-no-roots">
              {{ mt('mfNoRoots') }}
            </p>
          </div>

          <p v-if="error" role="alert" class="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="model-download-error">
            {{ error }}
          </p>
        </div>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="h-9 rounded-[10px] border border-line-strong bg-surface px-4 text-[12.5px] font-medium text-ink hover:bg-hover"
            data-testid="model-download-cancel"
            @click="emit('close')"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-accent px-4 text-[12.5px] font-semibold text-accent-ink disabled:opacity-50"
            :disabled="submitting || !selectedRoot || !selectedVersionId"
            data-testid="model-download-submit"
            @click="confirmDownload"
          >
            <LoaderCircle v-if="submitting" :size="14" class="animate-spin" />
            {{ mt('mfDownload') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
