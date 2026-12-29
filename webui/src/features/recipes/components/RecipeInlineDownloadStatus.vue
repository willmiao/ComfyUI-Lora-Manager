<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink, X } from '@lucide/vue'
import { useTaskStore } from '@/stores/tasks'
import { t } from '@/i18n'
import { dismissInlineVersionDownload, type InlineVersionDownloadState } from '@/features/download/inlineVersionDownloads'

const props = defineProps<{
  downloadKey: string
  preparing: boolean
  state: InlineVersionDownloadState | null
  fallbackUrl?: string | null
}>()

const emit = defineEmits<{
  retry: []
}>()

const taskStore = useTaskStore()

const running = computed(() => props.preparing || props.state?.status === 'running')
const errorState = computed(() => (props.state?.status === 'error' ? props.state : null))
const percentLabel = computed(() => {
  if (props.state?.progress !== null && props.state?.progress !== undefined) {
    return `${Math.round(props.state.progress)}%`
  }
  return ''
})
const detailLabel = computed(() => {
  if (props.preparing && !props.state) return t('recipes.resources.preparingDownload', {})
  return props.state?.detail || t('webui.detail.versions.downloading', {})
})
const barStyle = computed(() => {
  const p = props.state?.progress
  if (running.value && p !== null && p !== undefined && !props.preparing) {
    return { width: `${Math.min(100, Math.max(0, p))}%` }
  }
  return undefined
})

function onCancel(): void {
  const id = props.state?.taskId
  if (id) void taskStore.cancelTask(id)
}

function onDismiss(): void {
  dismissInlineVersionDownload(props.downloadKey)
}
</script>

<template>
  <div
    v-if="running"
    class="border-t border-line bg-ground/40 px-3.5 py-2.5"
    data-testid="recipe-inline-download-progress"
    :data-download-key="downloadKey"
    role="status"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="lm-t-micro flex min-w-0 items-center gap-2 font-mono">
        <span v-if="percentLabel" class="font-semibold text-accent">{{ percentLabel }}</span>
        <span v-else class="text-ink-soft">{{ detailLabel }}</span>
        <span v-if="state?.bytesLabel" class="truncate text-muted">{{ state.bytesLabel }}</span>
      </div>
      <button
        v-if="state"
        type="button"
        class="lm-t-label inline-flex h-6 flex-none items-center rounded-md border border-line bg-surface px-2 font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
        data-testid="recipe-inline-download-cancel"
        :disabled="state.canCancel === false"
        @click.stop="onCancel"
      >
        {{ state.canCancel === false ? t('common.status.cancelling', {}) : t('common.actions.cancel', {}) }}
      </button>
    </div>
    <div class="mt-1.5 h-1 w-full overflow-hidden rounded bg-line">
      <div
        v-if="barStyle"
        key="inline-bar-deterministic"
        class="h-full rounded bg-accent transition-[width] duration-200"
        :style="barStyle"
      />
      <div
        v-else
        key="inline-bar-indeterminate"
        class="h-full w-full rounded bg-accent animate-pulse"
      />
    </div>
  </div>

  <div
    v-else-if="errorState"
    class="border-t border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
    data-testid="recipe-inline-download-error"
    :data-download-key="downloadKey"
    role="alert"
  >
    <p class="m-0 leading-relaxed">{{ errorState.errorText || errorState.detail }}</p>
    <div class="mt-2 flex flex-wrap items-center gap-1.5">
      <a
        v-if="errorState.earlyAccess && (errorState.earlyAccessUrl || fallbackUrl)"
        :href="errorState.earlyAccessUrl || fallbackUrl || undefined"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex h-7 items-center gap-1 rounded-md border border-amber/40 bg-amber/10 px-2.5 text-xs font-medium text-amber hover:underline"
        data-testid="recipe-inline-download-ea-link"
        @click.stop
      >{{ t('webui.download.unlockOnCivitai', {}) }}<ExternalLink :size="12" :stroke-width="2" aria-hidden="true" /></a>
      <button
        type="button"
        class="inline-flex h-7 items-center rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover"
        data-testid="recipe-inline-download-retry"
        @click.stop="emit('retry')"
      >{{ t('modals.autoOrganizePreview.retry', {}) }}</button>
      <button
        type="button"
        class="ml-auto inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
        :aria-label="t('common.actions.close', {})"
        data-testid="recipe-inline-download-dismiss"
        @click.stop="onDismiss"
      ><X :size="14" :stroke-width="1.8" aria-hidden="true" /></button>
    </div>
  </div>
</template>
