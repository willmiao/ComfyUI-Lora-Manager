import type { QueryClient } from '@tanstack/vue-query'
import type { AppSettings, LoraModel } from '@/api/types'
import { ApiError } from '@/api/http'
import {
  cancelAgentSkill,
  executeAgentSkill,
  fetchSettings,
  type ModelSourceInfo,
} from '@/api/lora'
import { t } from '@/i18n'
import type { useTaskStore } from '@/stores/tasks'
import type { useToastStore } from '@/stores/toasts'
import { useAgentEnrichStore } from '@/stores/agentEnrich'
import { resolveEnrichSource } from '@/lib/modelSource'

type TaskStore = ReturnType<typeof useTaskStore>
type ToastStore = ReturnType<typeof useToastStore>

export interface AgentRunDeps {
  tasks: TaskStore
  toasts: ToastStore
  queryClient: QueryClient
  apiPrefix?: string
}

const SKILL_NAME = 'enrich_hf_metadata'
const activeTaskBySkill = new Map<string, string>()
const pathsByTask = new Map<string, string[]>()

/** Reset module-level run tracking (unit tests). */
export function resetAgentEnrichRunnerForTests(): void {
  activeTaskBySkill.clear()
  pathsByTask.clear()
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)))
}

function basename(path: string): string {
  return (path || '').split('/').filter(Boolean).pop() || path
}

/** Prefer backend non-secret `llm_configured` boolean; approximate on older backend processes. */
export function isLlmConfiguredSettings(settings: AppSettings | Record<string, unknown> | null | undefined): boolean {
  if (!settings) return false
  if (typeof settings.llm_configured === 'boolean') return settings.llm_configured
  const provider = String(settings.llm_provider || '').trim().toLowerCase()
  const hasModel = Boolean(settings.llm_model)
  const keyOptional = provider === 'ollama' || provider === 'custom' || provider.startsWith('profile:')
  const hasKey = Boolean(settings.llm_api_key_set) || keyOptional
  const hasBase = Boolean(settings.llm_api_base) || provider !== 'custom'
  return hasModel && hasKey && hasBase
}

/** Apply partial `updated_data` from an agent progress frame to cached list items. */
export function patchModelItemsInListCache(
  oldData: unknown,
  filePath: string,
  patchData: Record<string, unknown>,
): unknown {
  if (!filePath || !oldData || typeof oldData !== 'object' || !patchData || !Object.keys(patchData).length) {
    return oldData
  }
  const patchItem = (item: unknown) => {
    if (item && typeof item === 'object' && (item as LoraModel).file_path === filePath) {
      return { ...(item as LoraModel), ...patchData }
    }
    return item
  }
  const asInfinite = oldData as { pages?: Array<{ items?: unknown[] }> }
  if (Array.isArray(asInfinite.pages)) {
    return {
      ...asInfinite,
      pages: asInfinite.pages.map((page) => ({
        ...page,
        ...(Array.isArray(page.items) ? { items: page.items.map(patchItem) } : {}),
      })),
    }
  }
  const asPage = oldData as { items?: unknown[] }
  if (Array.isArray(asPage.items)) {
    return { ...asPage, items: asPage.items.map(patchItem) }
  }
  return oldData
}

const AGENT_RETRY_KIND = 'agent-enrich'

function retryFields(paths: string[]) {
  return {
    canRetry: true,
    retryKind: AGENT_RETRY_KIND,
    retryData: [...paths],
  }
}

function attachRetry(taskId: string, paths: string[], deps: AgentRunDeps): void {
  deps.tasks.registerRetryHandler(taskId, () => {
    void startAgentEnrichRun(paths, deps)
  })
}

/** Re-register the serializable Agent retry path after an SPA reload. */
export function registerAgentRetryFallback(tasks: AgentRunDeps['tasks'], deps: AgentRunDeps): void {
  tasks.registerRetryFallback(AGENT_RETRY_KIND, async (entry) => {
    const paths = Array.isArray(entry.retryData)
      ? entry.retryData.filter((path): path is string => typeof path === 'string' && path.length > 0)
      : []
    if (!paths.length) return
    await startAgentEnrichRun(paths, deps)
  })
}

export function handleAgentProgressMessage(msg: unknown, deps: AgentRunDeps): boolean {
  if (!msg || typeof msg !== 'object') return false
  const record = msg as Record<string, unknown>
  if (record.type !== 'agent_progress') return false

  const skill = String(record.skill || SKILL_NAME)
  const taskId = activeTaskBySkill.get(skill)
  if (!taskId) return true
  const task = deps.tasks.items.find((item) => item.id === taskId)
  if (!task) {
    activeTaskBySkill.delete(skill)
    return true
  }
  const paths = pathsByTask.get(taskId) || []
  const rawStatus = String(record.status || '')
  const total = typeof record.total === 'number' && Number.isFinite(record.total) ? record.total : 0
  const processed = typeof record.processed === 'number' && Number.isFinite(record.processed) ? record.processed : 0
  const okCount = typeof record.success === 'number' ? record.success : undefined
  const skipCount = typeof record.skipped === 'number' ? record.skipped : undefined

  if (rawStatus === 'started') {
    deps.tasks.patch(taskId, {
      status: 'running',
      progress: 0,
      canCancel: true,
      canRetry: false,
      retryKind: undefined,
      retryData: undefined,
      actionLabel: undefined,
    })
    return true
  }

  if (rawStatus === 'processing') {
    const progress = total > 0 ? clampPercent((processed / total) * 100) : task.progress ?? null
    const cancelling = !task.canCancel
    const currentLabel = typeof record.current_path === 'string' ? basename(record.current_path) : task.currentLabel
    const patchValue: Parameters<TaskStore['patch']>[1] = {
      status: 'running',
      progress,
      currentLabel,
      canCancel: !cancelling,
      detail: cancelling ? task.detail : undefined,
      canRetry: false,
      retryKind: undefined,
      retryData: undefined,
      actionLabel: undefined,
    }
    if (okCount !== undefined || skipCount !== undefined) {
      patchValue.counters = { ok: okCount ?? 0, skip: skipCount }
    }
    deps.tasks.patch(taskId, patchValue)
    if (
      typeof record.current_path === 'string' &&
      record.updated_data &&
      typeof record.updated_data === 'object' &&
      Object.keys(record.updated_data as object).length > 0
    ) {
      const patchData = record.updated_data as Record<string, unknown>
      deps.queryClient.setQueriesData({ queryKey: ['loras', 'list'] }, (old) =>
        patchModelItemsInListCache(old, record.current_path as string, patchData),
      )
    }
    return true
  }

  if (rawStatus === 'completed' || rawStatus === 'cancelled' || rawStatus === 'error') {
    activeTaskBySkill.delete(skill)
    deps.tasks.unregisterCancelHandler(taskId)
    const summary = typeof record.summary === 'string' ? record.summary : ''
    const errText = typeof record.error === 'string' ? record.error : ''
    const errorsList = Array.isArray(record.errors) ? record.errors.map((e) => String(e)) : []
    const failCount = rawStatus === 'error' ? Math.max(1, errorsList.length) : errorsList.length
    const doneOk = okCount ?? 0

    if (rawStatus === 'cancelled') {
      deps.tasks.patch(taskId, {
        status: 'cancelled',
        canCancel: false,
        progress: total > 0 ? clampPercent((processed / total) * 100) : null,
        detail: summary || t('webui.fetchAll.cancelledInfo', {}),
        counters: { ok: doneOk, skip: skipCount, ...(failCount ? { fail: failCount } : {}) },
        ...retryFields(paths),
      })
      attachRetry(taskId, paths, deps)
      deps.toasts.info(summary || t('webui.agentEnrich.cancelledToast', {}))
    } else if (rawStatus === 'error' || (failCount > 0 && doneOk === 0)) {
      const reason = errText || errorsList[0] || summary || 'Agent error'
      deps.tasks.patch(taskId, {
        status: 'error',
        canCancel: false,
        errorText: reason,
        detail: summary || undefined,
        counters: { ok: doneOk, fail: failCount, skip: skipCount },
        ...retryFields(paths),
      })
      attachRetry(taskId, paths, deps)
      deps.toasts.error(t('toast.agent.enrichFailed', { error: reason }))
      if (/not configured/i.test(reason)) {
        useAgentEnrichStore().openSetup(paths)
      }
    } else {
      deps.tasks.patch(taskId, {
        status: 'completed',
        progress: 100,
        canCancel: false,
        detail: summary,
        counters: { ok: doneOk, fail: failCount, ...(skipCount !== undefined ? { skip: skipCount } : {}) },
        canRetry: false,
        retryKind: undefined,
        retryData: undefined,
        actionLabel: undefined,
      })
      const msgText = t('toast.agent.enrichComplete', { summary })
      // The completed card carries the summary; only partial failures escalate to a warning.
      if (failCount > 0) deps.toasts.warning(msgText)
    }
    void deps.queryClient.invalidateQueries({ queryKey: [deps.apiPrefix || 'loras'] })
    return true
  }

  return true
}

export async function startAgentEnrichRun(paths: string[], deps: AgentRunDeps): Promise<void> {
  const cleanPaths = [...new Set(paths.filter(Boolean))]
  if (!cleanPaths.length) return
  const taskId = `agent-enrich-${Date.now()}-${Math.floor(Math.random() * 10000)}`
  activeTaskBySkill.set(SKILL_NAME, taskId)
  pathsByTask.set(taskId, cleanPaths)
  deps.tasks.unregisterActionHandler(taskId)
  deps.tasks.upsert({
    id: taskId,
    kind: 'agent',
    title: t('loras.contextMenu.enrichHfAgent', {}),
    status: 'running',
    progress: 0,
    canCancel: true,
    createdAt: Date.now(),
  })

  deps.tasks.registerCancelHandler(taskId, async () => {
    try {
      await cancelAgentSkill(SKILL_NAME)
      deps.tasks.patch(taskId, {
        canCancel: false,
        detail: t('common.status.cancelling', {}),
      })
    } catch (error) {
      deps.tasks.patch(taskId, { canCancel: true })
      deps.toasts.error((error as Error)?.message || 'Failed to request cancellation')
    }
  })
  deps.tasks.registerRetryHandler(taskId, () => {
    void startAgentEnrichRun(cleanPaths, deps)
  })

  try {
    await executeAgentSkill(SKILL_NAME, cleanPaths)
  } catch (error) {
    if (activeTaskBySkill.get(SKILL_NAME) === taskId) {
      activeTaskBySkill.delete(SKILL_NAME)
    }
    deps.tasks.unregisterCancelHandler(taskId)
    if (error instanceof ApiError && error.status === 400 && /not configured/i.test(error.message)) {
      deps.tasks.remove(taskId, { force: true })
      useAgentEnrichStore().openSetup(cleanPaths)
      return
    }
    const message = (error as Error)?.message || 'Failed to start AI metadata enrichment'
    deps.tasks.patch(taskId, {
      status: 'error',
      canCancel: false,
      errorText: message,
      ...retryFields(cleanPaths),
    })
    attachRetry(taskId, cleanPaths, deps)
    deps.toasts.error(message)
  }
}

/** Orchestrate source filtering, fresh LLM config check, and either setup guide or run. */
export async function requestEnrichModels(
  models: LoraModel[],
  sources: ModelSourceInfo[] | undefined,
  uiSettings: AppSettings,
  setUiSettings: (next: AppSettings) => void,
  deps: AgentRunDeps,
): Promise<void> {
  const agentStore = useAgentEnrichStore()
  const eligiblePaths: string[] = []
  const skippedPaths: string[] = []
  for (const model of models) {
    const info = resolveEnrichSource(model, sources)
    if (info?.supportsEnrichment) eligiblePaths.push(model.file_path)
    else skippedPaths.push(model.file_path)
  }
  if (!eligiblePaths.length) {
    if (models.length) {
      const first = resolveEnrichSource(models[0], sources)
      if (!first) {
        deps.toasts.warning(
          t('toast.contextMenu.enrichNeedsSource', {}),
        )
      } else {
        deps.toasts.warning(
          t('toast.contextMenu.enrichUnsupportedSource', { source: first.label }),
        )
      }
    }
    return
  }

  if (skippedPaths.length) {
    deps.toasts.info(
      t('webui.agentEnrich.skippedSources', { count: skippedPaths.length }),
    )
  }

  let settings: AppSettings = uiSettings
  try {
    const fresh = await fetchSettings()
    if (fresh?.settings) {
      settings = fresh.settings
      setUiSettings(fresh.settings)
    }
  } catch {
    // Fall back to cached store settings when refresh fails.
  }

  if (!isLlmConfiguredSettings(settings)) {
    agentStore.openSetup(eligiblePaths)
    return
  }
  await startAgentEnrichRun(eligiblePaths, deps)
}
