<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { t } from '@/i18n'
import {
  fetchAllCivitaiMetadata,
  fetchMetadataFetchCandidates,
  saveAppSettings,
} from '@/api/lora'
import { modelListPrefixKey } from '@/api/queryKeys'
import { normalizeFetchSummary } from '@/features/library/metadataFetchReport'
import { useFetchReportStore } from '@/stores/fetchReport'
import { bindFetchReportTaskAction } from '@/features/library/fetchReportTasks'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { useStartupGateStore } from '@/stores/startupGate'
import { formatCount } from '@/lib/format'

const ELIGIBLE_PAGE_TYPES = new Set(['loras', 'checkpoints', 'embeddings', 'other'])

const props = defineProps<{ pageType: string }>()

const gate = useStartupGateStore()
const ui = useUiStore()
const tasks = useTaskStore()
const toast = useToastStore()
const queryClient = useQueryClient()
const fetchReportStore = useFetchReportStore()

const visible = ref(false)
const candidateCount = ref(0)
const fetching = ref(false)
const startFailed = ref(false)
let evaluateToken = 0

const pendingFlag = computed(() => Boolean((ui.settings as Record<string, unknown>).bulk_fetch_prompt_pending))

async function evaluate(): Promise<void> {
  const token = ++evaluateToken
  if (
    !ELIGIBLE_PAGE_TYPES.has(props.pageType) ||
    gate.metadataPromptShown ||
    visible.value ||
    fetching.value ||
    gate.moduleGateMode(props.pageType) !== 'ready' ||
    (!gate.metadataPromptArmed && !pendingFlag.value)
  ) {
    return
  }
  try {
    const res = await fetchMetadataFetchCandidates()
    if (
      token !== evaluateToken ||
      visible.value ||
      gate.metadataPromptShown ||
      !res.success ||
      !res.counts
    ) {
      return
    }
    const count = Number(res.counts[props.pageType] || 0)
    if (count <= 0) return
    candidateCount.value = count
    visible.value = true
    // One-shot contract matching classic BannerService: mark session shown and
    // clear the backend pending flag immediately so reloads/other tabs never repeat it.
    gate.markMetadataPromptShown()
    ui.setSettings({ ...ui.settings, bulk_fetch_prompt_pending: false })
    void saveAppSettings({ bulk_fetch_prompt_pending: false }).catch(() => undefined)
  } catch {
    // Candidate lookup failed: keep quiet rather than showing an error banner.
  }
}

watch(
  [
    () => props.pageType,
    () => gate.moduleGateMode(props.pageType),
    () => gate.metadataPromptArmed,
    pendingFlag,
  ],
  () => { void evaluate() },
  { immediate: true },
)

function onLater(): void {
  visible.value = false
}

async function onFetch(): Promise<void> {
  if (fetching.value) return
  fetching.value = true
  startFailed.value = false
  toast.info(t('webui.fetchAll.started', {}))
  try {
    const res = await fetchAllCivitaiMetadata(undefined, props.pageType)
    visible.value = false
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(props.pageType) })
    const summary = normalizeFetchSummary(res as unknown as Record<string, unknown>)
    const reportKey = fetchReportStore.saveReport(summary)
    bindFetchReportTaskAction(tasks, fetchReportStore, reportKey)
    if (summary.failedCount > 0 || summary.cancelled || summary.rateLimited) {
      // Report modal + Dock action surface partial failures without a competing toast.
      fetchReportStore.openReport(reportKey)
    } else {
      toast.success(t('webui.fetchAll.allUpdatedShort', {}))
    }
  } catch (error) {
    const msg = (error as Error)?.message || ''
    if (/already running/i.test(msg)) {
      visible.value = false
      toast.info(t('webui.fetchAll.alreadyRunning', {}))
    } else if (/abort|timeout|timed out/i.test(msg)) {
      visible.value = false
      toast.info(t('webui.fetchAll.continuesInTasks', {}))
    } else {
      // Inline error on the card itself — never inline + toast on the same channel.
      startFailed.value = true
    }
  } finally {
    fetching.value = false
  }
}
</script>

<template>
  <section
    v-if="visible"
    class="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent-border bg-sheet px-4 py-3"
    aria-label="Fetch metadata"
    data-testid="startup-metadata-card"
  >
    <div class="flex min-w-0 items-center gap-3">
      <span class="grid size-9 flex-none place-items-center rounded-[10px] bg-accent-soft text-accent">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
      </span>
      <div class="min-w-0">
        <h2 class="m-0 text-[13.5px] font-semibold text-ink-strong">{{ t('banners.bulkFetchPrompt.title', {}) }}</h2>
        <p class="mt-0.5 mb-0 text-xs text-muted">{{ t('banners.bulkFetchPrompt.content', { count: formatCount(candidateCount) }) }}</p>
        <p v-if="startFailed" class="mt-1 mb-0 text-xs text-danger" role="alert" data-testid="startup-metadata-error">{{ t('webui.fetchAll.failed', {}) }}</p>
      </div>
    </div>
    <div class="flex flex-none items-center gap-2">
      <button
        type="button"
        class="h-8 rounded-lg border-0 bg-transparent px-2.5 text-xs font-medium text-muted hover:bg-hover hover:text-ink"
        data-testid="startup-metadata-later"
        @click="onLater"
      >{{ t('banners.bulkFetchPrompt.later', {}) }}</button>
      <button
        type="button"
        class="h-8 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
        :disabled="fetching"
        data-testid="startup-metadata-fetch"
        @click="onFetch"
      >{{ t('banners.bulkFetchPrompt.fetch', {}) }}</button>
    </div>
  </section>
</template>
