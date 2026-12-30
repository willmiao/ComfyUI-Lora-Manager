import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ApiError } from '@/api/http'
import { QueryClient } from '@tanstack/vue-query'
import {
  handleAgentProgressMessage,
  isLlmConfiguredSettings,
  patchModelItemsInListCache,
  registerAgentRetryFallback,
  requestEnrichModels,
  resetAgentEnrichRunnerForTests,
  startAgentEnrichRun,
} from '@/features/library/agentEnrichRunner'
import { cancelAgentSkill, executeAgentSkill, fetchSettings } from '@/api/lora'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { useAgentEnrichStore } from '@/stores/agentEnrich'
import type { LoraModel } from '@/api/types'

vi.mock('@/api/lora', () => ({
  executeAgentSkill: vi.fn(),
  cancelAgentSkill: vi.fn(),
  fetchSettings: vi.fn(),
}))

const mockedExecute = vi.mocked(executeAgentSkill)
const mockedCancel = vi.mocked(cancelAgentSkill)
const mockedFetchSettings = vi.mocked(fetchSettings)

function makeModel(partial: Partial<LoraModel>): LoraModel {
  return {
    file_path: '/sb/a.safetensors',
    file_name: 'a',
    model_name: 'a',
    folder: '',
    ...partial,
  } as LoraModel
}

function deps() {
  return {
    tasks: useTaskStore(),
    toasts: useToastStore(),
    queryClient: new QueryClient(),
  }
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  resetAgentEnrichRunnerForTests()
  vi.clearAllMocks()
  mockedExecute.mockResolvedValue({ status: 'started', model_count: 1 })
  mockedCancel.mockResolvedValue({ status: 'cancelling', cancel_requested: true })
})

describe('agentEnrichRunner', () => {
  it('evaluates LLM config from backend boolean and fallback fields', () => {
    expect(isLlmConfiguredSettings({ llm_configured: true })).toBe(true)
    expect(isLlmConfiguredSettings({ llm_configured: false })).toBe(false)
    expect(isLlmConfiguredSettings({ llm_model: 'm', llm_provider: 'ollama' })).toBe(true)
    expect(isLlmConfiguredSettings({
      llm_model: 'm', llm_provider: 'custom', llm_api_base: 'http://localhost:8000/v1',
    })).toBe(true)
    expect(isLlmConfiguredSettings({ llm_model: 'm', llm_provider: 'custom', llm_api_base: '' })).toBe(false)
  })

  it('patches matching model items in flat and window-page caches', () => {
    const page = { items: [{ file_path: '/a', name: 'old' }, { file_path: '/b', name: 'b' }] }
    const patched = patchModelItemsInListCache(page, '/a', { name: 'new' }) as typeof page
    expect(patched.items[0].name).toBe('new')
    expect(patched.items[1].name).toBe('b')

    const infinite = { pages: [page], pageParams: [1] }
    const infPatched = patchModelItemsInListCache(infinite, '/b', { name: 'b2' }) as typeof infinite
    expect(infPatched.pages[0].items[1].name).toBe('b2')
  })

  it('opens setup dialog when LLM is unconfigured instead of executing skill', async () => {
    mockedFetchSettings.mockResolvedValue({
      success: true,
      settings: { llm_configured: false },
    } as never)
    const store = useAgentEnrichStore()
    const model = makeModel({ source_url: 'https://huggingface.co/u/r' })
    await requestEnrichModels(
      [model],
      [],
      { llm_configured: false },
      vi.fn(),
      deps(),
    )
    expect(store.setupDialogOpen).toBe(true)
    expect(store.pendingPaths).toEqual(['/sb/a.safetensors'])
    expect(mockedExecute).not.toHaveBeenCalled()
  })

  it('executes for supported sources when configured and skips unsupported bulk items with toast', async () => {
    mockedFetchSettings.mockResolvedValue({
      success: true,
      settings: { llm_configured: true },
    } as never)
    const d = deps()
    const infoSpy = vi.spyOn(d.toasts, 'info')
    const hf = makeModel({ file_path: '/sb/hf.safetensors', source_url: 'https://huggingface.co/u/r' })
    const ta = makeModel({ file_path: '/sb/ta.safetensors', source_url: 'https://tensor.art/models/123' })
    await requestEnrichModels([hf, ta], [], { llm_configured: true }, vi.fn(), d)
    expect(mockedExecute).toHaveBeenCalledWith('enrich_hf_metadata', ['/sb/hf.safetensors'])
    expect(infoSpy).toHaveBeenCalled()
  })

  it('tracks WS progress into Task Dock cards, supports real cancel request, and completes cleanly', async () => {
    const d = deps()
    await startAgentEnrichRun(['/sb/a.safetensors', '/sb/b.safetensors'], d)
    const taskId = d.tasks.items[0].id
    const getTask = () => d.tasks.items.find((item) => item.id === taskId)!
    expect(getTask().kind).toBe('agent')
    expect(getTask().status).toBe('running')
    expect(getTask().canCancel).toBe(true)

    await d.tasks.cancelTask(taskId)
    expect(mockedCancel).toHaveBeenCalledWith('enrich_hf_metadata')
    expect(getTask().canCancel).toBe(false)
    expect(getTask().status).toBe('running')

    handleAgentProgressMessage(
      {
        type: 'agent_progress',
        skill: 'enrich_hf_metadata',
        status: 'processing',
        total: 2,
        processed: 1,
        success: 1,
        skipped: 0,
        current_path: '/sb/a.safetensors',
        updated_data: { model_name: 'Updated' },
      },
      d,
    )
    expect(getTask().progress).toBe(50)
    expect(getTask().currentLabel).toBe('a.safetensors')

    handleAgentProgressMessage(
      {
        type: 'agent_progress',
        skill: 'enrich_hf_metadata',
        status: 'completed',
        total: 2,
        processed: 2,
        success: 2,
        skipped: 0,
        errors: [],
        summary: 'Processed 2/2 models, 2 succeeded, 0 skipped',
      },
      d,
    )
    expect(getTask().status).toBe('completed')
    expect(getTask().progress).toBe(100)
    expect(getTask().actionLabel).toBeUndefined()
    expect(getTask().canRetry).toBe(false)
  })

  it('turns backend 400 LLM-not-configured into setup guide and other errors into retryable task', async () => {
    const apiErr = new ApiError('LLM provider is not configured.', 400)

    mockedExecute.mockRejectedValueOnce(apiErr)
    const store = useAgentEnrichStore()
    const d = deps()
    await startAgentEnrichRun(['/sb/a.safetensors'], d)
    expect(store.setupDialogOpen).toBe(true)
    expect(d.tasks.items.find((t) => t.id.startsWith('agent-enrich-'))).toBeUndefined()

    mockedExecute.mockRejectedValueOnce(new Error('upstream network timeout'))
    await startAgentEnrichRun(['/sb/a.safetensors'], d)
    const failed = d.tasks.items.find((t) => t.id.startsWith('agent-enrich-'))!
    expect(failed.status).toBe('error')
    expect(failed.actionLabel).toBeUndefined()
    expect(failed.retryKind).toBe('agent-enrich')
    expect(failed.retryData).toEqual(['/sb/a.safetensors'])
    expect(d.tasks.hasActionHandler(failed.id)).toBe(false)
    expect(d.tasks.hasRetryHandler(failed.id)).toBe(true)
  })

  it('rehydrates the Agent retry fallback after reload and only shows one retry affordance', async () => {
    mockedExecute.mockRejectedValueOnce(new Error('upstream network timeout'))
    const first = deps()
    await startAgentEnrichRun(['/sb/a.safetensors'], first)
    const failed = first.tasks.items.find((t) => t.id.startsWith('agent-enrich-'))!
    expect(failed.status).toBe('error')

    setActivePinia(createPinia())
    resetAgentEnrichRunnerForTests()
    const reloaded = deps()
    registerAgentRetryFallback(reloaded.tasks, reloaded)
    const persisted = reloaded.tasks.history.find((entry) => entry.id === failed.id)!
    expect(persisted.status).toBe('error')
    expect(reloaded.tasks.hasActionHandler(persisted.id)).toBe(false)
    expect(reloaded.tasks.hasRetryHandler(persisted.id)).toBe(true)

    mockedExecute.mockClear()
    mockedExecute.mockResolvedValue({ status: 'started', model_count: 1 })
    await reloaded.tasks.retryTask(persisted.id, persisted)
    expect(mockedExecute).toHaveBeenCalledWith('enrich_hf_metadata', ['/sb/a.safetensors'])
  })
})
