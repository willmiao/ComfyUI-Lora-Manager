import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { VueQueryPlugin, QueryClient } from '@tanstack/vue-query'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    fetchFirstRunInfo: vi.fn(),
    fetchInitStatus: vi.fn(),
    startFirstScan: vi.fn(async () => ({ status: 'scanning' })),
    resumeInitialScan: vi.fn(async () => ({ status: 'scanning', started: ['loras'] })),
    fetchMetadataFetchCandidates: vi.fn(async () => ({ success: true, counts: { loras: 12 } })),
    fetchAllCivitaiMetadata: vi.fn(async () => ({ success: true, total: 0, updated: 0 })),
    saveAppSettings: vi.fn(async () => ({ success: true })),
    fetchSettings: vi.fn(async () => ({ success: true, settings: {} })),
  }
})

import { saveAppSettings, startFirstScan, resumeInitialScan, fetchAllCivitaiMetadata } from '@/api/lora'
import StartupWelcome from '@/features/startup/components/StartupWelcome.vue'
import StartupScanProgress from '@/features/startup/components/StartupScanProgress.vue'
import StartupMetadataPrompt from '@/features/startup/components/StartupMetadataPrompt.vue'
import TaskDock from '@/components/TaskDock.vue'
import { useStartupGateStore } from '@/stores/startupGate'
import { useUiStore } from '@/stores/ui'
import { useTaskStore } from '@/stores/tasks'

function infoPayload() {
  return {
    status: 'awaiting_first_scan',
    loras: { roots: [{ path: '/models/loras', exists: true }], file_count: 42, total_bytes: 2048 },
    checkpoints: { roots: [{ path: '/models/ckpt', exists: true }], file_count: 3, total_bytes: 1024 },
    file_count: 45,
    total_bytes: 3072,
    sidecar_storage_mode: 'alongside',
    sidecar_storage_path: '',
    standalone: false,
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('Startup components', () => {
  it('Welcome switches sidecar options inline, edits roots with Cancel/Save order, and validates start', async () => {
    const gate = useStartupGateStore()
    gate.info = infoPayload()
    gate.bootstrapped = true
    gate.awaitingFirstScan = true

    const wrapper = mount(StartupWelcome)
    expect(wrapper.text()).toContain('Welcome to LoRA Manager')
    expect(wrapper.find('[data-testid="startup-sidecar-path"]').exists()).toBe(false)

    await wrapper.find('[data-testid="startup-sidecar-centralized"]').trigger('click')
    expect(wrapper.find('[data-testid="startup-sidecar-path"]').exists()).toBe(true)

    // Centralized with empty path fails client validation without calling API.
    await wrapper.find('[data-testid="startup-start"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="startup-start-error"]').exists()).toBe(true)
    expect(startFirstScan).not.toHaveBeenCalled()

    await wrapper.find('[data-testid="startup-sidecar-alongside"]').trigger('click')
    expect(wrapper.find('[data-testid="startup-sidecar-path"]').exists()).toBe(false)

    // Inline folder editor expands with Cancel then Save.
    await wrapper.find('[data-testid="startup-edit-roots"]').trigger('click')
    const editor = wrapper.find('[data-testid="startup-root-editor"]')
    expect(editor.exists()).toBe(true)
    expect(editor.text()).toContain('LoRA')
    const buttons = editor.findAll('button').map((b) => b.text())
    expect(buttons.indexOf('Cancel')).toBeLessThan(buttons.indexOf('Save'))

    // Theme toggle works.
    const ui = useUiStore()
    const prevDark = ui.isDark
    await wrapper.find('[data-testid="startup-theme-toggle"]').trigger('click')
    expect(ui.isDark).toBe(!prevDark)
  })

  it('Scan progress renders localized stages and retry path for module error', async () => {
    const gate = useStartupGateStore()
    gate.initialScanCompleted = true
    gate.applyStatusResponse({
      status: 'initializing',
      scanners: {
        lora: { pageType: 'loras', ready: false, state: 'initializing', initializing: true, stage: 'process_models', progress: 45 },
        checkpoint: { pageType: 'checkpoints', ready: true, state: 'ready', initializing: false },
      },
    })
    const wrapper = mount(StartupScanProgress, { props: { pageType: 'loras' } })
    expect(wrapper.text()).toContain('45%')
    expect(wrapper.text()).toContain('Processing models')
    expect(wrapper.text()).not.toContain('process_models')
    expect(wrapper.find('[data-testid="startup-feature-download"]').exists()).toBe(true)

    gate.ingestInitFrame({ stage: 'error', status: 'error', details: 'Disk read failed', pageType: 'loras' })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="startup-module-error"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Disk read failed')
    await wrapper.find('[data-testid="startup-module-retry"]').trigger('click')
    await flushPromises()
    expect(resumeInitialScan).toHaveBeenCalledWith(['loras'])
  })

  it('Metadata prompt shows once, clears pending flag, and hands off to bulk fetch', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const ui = useUiStore()
    ui.setSettings({ bulk_fetch_prompt_pending: true })
    const queryClient = new QueryClient()

    const wrapper = mount(StartupMetadataPrompt, {
      props: { pageType: 'loras' },
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="startup-metadata-card"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('12')
    expect(saveAppSettings).toHaveBeenCalledWith({ bulk_fetch_prompt_pending: false })

    await wrapper.find('[data-testid="startup-metadata-fetch"]').trigger('click')
    await flushPromises()
    expect(fetchAllCivitaiMetadata).toHaveBeenCalledWith(undefined, 'loras')
    expect(wrapper.find('[data-testid="startup-metadata-card"]').exists()).toBe(false)
  })

  it('TaskDock suppresses expanded card for suppressInExpanded items while keeping pill visible', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const tasks = useTaskStore()
    tasks.upsert({
      id: 'init-scan',
      kind: 'scan',
      title: 'Library scan',
      status: 'running',
      progress: 42,
      suppressInExpanded: true,
      createdAt: Date.now(),
    })
    const wrapper = mount(TaskDock, { attachTo: document.body, global: { plugins: [pinia] } })
    expect(document.body.querySelector('[data-testid="task-dock-collapsed"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="task-card"]')).toBeNull()
    wrapper.unmount()
  })
})
