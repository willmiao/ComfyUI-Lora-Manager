<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useEverTrue } from '@/lib/useEverTrue'
import { useQueryClient } from '@tanstack/vue-query'
import { t } from '@/i18n'
import AppHeader from '@/app/AppHeader.vue'
import AppBannerHost from '@/components/AppBannerHost.vue'
import FolderRail from '@/app/FolderRail.vue'
import ToastHost from '@/components/ToastHost.vue'
import TaskDock from '@/components/TaskDock.vue'
import { useFetchReportStore } from '@/stores/fetchReport'
import { bindFetchReportTaskAction } from '@/features/library/fetchReportTasks'
import { fetchKeepsReportAction, normalizeFetchSummary } from '@/features/library/metadataFetchReport'
import { useAgentEnrichStore } from '@/stores/agentEnrich'
import { useToastStore } from '@/stores/toasts'
import { useBannersStore } from '@/stores/banners'
import { useAppUpdateStore } from '@/stores/appUpdate'
import { fetchSettings } from '@/api/lora'
import { consumeUpdateRecap, type UpdateRecap } from '@/lib/updateRecap'
import {
  handleAgentProgressMessage,
  isLlmConfiguredSettings,
  registerAgentRetryFallback,
  startAgentEnrichRun,
} from '@/features/library/agentEnrichRunner'
import { downloadWizardState, batchSummaryState } from '@/features/download/downloadUiState'
import { importWizardState, importSummaryState } from '@/features/recipes/recipeImportState'

const DownloadWizard = defineAsyncComponent(
  () => import('@/features/download/components/DownloadWizard.vue'),
)
const DownloadBatchSummaryDialog = defineAsyncComponent(
  () => import('@/features/download/components/DownloadBatchSummaryDialog.vue'),
)
const RecipeImportWizard = defineAsyncComponent(
  () => import('@/features/recipes/components/RecipeImportWizard.vue'),
)
const RecipeImportSummaryDialog = defineAsyncComponent(
  () => import('@/features/recipes/components/RecipeImportSummaryDialog.vue'),
)
const FilenameTemplateDialog = defineAsyncComponent(
  () => import('@/features/library/components/FilenameTemplateDialog.vue'),
)
const AppSettingsDialog = defineAsyncComponent(() => import('@/components/AppSettingsDialog.vue'))
const HelpDialog = defineAsyncComponent(() => import('@/components/settings/HelpDialog.vue'))
const DoctorPanelDialog = defineAsyncComponent(() => import('@/components/settings/DoctorPanelDialog.vue'))
const LogsDialog = defineAsyncComponent(() => import('@/components/LogsDialog.vue'))
const AppUpdateDialog = defineAsyncComponent(() => import('@/components/settings/AppUpdateDialog.vue'))
const UpdateRecapDialog = defineAsyncComponent(() => import('@/components/settings/UpdateRecapDialog.vue'))
const SupportDialog = defineAsyncComponent(() => import('@/components/support/SupportDialog.vue'))
const ExtensionDialog = defineAsyncComponent(() => import('@/components/support/ExtensionDialog.vue'))
const AgentEnrichSetupDialog = defineAsyncComponent(() => import('@/features/library/components/AgentEnrichSetupDialog.vue'))
const MetadataFetchSummaryModal = defineAsyncComponent(() => import('@/features/library/components/MetadataFetchSummaryModal.vue'))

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
import { useStartupGateStore } from '@/stores/startupGate'
import StartupWelcome from '@/features/startup/components/StartupWelcome.vue'
import StartupScanProgress from '@/features/startup/components/StartupScanProgress.vue'
import StartupDeferredPrompt from '@/features/startup/components/StartupDeferredPrompt.vue'
import { migrateLegacySidebarPrefs, useSidebarStore } from '@/stores/sidebar'
import { useSelectionStore } from '@/stores/selection'
import { apiPrefixForModelType } from '@/features/library/modelLibraryProfile'
import { useTaskStore } from '@/stores/tasks'
import { cancelCurrentLoraTask, pauseExampleImagesSync, resumeExampleImagesSync, stopExampleImagesSync } from '@/api/lora'
import {
  FetchProgressHub,
  classifyFetchProgress,
  isModelsChangedMessage,
  shouldIgnoreReplayedProgress,
} from '@/lib/wsProgress'
import { mergeProgressTask } from '@/lib/taskProgressMerge'
import { installNativeSelectionGuard } from '@/lib/nativeSelection'
import { runtime } from '@/runtime/adapter'

const route = useRoute()
const ui = useUiStore()
const settingsDialogMounted = useEverTrue(computed(() => ui.settingsDialogOpen))
const helpDialogMounted = useEverTrue(computed(() => ui.helpDialogOpen))
const doctorDialogMounted = useEverTrue(computed(() => ui.doctorDialogOpen))
const logsDialogMounted = useEverTrue(computed(() => ui.logsDialogOpen))
const supportDialogMounted = useEverTrue(computed(() => ui.supportDialogOpen))
const extensionDialogMounted = useEverTrue(computed(() => ui.extensionDialogOpen))
const appUpdate = useAppUpdateStore()
const appUpdateDialogMounted = useEverTrue(computed(() => appUpdate.dialogOpen))
const updateRecap = ref<UpdateRecap | null>(null)

function closeUpdateRecap(): void {
  updateRecap.value = null
}
const banners = useBannersStore()
const tasks = useTaskStore()
const queryClient = useQueryClient()
const agentStore = useAgentEnrichStore()
const fetchReportStore = useFetchReportStore()
const agentSetupDialogMounted = useEverTrue(computed(() => agentStore.setupDialogOpen))
const fetchSummaryModalMounted = useEverTrue(computed(() => fetchReportStore.modalOpen))
const toast = useToastStore()
const agentTaskDeps = { tasks, toasts: toast, queryClient }
registerAgentRetryFallback(tasks, agentTaskDeps)

function onOrganizerOpenSettings(): void {
  ui.filenameOrganizerOpen = false
  ui.openSettings('organization')
}

function openAgentSettingsBridge(): void {
  agentStore.closeSetup()
  ui.openSettings('general', 'llm_provider')
}

function onDoctorOpenSettings(section: string, fieldId = ''): void {
  ui.closeDoctor()
  ui.openSettings(section, fieldId)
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
      await startAgentEnrichRun(paths, agentTaskDeps)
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
const selection = useSelectionStore()
const libraryApiPrefix = computed(() =>
  typeof route.meta?.apiPrefix === 'string' ? route.meta.apiPrefix : '',
)
const showLibraryChrome = computed(() => Boolean(libraryApiPrefix.value))

const startupGate = useStartupGateStore()
const currentPageType = computed(() =>
  typeof route.meta?.pageType === 'string' ? route.meta.pageType : '',
)
const currentGateMode = computed(() => startupGate.moduleGateMode(currentPageType.value))
const showStartupProgress = computed(
  () =>
    !startupGate.isWelcome &&
    Boolean(currentPageType.value) &&
    (currentGateMode.value === 'initializing' || currentGateMode.value === 'error'),
)
const showStartupDeferred = computed(
  () => !startupGate.isWelcome && Boolean(currentPageType.value) && currentGateMode.value === 'deferred',
)

watch(currentGateMode, (mode, prevMode) => {
  if (prevMode && prevMode !== 'ready' && mode === 'ready') {
    // Cache just populated: refetch list/folder queries so a pre-scan empty
    // response is never left behind in TanStack Query's cache.
    void queryClient.invalidateQueries()
  }
  startupGate.syncDockTask(currentPageType.value || null)
})

watch(currentPageType, () => {
  startupGate.syncDockTask(currentPageType.value || null)
})

migrateLegacySidebarPrefs(ui.settings.show_folder_sidebar as boolean | undefined)
sidebar.setPageType(libraryApiPrefix.value || 'loras')
sidebar.syncFromStorage()
sidebar.bindViewport()

watch(
  () => route.query.folder,
  () => sidebar.closeDrawer(),
)

// Switching model modules resets page-scoped selection and transient modes so
// bulk actions from another module can never act on stale file paths.
watch(
  () => route.path,
  () => {
    sidebar.setPageType(libraryApiPrefix.value || 'loras')
    selection.clear()
    ui.excludedModeActive = false
    ui.duplicatesModeActive = false
  },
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
const taskCancelPrefixes = new Map<string, string>()

onMounted(() => {
  ui.init()
  updateRecap.value = consumeUpdateRecap()
  startupGate.startLiveUpdates()
  startupGate.syncDockTask(currentPageType.value || null)
  void banners.checkVersionMismatch()
  void appUpdate.autoCheck()
  disposeSelectionGuard = installNativeSelectionGuard()
  hub = new FetchProgressHub({ url: runtime.wsUrl('/ws/fetch-progress') })
  unsubscribeHub = hub.onMessage((msg) => {
    if (banners.handleWsMessage(msg)) return
    if (msg && typeof msg === 'object' && (msg as Record<string, unknown>).type === 'agent_progress') {
      handleAgentProgressMessage(msg, agentTaskDeps)
      return
    }
    if (isModelsChangedMessage(msg)) {
      if (modelsChangedTimer) clearTimeout(modelsChangedTimer)
      modelsChangedTimer = setTimeout(() => {
        modelsChangedTimer = null
        void queryClient.invalidateQueries({ queryKey: ['loras'] })
        if (libraryApiPrefix.value && libraryApiPrefix.value !== 'loras') {
          void queryClient.invalidateQueries({ queryKey: [libraryApiPrefix.value] })
        }
      }, 1200)
      return
    }
    const classified = classifyFetchProgress(msg)
    if (classified.kind === 'ignore') return
    const existing = tasks.items.find((item) => item.id === classified.taskId)
    if (shouldIgnoreReplayedProgress(msg, classified, Boolean(existing))) return
    if (classified.kind === 'updates') {
      if (!existing || existing.kind !== 'updates') return
      if (existing.status !== 'running' && existing.status !== 'paused') return
      tasks.patch(existing.id, classified.patch)
      return
    }
    const defaultKind =
      classified.kind === 'scan'
        ? 'scan'
        : classified.kind === 'examples'
          ? 'examples'
          : 'metadata'
    const defaultTitle =
      classified.kind === 'scan'
        ? t('webui.tasks.titleLibraryScan', {})
        : classified.kind === 'examples'
          ? t('webui.tasks.titleExampleImagesSync', {})
          : t('webui.tasks.titleMetadataFetch', {})
    const msgModelType = typeof (msg as Record<string, unknown>).model_type === 'string'
      ? String((msg as Record<string, unknown>).model_type)
      : ''
    taskCancelPrefixes.set(
      classified.taskId,
      apiPrefixForModelType(msgModelType) || libraryApiPrefix.value || 'loras',
    )
    const merged = mergeProgressTask({
      existing,
      classified,
      defaultKind,
      defaultTitle,
    })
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
          // Only abnormal outcomes keep a report entry point; clean runs let the card auto-dismiss.
          if (fetchKeepsReportAction(summary) || rawStatus === 'error') {
            const reportKey = fetchReportStore.saveReport(summary)
            bindFetchReportTaskAction(tasks, fetchReportStore, reportKey)
          }
        }
      }
    }
    if (!tasks.hasCancelHandler(merged.id)) {
      tasks.registerCancelHandler(merged.id, async () => {
        try {
          if (merged.kind === 'examples') await stopExampleImagesSync()
          else await cancelCurrentLoraTask(undefined, taskCancelPrefixes.get(merged.id) || libraryApiPrefix.value || 'loras')
        } catch {
          // Ignore cancel transport errors; status frame will settle the card.
        }
        tasks.patch(merged.id, { canCancel: false })
      })
    }
    if (merged.id === 'ws-examples' && !tasks.hasPauseHandler(merged.id)) {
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
  startupGate.stopLiveUpdates()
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
    <StartupWelcome v-if="startupGate.isWelcome" />
    <template v-else>
      <a
        href="#library-main"
        class="sr-only z-[100] rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {{ t('common.skipToLibrary', {}) }}
      </a>
      <AppHeader />
      <AppBannerHost />
      <div class="flex min-h-0 flex-1">
        <FolderRail
          v-if="showLibraryChrome && !sidebar.isNarrow && !sidebar.hidden && !showStartupProgress"
          :key="route.path"
          :api-prefix="libraryApiPrefix"
          @apply-template="onRailApplyTemplate"
        />
        <aside
          v-else-if="showLibraryChrome && !sidebar.isNarrow && !sidebar.hidden && showStartupProgress"
          class="flex w-[232px] flex-none flex-col gap-4 border-r border-line bg-[var(--lm-rail)] px-4 py-5"
          aria-hidden="true"
          data-testid="startup-rail-skeleton"
        >
          <div class="h-3 w-16 rounded bg-surface-3" />
          <div class="h-3.5 w-3/4 rounded bg-surface-3" />
          <div class="ml-4 h-3 w-2/3 rounded bg-surface-3" />
          <div class="ml-4 h-3 w-1/2 rounded bg-surface-3" />
          <div class="ml-4 h-3 w-3/4 rounded bg-surface-3" />
          <div class="ml-4 h-3 w-2/5 rounded bg-surface-3" />
        </aside>
        <main id="library-main" class="library-main flex min-h-0 min-w-0 flex-1 flex-col">
          <StartupScanProgress
            v-if="showStartupProgress"
            :key="`startup-progress-${route.path}`"
            :page-type="currentPageType"
          />
          <StartupDeferredPrompt
            v-else-if="showStartupDeferred"
            :key="`startup-deferred-${route.path}`"
          />
          <RouterView v-else v-slot="{ Component }">
            <component :is="Component" :key="route.path" />
          </RouterView>
        </main>
      </div>
    </template>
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
        <FolderRail :key="route.path" :api-prefix="libraryApiPrefix" @apply-template="onRailApplyTemplate" />
      </div>
    </div>
    <ToastHost />
    <TaskDock />
    <AppSettingsDialog v-if="settingsDialogMounted" :open="ui.settingsDialogOpen" @close="ui.settingsDialogOpen = false" />
    <HelpDialog v-if="helpDialogMounted" :open="ui.helpDialogOpen" @close="ui.closeHelp()" />
    <AppUpdateDialog v-if="appUpdateDialogMounted" :open="appUpdate.dialogOpen" @close="appUpdate.closeDialog()" />
    <UpdateRecapDialog v-if="updateRecap" :recap="updateRecap" @close="closeUpdateRecap" />
    <DoctorPanelDialog
      v-if="doctorDialogMounted"
      :open="ui.doctorDialogOpen"
      @close="ui.closeDoctor()"
      @open-settings="onDoctorOpenSettings"
    />
    <LogsDialog v-if="logsDialogMounted" :open="ui.logsDialogOpen" @close="ui.closeLogs()" />
    <SupportDialog v-if="supportDialogMounted" :open="ui.supportDialogOpen" @close="ui.closeSupport()" />
    <ExtensionDialog v-if="extensionDialogMounted" :open="ui.extensionDialogOpen" @close="ui.closeExtension()" />
    <AgentEnrichSetupDialog
      v-if="agentSetupDialogMounted"
      :open="agentStore.setupDialogOpen"
      :busy="agentStore.setupBusy"
      :recheck-failed="agentStore.recheckFailed"
      @close="agentStore.closeSetup()"
      @open-settings="openAgentSettingsBridge"
      @recheck="void onAgentSetupRecheck()"
    />
    <MetadataFetchSummaryModal
      v-if="fetchSummaryModalMounted"
      :open="fetchReportStore.modalOpen"
      :summary="fetchReportStore.activeSummary"
      @close="fetchReportStore.closeModal()"
    />
    <DownloadWizard v-if="wizardModalOpen" />
    <DownloadBatchSummaryDialog v-if="summaryModalOpen" />
    <RecipeImportWizard v-if="importWizardState.open" />
    <RecipeImportSummaryDialog v-if="importSummaryState.open && importSummaryState.summary" />
    <FilenameTemplateDialog
      v-if="railTemplateOpen"
      :open="railTemplateOpen"
      :folder-paths="railTemplatePaths"
      :api-prefix="libraryApiPrefix || 'loras'"
      @close="railTemplateOpen = false"
      @open-settings="ui.openSettings('organization')"
    />
    <FilenameTemplateDialog
      v-if="ui.filenameOrganizerOpen"
      :open="ui.filenameOrganizerOpen"
      @close="ui.filenameOrganizerOpen = false"
      @open-settings="onOrganizerOpenSettings"
    />
  </div>
</template>

<style scoped>
/* One quiet fade on shell mount; never re-triggered by search or filter query updates. */
@media (prefers-reduced-motion: no-preference) {
  .library-main {
    animation: lm-main-enter 180ms ease-out;
  }
}

@keyframes lm-main-enter {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
</style>
