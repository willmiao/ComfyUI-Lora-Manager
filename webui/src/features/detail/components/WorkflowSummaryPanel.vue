<script setup lang="ts">
import { computed, ref } from 'vue'
import { Copy, ExternalLink, LoaderCircle, Workflow as WorkflowIcon } from '@lucide/vue'
import { fetchWorkflowDocument, sendWorkflowToComfy } from '@/api/resourcePages'
import { copyText } from '@/lib/clipboard'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

const props = withDefaults(
  defineProps<{
    filePath: string
    nodeCount?: number | null
    workflowFormat?: string | null
    modelRefs?: string[] | null
    standalone?: boolean
  }>(),
  { nodeCount: null, workflowFormat: null, modelRefs: () => [], standalone: false },
)

const toast = useToastStore()
const opening = ref(false)
const copying = ref(false)

const refs = computed(() =>
  Array.isArray(props.modelRefs) ? props.modelRefs.filter((r): r is string => typeof r === 'string' && Boolean(r)).slice(0, 40) : [],
)
const formatLabel = computed(() => {
  const value = String(props.workflowFormat || '').toLowerCase()
  if (value === 'ui') return 'ComfyUI UI'
  if (value === 'api') return 'ComfyUI API'
  return props.workflowFormat || '—'
})

async function onOpenInComfy(): Promise<void> {
  if (props.standalone || opening.value) return
  opening.value = true
  try {
    await sendWorkflowToComfy(props.filePath)
    toast.success(t('workflows.sendToComfy.success', {}))
  } catch (error) {
    toast.error(t('workflows.sendToComfy.failed', { message: (error as Error)?.message || '' }))
  } finally {
    opening.value = false
  }
}

async function onCopyWorkflow(): Promise<void> {
  if (copying.value) return
  copying.value = true
  try {
    const workflow = await fetchWorkflowDocument(props.filePath)
    await copyText(JSON.stringify(workflow))
    toast.success(t('toast.api.copiedToClipboard', {}))
  } catch (error) {
    toast.error(t('workflows.copyWorkflow.failed', { message: (error as Error)?.message || '' }))
  } finally {
    copying.value = false
  }
}
</script>

<template>
  <section class="mt-3 rounded-xl border border-line bg-surface/60 px-3 py-2.5" data-testid="workflow-summary-panel">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <WorkflowIcon :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
        <h2 class="font-sans text-[13px] font-semibold text-ink">{{ t('workflows.summary.title', {}) }}</h2>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg border border-accent-border bg-accent-soft px-2.5 text-xs font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="standalone || opening"
          :title="standalone ? t('webui.workflow.unavailableStandalone', {}) : t('workflows.contextMenu.sendToComfy', {})"
          data-testid="workflow-open-in-comfy"
          @click="onOpenInComfy"
        >
          <LoaderCircle v-if="opening" :size="12" class="animate-spin" aria-hidden="true" />
          <ExternalLink v-else :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ t('workflows.contextMenu.sendToComfy', {}) }}
        </button>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
          :disabled="copying"
          data-testid="workflow-copy-json"
          @click="onCopyWorkflow"
        >
          <Copy :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ t('workflows.contextMenu.copyWorkflow', {}) }}
        </button>
      </div>
    </div>

    <div class="mt-2.5 flex flex-wrap items-center gap-4 text-xs">
      <div class="flex items-baseline gap-1.5">
        <span class="text-[11px] font-medium text-muted">{{ t('workflows.summary.nodes', {}) }}</span>
        <span class="font-mono font-semibold text-ink tabular-nums" data-testid="workflow-node-count">{{ nodeCount ?? '—' }}</span>
      </div>
      <div class="flex items-baseline gap-1.5">
        <span class="text-[11px] font-medium text-muted">{{ t('workflows.summary.format', {}) }}</span>
        <span class="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-soft" data-testid="workflow-format">{{ formatLabel }}</span>
      </div>
    </div>

    <div v-if="refs.length" class="mt-2.5 border-t border-line pt-2">
      <p class="mb-1.5 text-[11px] font-medium text-muted">{{ t('workflows.summary.modelRefs', {}) }}</p>
      <div class="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
        <span
          v-for="refItem in refs"
          :key="refItem"
          class="max-w-full truncate rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-ink-soft"
          :title="refItem"
          data-testid="workflow-model-ref"
        >{{ refItem }}</span>
      </div>
    </div>
  </section>
</template>
