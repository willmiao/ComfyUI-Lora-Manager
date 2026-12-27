import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/api/lora', () => ({
  fetchInitStatus: vi.fn(),
  fetchFirstRunInfo: vi.fn(),
  startFirstScan: vi.fn(),
  resumeInitialScan: vi.fn(),
  fetchSettings: vi.fn(async () => ({ success: true, settings: {} })),
  saveAppSettings: vi.fn(async () => ({ success: true })),
}))

vi.mock('@/api/settingsExtras', () => ({
  validateDirectoryPath: vi.fn(async () => ({ exists: true, is_directory: true })),
}))

import {
  fetchFirstRunInfo,
  fetchInitStatus,
  resumeInitialScan as apiResumeInitialScan,
  saveAppSettings,
  startFirstScan as apiStartFirstScan,
} from '@/api/lora'
import { validateDirectoryPath } from '@/api/settingsExtras'
import { useStartupGateStore } from '@/stores/startupGate'
import { useUiStore } from '@/stores/ui'
import { useTaskStore } from '@/stores/tasks'

const mockedInit = vi.mocked(fetchInitStatus)
const mockedInfo = vi.mocked(fetchFirstRunInfo)
const mockedStart = vi.mocked(apiStartFirstScan)
const mockedResume = vi.mocked(apiResumeInitialScan)
const mockedValidate = vi.mocked(validateDirectoryPath)
const mockedSave = vi.mocked(saveAppSettings)

const INFO = {
  status: 'awaiting_first_scan',
  loras: { roots: [{ path: '/models/loras', exists: true }], file_count: 100, total_bytes: 1024 },
  checkpoints: { roots: [{ path: '/models/ckpt', exists: true }], file_count: 10, total_bytes: 2048 },
  file_count: 110,
  total_bytes: 3072,
  estimated_seconds: 60,
  sidecar_storage_mode: 'alongside',
  sidecar_storage_path: '',
  standalone: false,
}

function awaitingPayload() {
  return {
    status: 'awaiting_first_scan',
    awaiting_first_scan: true,
    initial_scan_completed: false,
    scanners: {
      lora: { pageType: 'loras', ready: false, state: 'pending', initializing: false },
      checkpoint: { pageType: 'checkpoints', ready: false, state: 'pending', initializing: false },
    },
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  mockedInfo.mockResolvedValue(INFO)
  mockedSave.mockResolvedValue({ success: true })
})

describe('useStartupGateStore', () => {
  it('bootstraps into welcome state on fresh install without querying library lists', async () => {
    mockedInit.mockResolvedValue(awaitingPayload())
    const gate = useStartupGateStore()
    await gate.bootstrap()

    expect(gate.bootstrapped).toBe(true)
    expect(gate.isWelcome).toBe(true)
    expect(gate.info?.file_count).toBe(110)
    expect(gate.sidecarMode).toBe('alongside')
    expect(gate.moduleGateMode('loras')).toBe('initializing')
  })

  it('falls back safely when init-status request fails', async () => {
    mockedInit.mockRejectedValue(new Error('network down'))
    const gate = useStartupGateStore()
    await gate.bootstrap()
    expect(gate.bootstrapped).toBe(true)
    expect(gate.isWelcome).toBe(false)
  })

  it('validates centralized sidecar path before starting scan', async () => {
    mockedInit.mockResolvedValue(awaitingPayload())
    const gate = useStartupGateStore()
    await gate.bootstrap()

    gate.setSidecarDraft('centralized', '')
    expect(await gate.startScan(false)).toBe(false)
    expect(gate.startError).toBeTruthy()
    expect(mockedStart).not.toHaveBeenCalled()

    gate.setSidecarDraft('centralized', '/nonexistent/path')
    mockedValidate.mockResolvedValueOnce({ exists: false, is_directory: false })
    expect(await gate.startScan(false)).toBe(false)
    expect(gate.startError).toContain('Folder does not exist')
    expect(mockedStart).not.toHaveBeenCalled()

    mockedValidate.mockResolvedValueOnce({ exists: true, is_directory: true })
    mockedStart.mockResolvedValue({ status: 'scanning' })
    mockedInit.mockResolvedValue({
      ...awaitingPayload(),
      status: 'initializing',
      awaiting_first_scan: false,
      initial_scan_completed: true,
      scanners: {
        lora: { pageType: 'loras', ready: false, state: 'initializing', initializing: true, stage: 'scan_folders', progress: 2 },
      },
    })
    expect(await gate.startScan(false)).toBe(true)
    expect(mockedStart).toHaveBeenCalledWith(
      expect.objectContaining({ sidecar_storage_mode: 'centralized', sidecar_storage_path: '/nonexistent/path' }),
    )
    expect(gate.isWelcome).toBe(false)
    expect(gate.moduleGateMode('loras')).toBe('initializing')
    expect(gate.metadataPromptArmed).toBe(true)
  })

  it('supports defer then resume without calling start_first_scan again', async () => {
    mockedInit.mockResolvedValueOnce(awaitingPayload())
    const gate = useStartupGateStore()
    await gate.bootstrap()

    mockedStart.mockResolvedValue({ status: 'deferred' })
    mockedInit.mockResolvedValue({
      status: 'complete',
      awaiting_first_scan: false,
      initial_scan_completed: true,
      scanners: {
        lora: { pageType: 'loras', ready: true, state: 'ready', initializing: false },
      },
    })
    expect(await gate.startScan(true)).toBe(true)
    expect(gate.deferredPages).toContain('loras')
    expect(gate.moduleGateMode('loras')).toBe('deferred')
    expect(mockedStart).toHaveBeenCalledTimes(1)

    mockedResume.mockResolvedValue({ status: 'scanning', started: ['loras'] })
    mockedInit.mockResolvedValue({
      status: 'initializing',
      initial_scan_completed: true,
      scanners: {
        lora: { pageType: 'loras', ready: false, state: 'initializing', initializing: true, stage: 'loading_cache', progress: 0 },
      },
    })
    expect(await gate.resumeInitialScan()).toBe(true)
    expect(mockedResume).toHaveBeenCalledWith(undefined)
    expect(gate.deferredPages).not.toContain('loras')
    expect(gate.moduleGateMode('loras')).toBe('initializing')
  })

  it('ingests WS progress, computes byte-rate ETA, unlocks on complete, and ignores stale replay', () => {
    const gate = useStartupGateStore()
    gate.applyStatusResponse({
      status: 'initializing',
      scanners: {
        lora: { pageType: 'loras', ready: false, state: 'initializing', initializing: true, stage: 'scan_folders', progress: 0 },
        checkpoint: { pageType: 'checkpoints', ready: true, state: 'ready', initializing: false },
      },
    })

    const t0 = 1_000_000
    gate.ingestInitFrame({ stage: 'process_models', progress: 20, bytes_done: 1000, bytes_total: 5000, pageType: 'loras', scanner_type: 'lora' }, t0)
    gate.ingestInitFrame({ stage: 'process_models', progress: 40, bytes_done: 2000, bytes_total: 5000, pageType: 'loras', scanner_type: 'lora' }, t0 + 1000)
    expect(gate.byPageType.loras?.etaSeconds).toBeGreaterThan(0)
    expect(gate.moduleGateMode('loras')).toBe('initializing')
    // Sibling module that is ready is already usable.
    expect(gate.moduleGateMode('checkpoints')).toBe('ready')

    gate.ingestInitFrame({ stage: 'finalizing', progress: 100, status: 'complete', pageType: 'loras' }, t0 + 2000)
    expect(gate.moduleGateMode('loras')).toBe('ready')
    expect(gate.readyEpoch.loras).toBeGreaterThanOrEqual(1)

    // Late stale progress frame does not regress the ready module.
    gate.ingestInitFrame({ stage: 'process_models', progress: 50, pageType: 'loras' }, t0 + 3000)
    expect(gate.moduleGateMode('loras')).toBe('ready')
  })

  it('surfaces scanner errors with real reason text and task dock suppression on progress page', () => {
    const gate = useStartupGateStore()
    const tasks = useTaskStore()
    gate.applyStatusResponse({
      status: 'initializing',
      scanners: {
        lora: { pageType: 'loras', ready: false, state: 'initializing', initializing: true, stage: 'scan_folders', progress: 10 },
      },
    })
    gate.syncDockTask('loras')
    const dockTask = tasks.items.find((t) => t.id === 'init-scan')
    expect(dockTask).toBeDefined()
    expect(dockTask!.canCancel).toBe(false)
    expect(dockTask!.suppressInExpanded).toBe(true)
    // Detail must be localized, never the internal stage key.
    expect(dockTask!.detail).not.toBe('process_models')

    gate.ingestInitFrame({ stage: 'error', status: 'error', details: 'Permission denied on /models/loras', pageType: 'loras' })
    expect(gate.moduleGateMode('loras')).toBe('error')
    expect(gate.byPageType.loras?.error).toContain('Permission denied')

    void saveAppSettings
  })

  it('excludes disabled feature scanners from visible rows and summary dock task', () => {
    const gate = useStartupGateStore()
    const ui = useUiStore()
    ui.setSettings({ enable_other_models: false, enable_workflows: false, enable_wildcards: false })
    const tasks = useTaskStore()

    gate.applyStatusResponse({
      status: 'initializing',
      scanners: {
        lora: { pageType: 'loras', ready: true, state: 'ready', initializing: false, progress: 100 },
        other: { pageType: 'other', ready: false, state: 'initializing', initializing: true, stage: 'scan_folders', progress: 0 },
      },
    })
    gate.syncDockTask('checkpoints')

    expect(gate.visibleScannerEntries().map((e) => e.pageType)).not.toContain('other')
    expect(tasks.items.find((t) => t.id === 'init-scan')).toBeUndefined()
  })
})
