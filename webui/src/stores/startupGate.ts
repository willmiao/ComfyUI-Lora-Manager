import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import type {
  FirstRunInfoResponse,
  FirstRunLibraryInfo,
  InitScannerState,
  InitStatusResponse,
} from '@/api/types'
import {
  fetchFirstRunInfo,
  fetchInitStatus,
  fetchSettings,
  resumeInitialScan as apiResumeInitialScan,
  saveAppSettings,
  startFirstScan as apiStartFirstScan,
} from '@/api/lora'
import { validateDirectoryPath } from '@/api/settingsExtras'
import { useUiStore } from '@/stores/ui'
import { useTaskStore } from '@/stores/tasks'
import { FetchProgressHub } from '@/lib/wsProgress'
import { runtime } from '@/runtime/adapter'
import { writeStorage } from '@/runtime/theme'
import { loadI18n, t } from '@/i18n'
import {
  WELCOME_LIBRARY_KEYS,
  pageTypeForScanner,
} from '@/lib/startupStage'

export interface GateModuleState {
  pageType: string
  ready: boolean
  state: 'ready' | 'initializing' | 'error' | 'pending' | string
  initializing: boolean
  error?: string
  stage?: string
  progress?: number
  processed?: number
  total?: number
  bytesDone?: number
  bytesTotal?: number
  etaSeconds?: number
  updatedAt: number
}

export type ModuleGateMode = 'ready' | 'initializing' | 'error' | 'deferred'

const OPTIMISTIC_GRACE_MS = 4_000
const DEFAULT_POLL_MS = 1_500

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)))
}

export function welcomeLibrariesFromInfo(
  info: FirstRunInfoResponse | null,
): Array<{ key: string; data: FirstRunLibraryInfo }> {
  if (!info) return []
  const out: Array<{ key: string; data: FirstRunLibraryInfo }> = []
  for (const key of WELCOME_LIBRARY_KEYS) {
    const data = (info as unknown as Record<string, unknown>)[key] as FirstRunLibraryInfo | undefined
    if (data && Array.isArray(data.roots)) out.push({ key, data })
  }
  return out
}

export const useStartupGateStore = defineStore('startupGate', () => {
  const ui = useUiStore()

  const bootstrapped = ref(false)
  const awaitingFirstScan = ref(false)
  const initialScanCompleted = ref(true)
  const byPageType = reactive<Record<string, GateModuleState>>({})
  /** Bumped when a module transitions from not-ready to ready so shell can invalidate queries. */
  const readyEpoch = reactive<Record<string, number>>({})

  const info = ref<FirstRunInfoResponse | null>(null)
  let infoLoadedOnce = false
  const infoLoading = ref(false)
  const infoError = ref(false)
  const infoErrorDetail = ref('')

  const sidecarMode = ref<'alongside' | 'centralized'>('alongside')
  const sidecarPath = ref('')

  const starting = ref(false)
  const startError = ref('')
  const startErrorDetail = ref('')

  const deferredPages = ref<string[]>([])
  /** Session flag: a fresh scan or resumed scan ran, so the S3 metadata card may be offered. */
  const metadataPromptArmed = ref(false)
  const metadataPromptShown = ref(false)
  const freshScanArmed = ref(false)

  const wsConnected = ref(false)
  const hasUnreadyModules = computed(() =>
    Object.values(byPageType).some((entry) => entry && !entry.ready && entry.state !== 'pending'),
  )

  let optimisticSince: Record<string, number> = {}
  let byteSamples: Record<string, { bytes: number; time: number }> = {}
  let byteRates: Record<string, number> = {}
  let hub: FetchProgressHub | null = null
  let unsubscribeHub: (() => void) | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let refreshStatusInFlight: Promise<void> | null = null
  let settingsRefreshTimer: ReturnType<typeof setTimeout> | null = null

  function markOptimisticInitializing(pageType: string, nowMs: number, stage?: string): void {
    const prev = byPageType[pageType]
    optimisticSince[pageType] = nowMs
    byPageType[pageType] = {
      pageType,
      ready: false,
      state: 'initializing',
      initializing: true,
      stage: stage ?? prev?.stage ?? 'scan_folders',
      progress: prev?.progress ?? 0,
      processed: prev?.processed,
      total: prev?.total,
      bytesDone: prev?.bytesDone,
      bytesTotal: prev?.bytesTotal,
      etaSeconds: undefined,
      updatedAt: nowMs,
    }
  }

  function removeDeferred(pageType: string): void {
    if (deferredPages.value.includes(pageType)) {
      deferredPages.value = deferredPages.value.filter((p) => p !== pageType)
    }
  }

  function applyScannerEntry(pageType: string, server: InitScannerState, nowMs: number): void {
    const prev = byPageType[pageType]
    const serverState = String(server.state || (server.ready ? 'ready' : 'pending'))
    if (serverState === 'pending' && optimisticSince[pageType] !== undefined) {
      if (nowMs - optimisticSince[pageType] < OPTIMISTIC_GRACE_MS) {
        // Keep the optimistic progress screen until the scanner coroutine has
        // flipped `_is_initializing` True on the backend.
        return
      }
      delete optimisticSince[pageType]
    } else if (serverState !== 'pending') {
      delete optimisticSince[pageType]
    }

    const stateChangedToReady = Boolean(server.ready && (!prev || !prev.ready))
    const prevReady = prev?.ready ?? false
    byPageType[pageType] = {
      pageType,
      ready: Boolean(server.ready),
      state: serverState,
      initializing: Boolean(server.initializing || serverState === 'initializing'),
      error: server.error ?? (prevReady && server.ready ? undefined : prev?.error),
      stage: server.stage ?? prev?.stage,
      progress: typeof server.progress === 'number' ? server.progress : prev?.progress,
      processed: typeof server.processed === 'number' ? server.processed : prev?.processed,
      total: typeof server.total === 'number' ? server.total : prev?.total,
      bytesDone: typeof server.bytes_done === 'number' ? server.bytes_done : prev?.bytesDone,
      bytesTotal: typeof server.bytes_total === 'number' ? server.bytes_total : prev?.bytesTotal,
      etaSeconds: prev?.etaSeconds,
      updatedAt: nowMs,
    }
    // Note: do NOT clear deferredPages on server.ready — Defer presets an empty
    // cache which the backend reports as ready. Deferred entries only clear
    // when scanning actually starts on them.
    if (stateChangedToReady && prev) {
      readyEpoch[pageType] = (readyEpoch[pageType] || 0) + 1
    }
  }

  function applyStatusResponse(res: InitStatusResponse, nowMs = Date.now()): void {
    const isAwaiting = res.status === 'awaiting_first_scan' || res.awaiting_first_scan === true
    awaitingFirstScan.value = isAwaiting
    if (typeof res.initial_scan_completed === 'boolean') {
      initialScanCompleted.value = res.initial_scan_completed
    } else if (!isAwaiting) {
      initialScanCompleted.value = true
    }
    const scanners = res.scanners || {}
    for (const item of Object.values(scanners)) {
      if (item && typeof item.pageType === 'string' && item.pageType) {
        applyScannerEntry(item.pageType, item, nowMs)
      }
    }
    syncDockTask(null)
  }

  async function refreshStatus(): Promise<void> {
    if (refreshStatusInFlight) return refreshStatusInFlight
    refreshStatusInFlight = (async () => {
      try {
        const res = await fetchInitStatus()
        applyStatusResponse(res)
      } catch {
        // Transient polling failure while scanner boots: keep current state.
      } finally {
        refreshStatusInFlight = null
      }
    })()
    return refreshStatusInFlight
  }

  async function loadFirstRunInfo(options: { preserveDraft?: boolean } = {}): Promise<void> {
    infoLoading.value = true
    infoError.value = false
    try {
      const res = await fetchFirstRunInfo()
      if (res.status !== 'awaiting_first_scan') {
        // Another tab or client already started the scan.
        awaitingFirstScan.value = false
        initialScanCompleted.value = true
        await refreshStatus()
        return
      }
      info.value = res
      if (!options.preserveDraft && !infoLoadedOnce) {
        const mode = res.sidecar_storage_mode === 'centralized' ? 'centralized' : 'alongside'
        sidecarMode.value = mode
        sidecarPath.value = typeof res.sidecar_storage_path === 'string' ? res.sidecar_storage_path : ''
        infoLoadedOnce = true
      }
      startError.value = ''
      startErrorDetail.value = ''
    } catch (error) {
      infoError.value = true
      infoErrorDetail.value = (error as Error)?.message || ''
    } finally {
      infoLoading.value = false
    }
  }

  async function bootstrap(): Promise<void> {
    try {
      const res = await fetchInitStatus()
      applyStatusResponse(res)
      if (awaitingFirstScan.value) {
        initialScanCompleted.value = false
        await loadFirstRunInfo()
      }
    } catch (error) {
      console.warn('[webui] Failed to load startup gate status; continuing to library.', error)
      const settingCompleted = (ui.settings as Record<string, unknown>).initial_scan_completed
      awaitingFirstScan.value = false
      initialScanCompleted.value = typeof settingCompleted === 'boolean' ? settingCompleted : true
    } finally {
      bootstrapped.value = true
    }
  }

  function updateEta(pageType: string, entry: GateModuleState, nowMs: number): void {
    if (
      typeof entry.bytesDone !== 'number' ||
      typeof entry.bytesTotal !== 'number' ||
      entry.bytesTotal <= 0 ||
      entry.bytesDone >= entry.bytesTotal
    ) {
      return
    }
    const prevSample = byteSamples[pageType]
    if (!prevSample || entry.bytesDone < prevSample.bytes) {
      byteSamples[pageType] = { bytes: entry.bytesDone, time: nowMs }
      byteRates[pageType] = 0
      entry.etaSeconds = undefined
      return
    }
    const elapsedSec = (nowMs - prevSample.time) / 1000
    if (elapsedSec < 0.4) return
    const rate = (entry.bytesDone - prevSample.bytes) / elapsedSec
    byteSamples[pageType] = { bytes: entry.bytesDone, time: nowMs }
    if (rate > 0) {
      byteRates[pageType] = byteRates[pageType] ? byteRates[pageType] * 0.7 + rate * 0.3 : rate
    }
    if (byteRates[pageType] > 0) {
      entry.etaSeconds = Math.max(1, Math.round((entry.bytesTotal - entry.bytesDone) / byteRates[pageType]))
    }
  }

  function ingestInitFrame(msg: Record<string, unknown>, nowMs = Date.now()): void {
    if (msg.type !== undefined) return

    if (msg.stage === 'scan_started') {
      awaitingFirstScan.value = false
      initialScanCompleted.value = true
      if (typeof msg.pageType === 'string' && msg.pageType) {
        removeDeferred(msg.pageType)
        markOptimisticInitializing(msg.pageType, nowMs)
      } else {
        deferredPages.value = []
        const keys = Object.keys(byPageType)
        for (const key of keys.length ? keys : ['loras', 'checkpoints', 'embeddings', 'other', 'workflows']) {
          if (!byPageType[key]?.ready) markOptimisticInitializing(key, nowMs)
        }
      }
      void refreshStatus()
      return
    }

    const rawPage = typeof msg.pageType === 'string' ? msg.pageType : ''
    const scannerName = typeof msg.scanner_type === 'string' ? msg.scanner_type : ''
    const pageType = rawPage || pageTypeForScanner(scannerName)
    if (!pageType) return

    const prev = byPageType[pageType]
    const entry: GateModuleState = prev
      ? { ...prev }
      : { pageType, ready: false, state: 'initializing', initializing: true, updatedAt: nowMs }

    if (typeof msg.stage === 'string') entry.stage = msg.stage
    if (typeof msg.progress === 'number' && Number.isFinite(msg.progress)) entry.progress = clampPercent(msg.progress)
    if (typeof msg.processed === 'number') entry.processed = msg.processed
    if (typeof msg.total === 'number') entry.total = msg.total
    if (typeof msg.bytes_done === 'number') entry.bytesDone = msg.bytes_done
    if (typeof msg.bytes_total === 'number') entry.bytesTotal = msg.bytes_total
    entry.updatedAt = nowMs

    const isError = msg.status === 'error' || msg.stage === 'error'
    const isComplete = msg.status === 'complete' || (msg.stage === 'finalizing' && entry.progress === 100)

    if (isError) {
      entry.state = 'error'
      entry.ready = false
      entry.initializing = false
      entry.error = typeof msg.error === 'string' && msg.error
        ? msg.error
        : typeof msg.details === 'string' ? msg.details : undefined
      delete optimisticSince[pageType]
      removeDeferred(pageType)
      byPageType[pageType] = entry
      syncDockTask(null)
      return
    }

    if (isComplete) {
      entry.state = 'ready'
      entry.ready = true
      entry.initializing = false
      entry.progress = 100
      entry.etaSeconds = undefined
      entry.error = undefined
      delete optimisticSince[pageType]
      removeDeferred(pageType)
      byPageType[pageType] = entry
      if (!prev?.ready) readyEpoch[pageType] = (readyEpoch[pageType] || 0) + 1
      if (freshScanArmed.value) metadataPromptArmed.value = true
      syncDockTask(null)
      scheduleSettingsRefresh()
      return
    }

    // Once a module is ready, a late/replayed non-complete frame must not
    // knock it back into the full-screen progress state.
    if (prev?.ready) return

    entry.state = 'initializing'
    entry.initializing = true
    entry.ready = false
    entry.error = undefined
    // Real progress frames confirm the scanner is busy, so no optimistic grace needed.
    delete optimisticSince[pageType]
    removeDeferred(pageType)
    updateEta(pageType, entry, nowMs)
    byPageType[pageType] = entry
    syncDockTask(null)
  }

  function scheduleSettingsRefresh(): void {
    if (settingsRefreshTimer !== null) return
    settingsRefreshTimer = setTimeout(() => {
      settingsRefreshTimer = null
      void refreshUiSettings()
    }, 400)
  }

  async function refreshUiSettings(): Promise<void> {
    try {
      const res = await fetchSettings()
      if (res?.settings) ui.setSettings(res.settings)
    } catch {
      // Settings refresh is best-effort for banners/metadata prompt.
    }
  }

  function isPageTypeEnabledForDisplay(pageType: string): boolean {
    const s = ui.settings as Record<string, unknown>
    if (pageType === 'other') return Boolean(s.enable_other_models)
    if (pageType === 'workflows') return Boolean(s.enable_workflows)
    if (pageType === 'wildcards') return Boolean(s.enable_wildcards)
    return true
  }

  function activeScanEntries(): GateModuleState[] {
    return Object.values(byPageType).filter(
      (entry) => entry && isPageTypeEnabledForDisplay(entry.pageType) && entry.state === 'initializing',
    )
  }

  /**
   * Mirror startup scan progress into the shared Task Dock. While the user is
   * looking at a module's full progress view, suppress the expanded card so only
   * the compact pill shows (no duplicate numbers on the same screen).
   */
  let lastCurrentPageType: string | null = null

  function visibleScannerEntries(): GateModuleState[] {
    return Object.values(byPageType).filter((entry) => entry && isPageTypeEnabledForDisplay(entry.pageType))
  }

  function syncDockTask(currentPageType?: string | null): void {
    if (typeof currentPageType === 'string') lastCurrentPageType = currentPageType
    const activePageType = lastCurrentPageType
    let tasks: ReturnType<typeof useTaskStore>
    try {
      tasks = useTaskStore()
    } catch {
      return
    }
    const running = activeScanEntries()
    if (running.length) {
      const avg = running.reduce((sum, item) => sum + (item.progress || 0), 0) / running.length
      const focusEntry = activePageType ? byPageType[activePageType] : undefined
      const shownProgress =
        focusEntry && focusEntry.state === 'initializing' && typeof focusEntry.progress === 'number'
          ? focusEntry.progress
          : Math.round(avg)
      const viewingProgressPage = Boolean(
        activePageType && moduleGateMode(activePageType) === 'initializing',
      )
      const payload = {
        kind: 'scan' as const,
        title: t('webui.tasks.titleLibraryScan', {}),
        status: 'running' as const,
        progress: shownProgress,
        detail: currentStageDetail(),
        canCancel: false,
        canPause: false,
        suppressInExpanded: viewingProgressPage,
      }
      // TaskEntry has createdAt required; preserve existing timestamp on update.
      const existing = tasks.items.find((item) => item.id === 'init-scan')
      if (existing) {
        tasks.patch('init-scan', {
          title: payload.title,
          status: payload.status,
          progress: payload.progress,
          detail: payload.detail,
          canCancel: false,
          suppressInExpanded: payload.suppressInExpanded,
        })
      } else {
        tasks.upsert({
          id: 'init-scan',
          kind: payload.kind,
          title: payload.title,
          status: payload.status,
          progress: payload.progress,
          detail: payload.detail,
          canCancel: false,
          canPause: false,
          suppressInExpanded: payload.suppressInExpanded,
          createdAt: Date.now(),
        })
      }
      return
    }

    const existing = tasks.items.find((item) => item.id === 'init-scan')
    if (existing) {
      const firstError = Object.values(byPageType).find((entry) => entry?.state === 'error')
      const viewingFailedModule = Boolean(
        firstError && activePageType && moduleGateMode(activePageType) === 'error',
      )
      tasks.patch('init-scan', {
        status: firstError ? 'error' : 'completed',
        progress: firstError ? existing.progress : 100,
        suppressInExpanded: firstError ? viewingFailedModule : true,
        errorText: firstError && !viewingFailedModule ? firstError.error : undefined,
      })
    }
  }

  function currentStageDetail(): string {
    // Never surface raw stage keys; use a localized task progress label.
    return t('common.scanProgress.stages.process_models', {})
  }

  function moduleGateMode(pageType: string): ModuleGateMode {
    if (awaitingFirstScan.value) return 'initializing'
    const entry = byPageType[pageType]
    if (!entry) return 'ready'
    if (deferredPages.value.includes(pageType) && !entry.initializing) return 'deferred'
    if (entry.ready) return 'ready'
    if (entry.state === 'error') return 'error'
    if (entry.state === 'initializing') return 'initializing'
    if (optimisticSince[pageType] !== undefined || !initialScanCompleted.value) return 'initializing'
    return 'ready'
  }

  async function startScan(defer: boolean): Promise<boolean> {
    if (starting.value) return false
    startError.value = ''
    startErrorDetail.value = ''
    const mode = sidecarMode.value
    const path = sidecarPath.value.trim()

    if (!defer && mode === 'centralized') {
      if (!path) {
        startError.value = t('firstRun.errors.pathRequired', {})
        return false
      }
      try {
        const validation = await validateDirectoryPath(path)
        if (!validation.exists || validation.is_directory === false) {
          startError.value = t('webui.settings.rootManagerInvalidDir', {})
          return false
        }
      } catch (error) {
        startError.value = t('webui.settings.rootManagerInvalidDir', {})
        startErrorDetail.value = (error as Error)?.message || ''
        return false
      }
    }

    starting.value = true
    try {
      const res = await apiStartFirstScan({
        sidecar_storage_mode: mode,
        sidecar_storage_path: mode === 'centralized' ? path : undefined,
        defer,
      })
      awaitingFirstScan.value = false
      initialScanCompleted.value = true

      if (res.status === 'deferred') {
        deferredPages.value = welcomeLibrariesFromInfo(info.value).map((item) => item.key)
        await refreshStatus()
        void refreshUiSettings()
        return true
      }

      if (res.status === 'scanning') {
        freshScanArmed.value = true
        metadataPromptArmed.value = true
        const keys = Object.keys(byPageType).length
          ? Object.keys(byPageType)
          : welcomeLibrariesFromInfo(info.value).map((item) => item.key)
        const nowMs = Date.now()
        for (const key of keys) {
          if (!byPageType[key]?.ready) markOptimisticInitializing(key, nowMs)
        }
        syncDockTask(null)
      }
      await refreshStatus()
      void refreshUiSettings()
      return true
    } catch (error) {
      startError.value = t('firstRun.errors.startFailed', {})
      startErrorDetail.value = (error as Error)?.message || ''
      return false
    } finally {
      starting.value = false
    }
  }

  async function resumeInitialScan(pageTypes?: string[]): Promise<boolean> {
    try {
      const res = await apiResumeInitialScan(pageTypes)
      if (res.status === 'scanning' || res.status === 'already_running') {
        const nowMs = Date.now()
        const started = res.started?.length ? res.started : (pageTypes ?? deferredPages.value)
        for (const pt of started) {
          removeDeferred(pt)
          markOptimisticInitializing(pt, nowMs)
        }
        if (res.started?.length) {
          metadataPromptArmed.value = true
          freshScanArmed.value = true
        }
        syncDockTask(null)
        await refreshStatus()
        return true
      }
      await refreshStatus()
      return true
    } catch (error) {
      startError.value = t('firstRun.errors.startFailed', {})
      startErrorDetail.value = (error as Error)?.message || ''
      return false
    }
  }

  function setSidecarDraft(mode: 'alongside' | 'centralized', path?: string): void {
    sidecarMode.value = mode
    if (path !== undefined) sidecarPath.value = path
    startError.value = ''
  }

  function clearStartError(): void {
    startError.value = ''
    startErrorDetail.value = ''
  }

  async function changeLanguage(locale: string): Promise<void> {
    await saveAppSettings({ language: locale })
    ui.setSettings({ ...ui.settings, language: locale })
    // Mark the legacy first-run language flag as set so switching back to the
    // classic UI never pops a second language modal over a populated library.
    writeStorage('onboarding_language_set', 'true')
    await loadI18n(locale)
  }

  function consumeMetadataPromptArmed(): void {
    metadataPromptArmed.value = false
  }

  function markMetadataPromptShown(): void {
    metadataPromptShown.value = true
    metadataPromptArmed.value = false
  }

  function startLiveUpdates(options: {
    hub?: FetchProgressHub
    pollMs?: number
  } = {}): void {
    if (hub || pollTimer !== null) return
    hub = options.hub ?? new FetchProgressHub({ url: runtime.wsUrl('/ws/init-progress') })
    unsubscribeHub = hub.onMessage((msg) => ingestInitFrame(msg))
    hub.start()
    const pollMs = options.pollMs ?? DEFAULT_POLL_MS
    let prevConnected = hub.connected
    pollTimer = setInterval(() => {
      const connected = hub?.connected ?? false
      wsConnected.value = connected
      if (connected && !prevConnected) {
        // WS reconnected: reconcile state and restart polling only while needed.
        void refreshStatus()
      } else if (!connected && (awaitingFirstScan.value || activeScanEntries().length > 0 || Object.keys(optimisticSince).length > 0)) {
        void refreshStatus()
      }
      prevConnected = connected
    }, pollMs)
  }

  function stopLiveUpdates(): void {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (settingsRefreshTimer !== null) {
      clearTimeout(settingsRefreshTimer)
      settingsRefreshTimer = null
    }
    unsubscribeHub?.()
    unsubscribeHub = null
    hub?.stop()
    hub = null
    wsConnected.value = false
  }

  const isWelcome = computed(() => bootstrapped.value && awaitingFirstScan.value)

  return {
    bootstrapped,
    awaitingFirstScan,
    initialScanCompleted,
    isWelcome,
    byPageType,
    readyEpoch,
    info,
    infoLoading,
    infoError,
    infoErrorDetail,
    sidecarMode,
    sidecarPath,
    starting,
    startError,
    startErrorDetail,
    deferredPages,
    metadataPromptArmed,
    metadataPromptShown,
    wsConnected,
    hasUnreadyModules,
    bootstrap,
    loadFirstRunInfo,
    applyStatusResponse,
    ingestInitFrame,
    moduleGateMode,
    startScan,
    resumeInitialScan,
    setSidecarDraft,
    clearStartError,
    changeLanguage,
    refreshStatus,
    refreshUiSettings,
    consumeMetadataPromptArmed,
    markMetadataPromptShown,
    syncDockTask,
    isPageTypeEnabledForDisplay,
    visibleScannerEntries,
    startLiveUpdates,
    stopLiveUpdates,
  }
})
