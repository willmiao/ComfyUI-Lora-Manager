<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useQueryClient } from '@tanstack/vue-query'
import { ChevronRight } from '@lucide/vue'
import { t } from '@/i18n'
import AppHeader from '@/app/AppHeader.vue'
import FolderRail from '@/app/FolderRail.vue'
import ToastHost from '@/components/ToastHost.vue'
import TaskDock from '@/components/TaskDock.vue'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import AgentEnrichSetupDialog from '@/features/library/components/AgentEnrichSetupDialog.vue'
import MetadataFetchSummaryModal from '@/features/library/components/MetadataFetchSummaryModal.vue'
import { useFetchReportStore } from '@/stores/fetchReport'
import { bindFetchReportTaskAction } from '@/features/library/fetchReportTasks'
import { normalizeFetchSummary } from '@/features/library/metadataFetchReport'
import { useAgentEnrichStore } from '@/stores/agentEnrich'
import { useToastStore } from '@/stores/toasts'
import { fetchSettings } from '@/api/lora'
import {
  handleAgentProgressMessage,
  isLlmConfiguredSettings,
  startAgentEnrichRun,
} from '@/features/library/agentEnrichRunner'
import { downloadWizardState, batchSummaryState } from '@/features/download/downloadUiState'

const DownloadWizard = defineAsyncComponent(
  () => import('@/features/download/components/DownloadWizard.vue'),
)
const DownloadBatchSummaryDialog = defineAsyncComponent(
  () => import('@/features/download/components/DownloadBatchSummaryDialog.vue'),
)
const FilenameTemplateDialog = defineAsyncComponent(
  () => import('@/features/library/components/FilenameTemplateDialog.vue'),
)

const railTemplateOpen = ref(false)
const railTemplatePaths = ref<string[]>([])

function onRailApplyTemplate(folderPath: string | string[]): void {
  const paths = Array.isArray(folderPath) ? folderPath.filter(Boolean) : folderPath ? [folderPath] : []
  railTemplatePaths.value = paths
  railTemplateOpen.value = paths.length > 0
}
const wizardModalOpen = computed(() => downloadWizardState.open)
const summaryModalOpen = computed(() => batchSummaryState.open)
import { useUiStore } from '@/stores/ui'
import { migrateLegacySidebarPrefs, useSidebarStore } from '@/stores/sidebar'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { cancelCurrentLoraTask, pauseExampleImagesSync, resumeExampleImagesSync, stopExampleImagesSync } from '@/api/lora'
import { FetchProgressHub, classifyFetchProgress, isModelsChangedMessage } from '@/lib/wsProgress'
import { installNativeSelectionGuard } from '@/lib/nativeSelection'
import { runtime } from '@/runtime/adapter'

const route = useRoute()
const ui = useUiStore()
const tasks = useTaskStore()
const queryClient = useQueryClient()
const agentStore = useAgentEnrichStore()
const fetchReportStore = useFetchReportStore()
const toast = useToastStore()

function onOrganizerOpenSettings(): void {
  ui.filenameOrganizerOpen = false
  ui.openSettings('organization')
}

function openAgentSettingsBridge(): void {
  agentStore.closeSetup()
  ui.openSettings('general', 'llm_provider')
}

async function onAgentSetupRecheck(): Promise<void> {
  if (agentStore.setupBusy) return
  agentStore.setupBusy = true
  try {
    const fresh = await fetchSettings()
    ui.setSettings(fresh.settings)
    if (isLlmConfiguredSettings(fresh.settings)) {
      const paths = [...agentStore.pendingPaths]
      agentStore.setupBusy = false
      agentStore.closeSetup()
      await startAgentEnrichRun(paths, { tasks, toasts: toast, queryClient })
    } else {
      agentStore.recheckFailed = true
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.settings.loadFailed', {}))
  } finally {
    agentStore.setupBusy = false
  }
}
const sidebar = useSidebarStore()
const showLibraryChrome = computed(() => route.name === 'library')

migrateLegacySidebarPrefs(ui.settings.show_folder_sidebar as boolean | undefined)
sidebar.syncFromStorage()
sidebar.bindViewport()

watch(
  () => route.query.folder,
  () => sidebar.closeDrawer(),
)

function onDrawerKeydown(event: KeyboardEvent): void {
  if (!sidebar.mobileDrawerOpen || event.key !== 'Escape' || event.defaultPrevented) return
  event.preventDefault()
  sidebar.closeDrawer()
}
window.addEventListener('keydown', onDrawerKeydown)

let hub: FetchProgressHub | null = null
let unsubscribeHub: (() => void) | null = null
let modelsChangedTimer: ReturnType<typeof setTimeout> | null = null
let disposeSelectionGuard: (() => void) | null = null
const registeredCancelIds = new Set<string>()
const registeredPauseIds = new Set<string>()

onMounted(() => {
  ui.init()
  disposeSelectionGuard = installNativeSelectionGuard()
  hub = new FetchProgressHub({ url: runtime.wsUrl('/ws/fetch-progress') })
  unsubscribeHub = hub.onMessage((msg) => {
    if (msg && typeof msg === 'object' && (msg as Record<string, unknown>).type === 'agent_progress') {
      handleAgentProgressMessage(msg, { tasks, toasts: toast, queryClient })
      return
    }
    if (isModelsChangedMessage(msg)) {
      if (modelsChangedTimer) clearTimeout(modelsChangedTimer)
      modelsChangedTimer = setTimeout(() => {
        modelsChangedTimer = null
        void queryClient.invalidateQueries({ queryKey: ['loras'] })
      }, 1200)
      return
    }
    const classified = classifyFetchProgress(msg)
    if (classified.kind === 'ignore') return
    const existing = tasks.items.find((item) => item.id === classified.taskId)
    const defaultKind = classified.kind === 'scan' ? 'scan' : classified.kind === 'examples' ? 'examples' : 'metadata'
    const defaultTitle =
      classified.kind === 'scan'
        ? t('webui.tasks.titleLibraryScan', {})
        : classified.kind === 'examples'
          ? t('webui.tasks.titleExampleImagesSync', {})
          : t('webui.tasks.titleMetadataFetch', {})
    const merged: TaskEntry = {
      id: classified.taskId,
      kind: defaultKind,
      title: defaultTitle,
      status: 'running',
      createdAt: existing?.createdAt ?? Date.now(),
      ...existing,
      ...classified.patch,
      ...(classified.taskId === 'ws-examples'
        ? { canPause: (classified.patch.status ?? existing?.status) === 'running' || (classified.patch.status ?? existing?.status) === 'paused' }
        : {}),
    }
    tasks.upsert(merged)
    if (classified.kind === 'metadata') {
      if (merged.status === 'running') {
        tasks.unregisterActionHandler('ws-metadata')
        if (merged.actionLabel || merged.actionHistoryKey) {
          tasks.patch(merged.id, { actionLabel: undefined, actionHistoryKey: undefined })
        }
      } else {
        const rawStatus = typeof msg.status === 'string' ? msg.status : ''
        const hasSummaryFields =
          typeof msg.failure_count === 'number' ||
          typeof msg.skipped_count === 'number' ||
          Array.isArray(msg.failures)
        if (['completed', 'cancelled', 'rate_limited', 'error'].includes(rawStatus) && hasSummaryFields) {
          const summary = normalizeFetchSummary(msg as Record<string, unknown>)
          const reportKey = fetchReportStore.saveReport(summary)
          bindFetchReportTaskAction(tasks, fetchReportStore, reportKey)
        }
      }
    }
    if (!registeredCancelIds.has(merged.id)) {
      registeredCancelIds.add(merged.id)
      tasks.registerCancelHandler(merged.id, async () => {
        try {
          if (merged.kind === 'examples') await stopExampleImagesSync()
          else await cancelCurrentLoraTask()
        } catch {
          // Ignore cancel transport errors; status frame will settle the card.
        }
        tasks.patch(merged.id, { canCancel: false })
      })
    }
    if (merged.id === 'ws-examples' && !registeredPauseIds.has(merged.id)) {
      registeredPauseIds.add(merged.id)
      tasks.registerPauseHandler(merged.id, async () => {
        const current = tasks.items.find((item) => item.id === merged.id)
        try {
          if (current?.status === 'paused') {
            await resumeExampleImagesSync()
            tasks.patch(merged.id, { status: 'running', detail: t('webui.tasks.resumingExamples', {}) })
          } else {
            await pauseExampleImagesSync()
            tasks.patch(merged.id, { status: 'paused', detail: t('webui.tasks.pausedExamples', {}) })
          }
        } catch {
          // Keep current status when pause/resume transport fails.
        }
      })
    }
  })
  hub.start()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onDrawerKeydown)
  sidebar.unbindViewport()
  disposeSelectionGuard?.()
  disposeSelectionGuard = null
  if (modelsChangedTimer) clearTimeout(modelsChangedTimer)
  unsubscribeHub?.()
  unsubscribeHub = null
  hub?.stop()
  hub = null
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col select-none bg-ground font-sans text-ink">
    <a
      href="#library-main"
      class="sr-only z-[100] rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
    >
      {{ t('common.skipToLibrary', {}, 'Skip to library') }}
    </a>
    <AppHeader />
    <div class="flex min-h-0 flex-1">
      <FolderRail v-if="showLibraryChrome && !sidebar.isNarrow && !sidebar.hidden" @apply-template="onRailApplyTemplate" />
      <main id="library-main" class="flex min-h-0 min-w-0 flex-1 flex-col">
        <RouterView />
      </main>
    </div>
    <button
      v-if="showLibraryChrome && sidebar.hidden && !sidebar.isNarrow"
      type="button"
      class="fixed left-0 top-[104px] z-40 flex h-12 w-5 items-center justify-center rounded-r-md border border-l-0 border-line-strong bg-surface text-muted shadow-md transition-colors hover:bg-hover hover:text-ink"
      :title="t('sidebar.showSidebar', {}, 'Show sidebar')"
      :aria-label="t('sidebar.showSidebar', {}, 'Show sidebar')"
      data-testid="sidebar-edge-restore"
      @click="sidebar.setHidden(false)"
    >
      <ChevronRight :size="12" aria-hidden="true" />
    </button>
    <div
      v-if="showLibraryChrome && sidebar.isNarrow && sidebar.mobileDrawerOpen"
      class="fixed inset-0 z-[120]"
      data-testid="sidebar-drawer-overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="t('sidebar.foldersTitle', {})"
    >
      <div class="fixed inset-0 bg-[var(--lm-overlay)]" data-testid="sidebar-drawer-backdrop" @click="sidebar.closeDrawer()" />
      <div
        class="relative flex h-full w-[min(320px,calc(100vw-32px))] flex-col shadow-2xl"
        style="--folder-rail-w: 100%"
      >
        <FolderRail @apply-template="onRailApplyTemplate" />
      </div>
    </div>
    <ToastHost />
    <TaskDock />
    <AppSettingsDialog :open="ui.settingsDialogOpen" @close="ui.settingsDialogOpen = false" />
    <AgentEnrichSetupDialog
      :open="agentStore.setupDialogOpen"
      :busy="agentStore.setupBusy"
      :recheck-failed="agentStore.recheckFailed"
      @close="agentStore.closeSetup()"
      @open-settings="openAgentSettingsBridge"
      @recheck="void onAgentSetupRecheck()"
    />
    <MetadataFetchSummaryModal
      :open="fetchReportStore.modalOpen"
      :summary="fetchReportStore.activeSummary"
      @close="fetchReportStore.closeModal()"
    />
    <DownloadWizard v-if="wizardModalOpen" />
    <DownloadBatchSummaryDialog v-if="summaryModalOpen" />
    <FilenameTemplateDialog
      v-if="railTemplateOpen"
      :open="railTemplateOpen"
      :folder-paths="railTemplatePaths"
      @close="railTemplateOpen = false"
      @open-settings="ui.openSettings('general')"
    />
    <FilenameTemplateDialog
      v-if="ui.filenameOrganizerOpen"
      :open="ui.filenameOrganizerOpen"
      @close="ui.filenameOrganizerOpen = false"
      @open-settings="onOrganizerOpenSettings"
    />
  </div>
</template>
