import { computed, reactive, ref } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { t } from '@/i18n'
import { runtime } from '@/runtime/adapter'
import { undoDeleteBatch } from '@/api/lora'
import {
  addNodeClassExclusion,
  fetchWorkflowRegistry,
  injectPromptTextToNodes,
  resolveNodeReference,
  resolvePromptSendTargetKeys,
  sendWidgetValueToNodes,
  type WorkflowNode,
} from '@/api/workflow'
import { buildNodeGenParamUpdates, extractSendableGenParams, resolveGenParamsSendTargetKeys } from '@/features/detail/genParams'
import { downloadWizardState } from '@/features/download/downloadUiState'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import {
  deleteRecipesByIds,
  fetchRecipeSyntax,
  rematchSingleRecipe,
  sendEmbeddedWorkflow,
  shareRecipeFile,
  updateRecipe,
} from './recipeApi'
import { isLoraDownloadableMissing, loraDownloadPageUrl } from './recipeFormat'
import {
  fetchImageSendTargets,
  prepareRecipeSyntaxSend,
  runPreparedSend,
  sendRecipePreviewImage,
} from './recipeSend'
import type { PreparedModelSend } from '@/features/library/modelCopySend'
import type { LoraTargetNode } from '@/api/workflow'
import type { RecipeSummary } from './recipeTypes'

export function useRecipeActions() {
  const toast = useToastStore()
  const ui = useUiStore()
  const queryClient = useQueryClient()

  const standalone = computed(() => Boolean(ui.settings.standalone_mode))
  const favoriteBusyIds = new Set<string>()
  const rematchBusyIds = new Set<string>()

  const moveState = reactive({
    open: false,
    ids: [] as string[],
  })

  const deleteState = reactive({
    open: false,
    ids: [] as string[],
    busy: false,
    error: '',
  })

  const nodeSelector = reactive({
    open: false,
    x: 0,
    y: 0,
    mode: 'append' as 'append' | 'replace',
    nodes: [] as LoraTargetNode[],
    actionLabel: '',
  })

  let pendingPrepared: PreparedModelSend | null = null
  let pendingIsPromptText = false
  let pendingImage: { path: string; targets: LoraTargetNode[] } | null = null
  let pendingPromptReplace: { text: string; targets: LoraTargetNode[] } | null = null
  let pendingGenParams: { params: Record<string, unknown>; nodesMap: Record<string, WorkflowNode> } | null = null

  const nodeSelectorItems = computed(() =>
    nodeSelector.nodes.map((node) => ({
      key: node.key,
      id: node.id,
      title: node.title,
      graphName: node.graphName,
      comfyClass: node.comfyClass,
      bgcolor: node.bgcolor,
      graph_id: node.graph_id ?? null,
    })),
  )

  function invalidateRecipes(): void {
    void queryClient.invalidateQueries({ queryKey: ['recipes'] })
  }

  function patchCachedRecipe(id: string, patch: Record<string, unknown>): void {
    queryClient.setQueriesData({ queryKey: ['recipes'] }, (old: unknown) => {
      if (!old || typeof old !== 'object') return old
      const record = old as Record<string, unknown>
      if (Array.isArray(record.pages)) {
        return {
          ...record,
          pages: (record.pages as Array<Record<string, unknown>>).map((page) => ({
            ...page,
            items: Array.isArray(page.items)
              ? page.items.map((item) =>
                  item && typeof item === 'object' && (item as { id?: string }).id === id
                    ? { ...(item as object), ...patch }
                    : item,
                )
              : page.items,
          })),
        }
      }
      if (record.id === id) return { ...record, ...patch }
      return old
    })
  }

  function anchorPos(event?: Event): { x: number; y: number } {
    if (event instanceof MouseEvent && (event.clientX || event.clientY)) return { x: event.clientX, y: event.clientY }
    if (event?.currentTarget instanceof HTMLElement) {
      const r = event.currentTarget.getBoundingClientRect()
      return { x: r.left, y: r.bottom + 6 }
    }
    return { x: Math.max(12, window.innerWidth / 2 - 160), y: Math.max(12, window.innerHeight / 2 - 120) }
  }

  async function toggleFavorite(recipe: Pick<RecipeSummary, 'id' | 'favorite'>): Promise<void> {
    if (favoriteBusyIds.has(recipe.id)) return
    favoriteBusyIds.add(recipe.id)
    const next = !recipe.favorite
    patchCachedRecipe(recipe.id, { favorite: next })
    try {
      await updateRecipe(recipe.id, { favorite: next })
    } catch (error) {
      patchCachedRecipe(recipe.id, { favorite: !next })
      toast.error((error as Error)?.message || '')
    } finally {
      favoriteBusyIds.delete(recipe.id)
    }
  }

  async function copySyntax(id: string, index?: number): Promise<void> {
    try {
      const syntax = await fetchRecipeSyntax(id, index)
      await navigator.clipboard.writeText(syntax)
      toast.success(index !== undefined ? t('webui.recipes.loraSyntaxCopied', {}) : t('webui.recipes.syntaxCopied', {}))
    } catch {
      toast.error(t('webui.recipes.copyFailed', {}))
    }
  }

  async function executeSyntaxSend(syntax: string, mode: 'append' | 'replace', event?: Event): Promise<void> {
    try {
      const prepared = await prepareRecipeSyntaxSend(syntax, mode, ui.settings)
      if (!prepared) {
        toast.warning(t('uiHelpers.workflow.noMatchingNodes', {}))
        return
      }
      if (prepared.targets.length === 1) {
        const res = await runPreparedSend(prepared)
        if (res.ok) toast.success(t('uiHelpers.workflow.modelUpdated', {}))
        else toast.error(t('uiHelpers.workflow.modelFailed', {}))
        return
      }
      pendingPrepared = prepared
      pendingIsPromptText = false
      pendingImage = null
      pendingPromptReplace = null
      pendingGenParams = null
      const pos = anchorPos(event)
      nodeSelector.x = pos.x
      nodeSelector.y = pos.y
      nodeSelector.mode = mode
      nodeSelector.actionLabel = ''
      nodeSelector.nodes = prepared.targets
      nodeSelector.open = true
    } catch (error) {
      toast.error((error as Error)?.message || t('uiHelpers.workflow.communicationFailed', {}))
    }
  }

  async function sendRecipeSyntax(id: string, mode: 'append' | 'replace' = 'append', event?: Event): Promise<void> {
    try {
      const syntax = await fetchRecipeSyntax(id)
      await executeSyntaxSend(syntax, mode, event)
    } catch (error) {
      toast.warning((error as Error)?.message || t('recipes.contextMenu.sendRecipe.failed', {}))
    }
  }

  async function sendSingleLoraToken(id: string, index: number): Promise<void> {
    try {
      const token = await fetchRecipeSyntax(id, index)
      await executeSyntaxSend(token, 'append')
    } catch (error) {
      toast.error((error as Error)?.message || t('webui.recipes.copyFailed', {}))
    }
  }

  function toTargetNodesForKeys(keys: string[], registry: Record<string, WorkflowNode>): LoraTargetNode[] {
    const out: LoraTargetNode[] = []
    for (const key of keys) {
      const node = registry[key]
      if (!node) continue
      const ref = resolveNodeReference(key, registry) || { node_id: node.id ?? key, graph_id: node.graph_id ?? null }
      out.push({
        key,
        ref,
        id: node.id ?? key,
        title: String(node.title || node.comfy_class || key),
        graphName: node.graph_name || '',
        comfyClass: node.comfy_class || node.type_name || '',
        bgcolor: node.bgcolor || '#7EA5FF',
        graph_id: node.graph_id ?? null,
      })
    }
    return out
  }

  async function performPromptReplaceSend(text: string, targets: LoraTargetNode[], keys?: string[]): Promise<void> {
    const chosen = keys ? targets.filter((item) => keys.includes(item.key)) : targets
    const refs = chosen.map((item) => item.ref).filter(Boolean)
    if (!refs.length || !text.trim()) {
      toast.error(t('uiHelpers.workflow.promptFailed', {}))
      return
    }
    try {
      const result = await injectPromptTextToNodes(text, refs, 'replace')
      if (result.partialFailure) {
        toast.warning(t('webui.detail.workflowPartialSend', { sent: result.succeededCount ?? 0, failed: result.failedCount ?? 0 }))
      } else if (result.success === false) {
        toast.error(result.error || t('uiHelpers.workflow.promptFailed', {}))
      } else {
        toast.success(t('uiHelpers.workflow.promptSent', {}))
      }
    } catch (error) {
      toast.error((error as Error)?.message || t('uiHelpers.workflow.promptFailed', {}))
    }
  }

  async function performGenParamsSend(
    params: Record<string, unknown>,
    nodesMap: Record<string, WorkflowNode>,
    keys: string[],
  ): Promise<void> {
    let sentCount = 0
    let failedCount = 0
    for (const key of keys) {
      const node = nodesMap[key]
      if (!node) continue
      const updates = buildNodeGenParamUpdates(node, params)
      const ref = resolveNodeReference(key, nodesMap)
      if (!updates.length || !ref) {
        failedCount++
        continue
      }
      for (const update of updates) {
        try {
          await sendWidgetValueToNodes(update.widgetName, update.value, [ref])
          sentCount++
        } catch {
          failedCount++
        }
      }
    }
    if (sentCount > 0 && failedCount === 0) {
      toast.success(t('webui.detail.genParamsSent', {}))
    } else if (sentCount > 0) {
      toast.warning(t('webui.detail.genParamsPartial', { sent: sentCount, failed: failedCount }))
    } else {
      toast.error(t('webui.detail.genParamsSendFailed', {}))
    }
  }

  /** Send recipe generation params (steps/cfg/sampler/seed) to workflow nodes marked Send Gen Params Target. */
  async function sendGenParams(rawParams: RecipeSummary['gen_params'], event?: Event): Promise<void> {
    if (standalone.value) {
      toast.warning(t('webui.workflow.unavailableStandalone', {}))
      return
    }
    const params = extractSendableGenParams({ raw: (rawParams || {}) as Record<string, unknown> })
    if (!Object.keys(params).length) {
      toast.warning(t('webui.detail.noSendableGenParams', {}))
      return
    }
    try {
      const nodesMap = (await fetchWorkflowRegistry()) || {}
      const resolved = resolveGenParamsSendTargetKeys(nodesMap)
      if (resolved.error || !resolved.keys.length) {
        toast.warning(resolved.error || t('uiHelpers.workflow.noGenParamsTargets', {}))
        return
      }
      if (resolved.keys.length === 1) {
        await performGenParamsSend(params, nodesMap, resolved.keys)
        return
      }
      const targets = toTargetNodesForKeys(resolved.keys, nodesMap)
      if (!targets.length) {
        toast.warning(t('uiHelpers.workflow.noGenParamsTargets', {}))
        return
      }
      pendingGenParams = { params, nodesMap }
      pendingPromptReplace = null
      pendingImage = null
      pendingPrepared = null
      pendingIsPromptText = false
      const pos = anchorPos(event)
      nodeSelector.x = pos.x
      nodeSelector.y = pos.y
      nodeSelector.mode = 'replace'
      nodeSelector.nodes = targets
      nodeSelector.actionLabel = t('webui.detail.sendParamsToWorkflow', {})
      nodeSelector.open = true
    } catch (error) {
      toast.error((error as Error)?.message || t('webui.detail.genParamsSendFailed', {}))
    }
  }

  /** Send positive/negative prompt text directly to ComfyUI workflow text nodes (same pipeline as ModelDetail). */
  async function sendPromptText(text: string, negative = false, event?: Event): Promise<void> {
    if (standalone.value) {
      toast.warning(t('webui.workflow.unavailableStandalone', {}))
      return
    }
    const clean = text.trim()
    if (!clean) {
      toast.warning(t('toast.recipes.noPromptToSend', {}))
      return
    }
    try {
      const registry = (await fetchWorkflowRegistry()) || {}
      const resolved = resolvePromptSendTargetKeys(registry, { negative, settings: ui.settings })
      if (resolved.error || !resolved.keys.length) {
        toast.warning(resolved.error || t('uiHelpers.workflow.noPromptTargets', {}))
        return
      }
      const targets = toTargetNodesForKeys(resolved.keys, registry)
      if (!targets.length) {
        toast.warning(t('uiHelpers.workflow.noPromptTargets', {}))
        return
      }
      if (targets.length === 1) {
        await performPromptReplaceSend(clean, targets)
        return
      }
      pendingPromptReplace = { text: clean, targets }
      pendingGenParams = null
      pendingImage = null
      pendingPrepared = null
      pendingIsPromptText = false
      const pos = anchorPos(event)
      nodeSelector.x = pos.x
      nodeSelector.y = pos.y
      nodeSelector.mode = 'replace'
      nodeSelector.nodes = targets
      nodeSelector.actionLabel = negative
        ? t('webui.detail.sendNegativePromptToWorkflow', {})
        : t('webui.detail.sendPromptToWorkflow', {})
      nodeSelector.open = true
    } catch (error) {
      toast.error((error as Error)?.message || t('uiHelpers.workflow.communicationFailed', {}))
    }
  }

  async function sendImage(recipe: Pick<RecipeSummary, 'file_path' | 'file_url'>): Promise<void> {
    const src = recipe.file_path || recipe.file_url || ''
    if (!src) return
    try {
      const targets = await fetchImageSendTargets()
      if (!targets.length) {
        toast.warning(t('uiHelpers.workflow.noPromptTargets', {}))
        return
      }
      if (targets.length === 1) {
        const ok = await sendRecipePreviewImage(src, targets)
        if (ok) toast.success(t('webui.recipes.imageSent', {}))
        else toast.error(t('webui.recipes.imageSendFailed', {}))
        return
      }
      pendingImage = { path: src, targets }
      pendingPrepared = null
      pendingPromptReplace = null
      pendingGenParams = null
      nodeSelector.nodes = targets
      nodeSelector.mode = 'replace'
      nodeSelector.actionLabel = ''
      nodeSelector.x = Math.max(12, window.innerWidth / 2 - 160)
      nodeSelector.y = Math.max(12, window.innerHeight / 2 - 120)
      nodeSelector.open = true
    } catch (error) {
      toast.error((error as Error)?.message || t('webui.recipes.imageSendFailed', {}))
    }
  }

  async function onNodeSelectorSelect(keys: string[]): Promise<void> {
    nodeSelector.open = false
    if (pendingGenParams) {
      const job = pendingGenParams
      pendingGenParams = null
      if (keys.length) await performGenParamsSend(job.params, job.nodesMap, keys)
      return
    }
    if (pendingPromptReplace) {
      const job = pendingPromptReplace
      pendingPromptReplace = null
      await performPromptReplaceSend(job.text, job.targets, keys)
      return
    }
    if (pendingImage) {
      const job = pendingImage
      pendingImage = null
      try {
        const ok = await sendRecipePreviewImage(job.path, job.targets, keys)
        if (ok) toast.success(t('webui.recipes.imageSent', {}))
        else toast.error(t('webui.recipes.imageSendFailed', {}))
      } catch (error) {
        toast.error((error as Error)?.message || t('webui.recipes.imageSendFailed', {}))
      }
      return
    }
    if (!pendingPrepared) return
    const prepared = pendingPrepared
    const isText = pendingIsPromptText
    pendingPrepared = null
    try {
      const res = await runPreparedSend(prepared, keys)
      if (res.ok) toast.success(t(isText ? 'webui.detail.genParamsSent' : 'uiHelpers.workflow.modelUpdated', {}))
      else toast.error(t(isText ? 'webui.detail.genParamsSendFailed' : 'uiHelpers.workflow.modelFailed', {}))
    } catch (error) {
      toast.error((error as Error)?.message || t('uiHelpers.workflow.communicationFailed', {}))
    }
  }

  async function onNodeExclude(comfyClass: string): Promise<void> {
    if (!comfyClass) return
    try {
      const updated = await addNodeClassExclusion(comfyClass, ui.settings)
      ui.settings.send_to_workflow_exclusions = updated
      nodeSelector.nodes = nodeSelector.nodes.filter((node) => node.comfyClass !== comfyClass)
      toast.success(t('uiHelpers.workflow.nodeTypeExcluded', { type: comfyClass }))
      if (!nodeSelector.nodes.length) nodeSelector.open = false
    } catch (error) {
      toast.error((error as Error)?.message || t('webui.recipes.copyFailed', {}))
    }
  }

  async function shareRecipe(id: string): Promise<void> {
    try {
      const info = await shareRecipeFile(id)
      const anchor = document.createElement('a')
      anchor.href = runtime.url(info.download_url)
      if (info.filename) anchor.download = info.filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } catch (error) {
      toast.error((error as Error)?.message || t('webui.recipes.copyFailed', {}))
    }
  }

  async function rematchOne(recipe: RecipeSummary): Promise<void> {
    if (rematchBusyIds.has(recipe.id)) return
    rematchBusyIds.add(recipe.id)
    try {
      await rematchSingleRecipe(recipe.id)
      toast.success(t('webui.recipes.rematchDone', {}))
      invalidateRecipes()
    } catch (error) {
      toast.error(t('webui.recipes.rematchFailed', { message: (error as Error)?.message || '' }))
    } finally {
      rematchBusyIds.delete(recipe.id)
    }
  }

  function openDownloadMissingForRecipe(recipe: Pick<RecipeSummary, 'loras'>): void {
    const urls = (recipe.loras || [])
      .filter((l) => l && isLoraDownloadableMissing(l))
      .map((l) => loraDownloadPageUrl(l))
      .filter(Boolean)
    if (!urls.length) {
      toast.info(t('recipes.contextMenu.downloadMissing.noMissingLoras', {}))
      return
    }
    downloadWizardState.openMultiVersions(urls)
  }

  function downloadSingleLora(lora: RecipeSummary['loras'][number]): void {
    const url = loraDownloadPageUrl(lora)
    if (!url) {
      toast.info(t('recipes.contextMenu.downloadMissing.noMissingLoras', {}))
      return
    }
    downloadWizardState.openForVersion(url, '', 'review')
  }

  async function loadWorkflowToComfy(recipeId: string): Promise<void> {
    if (standalone.value) {
      toast.warning(t('webui.recipes.standaloneDisabledTip', {}))
      return
    }
    try {
      await sendEmbeddedWorkflow(recipeId)
      toast.success(t('webui.recipes.workflowLoaded', {}))
    } catch (error) {
      toast.error(t('webui.recipes.workflowLoadFailed', { message: (error as Error)?.message || '' }))
    }
  }

  function openMove(ids: string[]): void {
    const clean = ids.filter(Boolean)
    if (!clean.length) return
    moveState.ids = clean
    moveState.open = true
  }

  function onMoveDone(count: number): void {
    invalidateRecipes()
    toast.success(
      count === 1
        ? t('webui.recipes.moveSuccessOne', { count: 1 })
        : t('webui.recipes.moveSuccessMany', { count }),
    )
  }

  function openDelete(ids: string[]): void {
    const clean = ids.filter(Boolean)
    if (!clean.length) return
    deleteState.ids = clean
    deleteState.error = ''
    deleteState.open = true
  }

  async function confirmDelete(onDeleted?: (ids: string[]) => void): Promise<void> {
    const ids = [...deleteState.ids]
    if (!ids.length || deleteState.busy) return
    deleteState.busy = true
    deleteState.error = ''
    try {
      const res = await deleteRecipesByIds(ids)
      const deletedCount = Number(res.total_deleted ?? ids.length)
      deleteState.open = false
      invalidateRecipes()
      onDeleted?.(ids)

      const batchIds: string[] = []
      if (typeof res.batch_id === 'string' && res.batch_id) batchIds.push(res.batch_id)
      if (Array.isArray(res.batch_ids)) {
        for (const id of res.batch_ids) if (id && !batchIds.includes(id)) batchIds.push(id)
      }

      const message = deletedCount === 1
        ? t('webui.recipes.deletedOneToast', { count: 1 })
        : t('webui.recipes.deletedManyToast', { count: deletedCount })

      if (batchIds.length) {
        toast.info(message, {
          duration: 20000,
          actionLabel: t('toast.undo.action', {}),
          onAction: async () => {
            try {
              for (const batchId of batchIds) await undoDeleteBatch(batchId)
              invalidateRecipes()
              toast.success(t('toast.undo.restored', {}))
            } catch (error) {
              toast.error(t('toast.undo.failed', { error: (error as Error)?.message || '' }))
            }
          },
        })
      } else {
        toast.success(message)
      }
    } catch (error) {
      deleteState.error = (error as Error)?.message || String(error)
    } finally {
      deleteState.busy = false
    }
  }

  return {
    standalone,
    moveState,
    deleteState,
    nodeSelector,
    nodeSelectorItems,
    invalidateRecipes,
    toggleFavorite,
    copySyntax,
    sendRecipeSyntax,
    sendSingleLoraToken,
    sendPromptText,
    sendGenParams,
    sendImage,
    onNodeSelectorSelect,
    onNodeExclude,
    shareRecipe,
    rematchOne,
    openDownloadMissingForRecipe,
    downloadSingleLora,
    loadWorkflowToComfy,
    openMove,
    onMoveDone,
    openDelete,
    confirmDelete,
  }
}
