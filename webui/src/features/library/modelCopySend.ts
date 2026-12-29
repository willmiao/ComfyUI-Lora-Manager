import type { AppSettings, LoraModel } from '@/api/types'
import type { ModelApi } from '@/api/modelApi'
import {
  fetchWorkflowRegistry,
  filterLoraTargetNodes,
  injectPromptTextToNodes,
  isNodeEnabled,
  isNodeExcludedFromSendTargets,
  resolveNodeReference,
  resolvePromptSendTargetKeys,
  sendWidgetValueToNodes,
  updateLoraCode,
  type LoraTargetNode,
  type NodeReference,
  type WorkflowNode,
} from '@/api/workflow'
import { getWidgetNames } from '@/features/detail/genParams'
import { loraPath } from '@/lib/model'
import { isAbsoluteFsPath } from '@/lib/path'
import { buildLoraCopyText, buildLoraSyntax } from '@/lib/syntax'
import type { CardSendKind, ModelLibraryProfile } from './modelLibraryProfile'

const WEIGHT_EXT_RE = /\.(safetensors|ckpt|pt|bin|gguf|sft)$/i

/** Strip only a known model-weight extension (keeps dots in version stems like `foo.v2`). */
export function stripModelWeightExtension(fileName: string): string {
  return (fileName || '').replace(WEIGHT_EXT_RE, '')
}

/** ComfyUI prompt code for an embedding: `embedding:<folder>/<stem>`. */
export function buildEmbeddingCode(model: Pick<LoraModel, 'folder' | 'file_name'>): string {
  const folder = String(model.folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const stem = stripModelWeightExtension(model.file_name || '')
  return folder ? `embedding:${folder}/${stem}` : `embedding:${stem}`
}

export function checkpointWidgetName(model: Pick<LoraModel, 'sub_type'>): 'ckpt_name' | 'unet_name' {
  return String(model.sub_type || 'checkpoint').toLowerCase() === 'diffusion_model'
    ? 'unet_name'
    : 'ckpt_name'
}

export function copyLabelForModel(
  model: Pick<LoraModel, 'sub_type'>,
  sendKind: CardSendKind,
): { key: string; fallback: string } {
  if (sendKind === 'model-widget') {
    return { key: 'modelCard.actions.copyCheckpointName', fallback: 'Copy checkpoint name' }
  }
  if (sendKind === 'prompt-append') {
    return { key: 'modelCard.actions.copyEmbeddingName', fallback: 'Copy embedding syntax' }
  }
  return { key: 'modelCard.actions.copyLoRASyntax', fallback: 'Copy LoRA Syntax' }
}

export function sendLabelForKind(sendKind: CardSendKind): { key: string; fallback: string } {
  if (sendKind === 'model-widget') {
    return { key: 'modelCard.actions.sendCheckpointToWorkflow', fallback: 'Send to ComfyUI' }
  }
  if (sendKind === 'prompt-append') {
    return { key: 'modelCard.actions.sendEmbeddingToWorkflow', fallback: 'Send to ComfyUI' }
  }
  return {
    key: 'modelCard.actions.sendToWorkflow',
    fallback: 'Send to ComfyUI (Click: Append, Shift+Click: Replace)',
  }
}

export interface ModelCopyPayload {
  text: string
  messageKey: string
  fallbackMessage: string
}

/** Copy payload for card copy button / Copy menu item across model libraries. */
export function buildModelCopyPayload(
  model: LoraModel,
  profile: ModelLibraryProfile,
  settings?: AppSettings,
): ModelCopyPayload {
  if (profile.sendKind === 'model-widget') {
    return {
      text: model.file_name || '',
      messageKey: 'modelCard.actions.checkpointNameCopied',
      fallbackMessage: 'Checkpoint name copied',
    }
  }
  if (profile.sendKind === 'prompt-append') {
    return {
      text: buildEmbeddingCode(model),
      messageKey: 'modelCard.actions.embeddingNameCopied',
      fallbackMessage: 'Embedding syntax copied',
    }
  }
  return buildLoraCopyText(model, settings)
}

function toTargetNode(key: string, node: WorkflowNode, nodesMap: Record<string, WorkflowNode>): LoraTargetNode {
  const ref = resolveNodeReference(key, nodesMap) || {
    node_id: node.id ?? key,
    graph_id: node.graph_id ?? null,
  }
  return {
    key,
    ref,
    id: node.id ?? key,
    title: String(node.title ?? node.comfy_class ?? node.type_name ?? key),
    graphName: node.graph_name || '',
    comfyClass: node.comfy_class || node.type_name || '',
    bgcolor: node.bgcolor || '#7EA5FF',
    graph_id: node.graph_id ?? null,
  }
}

/** Enabled nodes carrying `widgetName` (checkpoint `ckpt_name` / diffusion `unet_name`). */
export function filterWidgetTargetNodes(
  nodesMap: Record<string, WorkflowNode> | undefined,
  widgetName: string,
  settings?: AppSettings,
): LoraTargetNode[] {
  if (!nodesMap || typeof nodesMap !== 'object') return []
  const out: LoraTargetNode[] = []
  for (const [key, node] of Object.entries(nodesMap)) {
    if (!node || typeof node !== 'object') continue
    if (!isNodeEnabled(node) || isNodeExcludedFromSendTargets(node, settings)) continue
    const names = getWidgetNames(node)
    if (!names.includes(widgetName)) continue
    const target = toTargetNode(key, node, nodesMap)
    if (target.ref && target.ref.node_id !== undefined && target.ref.node_id !== null && target.ref.node_id !== '') {
      out.push(target)
    }
  }
  return out
}

/** Eligible prompt target nodes for embedding prompt-append. */
export function filterEmbeddingPromptTargetNodes(
  nodesMap: Record<string, WorkflowNode> | undefined,
  settings?: AppSettings,
): LoraTargetNode[] {
  if (!nodesMap || typeof nodesMap !== 'object') return []
  const { keys } = resolvePromptSendTargetKeys(nodesMap, { settings })
  const out: LoraTargetNode[] = []
  for (const key of keys) {
    const node = nodesMap[key]
    if (node) out.push(toTargetNode(key, node, nodesMap))
  }
  return out
}

/** Classic `ensureRelativeModelPath`: resolve ComfyUI-relative path (with extension) via `/relative-paths`. */
export async function resolveComfyRelativeModelPath(
  modelApi: ModelApi,
  filePath: string,
): Promise<string> {
  if (!filePath || !isAbsoluteFsPath(filePath)) return filePath
  const fileName = filePath.split(/[/\\]/).pop() || ''
  if (!fileName) return filePath
  const searchTerm = fileName.replace(WEIGHT_EXT_RE, '')
  try {
    const relativePaths = await modelApi.relativePaths(searchTerm, 10)
    if (!relativePaths.length) return filePath
    return relativePaths.find((p) => p.endsWith(fileName)) || relativePaths[0] || filePath
  } catch {
    return filePath
  }
}

export interface ModelSendAction {
  kind: CardSendKind
  mode: 'append' | 'replace'
  syntax?: string
  widgetName?: string
  widgetValue?: string
  text?: string
  targets: LoraTargetNode[]
}

export interface PreparedModelSend {
  mode: 'append' | 'replace'
  targets: LoraTargetNode[]
  actions: ModelSendAction[]
}

function dedupeTargets(groups: LoraTargetNode[][]): LoraTargetNode[] {
  const seen = new Set<string>()
  const out: LoraTargetNode[] = []
  for (const group of groups) {
    for (const item of group) {
      if (seen.has(item.key)) continue
      seen.add(item.key)
      out.push(item)
    }
  }
  return out
}

/** Build target nodes and per-action payloads for non-LoRA model sends (and generic reuse). */
export async function prepareModelSend(
  models: LoraModel[],
  profile: ModelLibraryProfile,
  settings: AppSettings,
  modelApi: ModelApi,
  options?: { mode?: 'append' | 'replace'; registry?: Record<string, WorkflowNode> },
): Promise<PreparedModelSend | null> {
  if (!models.length) return null
  const registry = options?.registry ?? (await fetchWorkflowRegistry())

  if (profile.sendKind === 'model-widget') {
    // ckpt_name / unet_name are single-value widgets: send the primary model's path.
    const primary = models[0]!
    const widgetName = checkpointWidgetName(primary)
    const widgetValue = await resolveComfyRelativeModelPath(modelApi, primary.file_path)
    const targets = filterWidgetTargetNodes(registry, widgetName, settings)
    if (!targets.length) return null
    return {
      mode: 'replace',
      targets,
      actions: [{ kind: 'model-widget', mode: 'replace', widgetName, widgetValue, targets }],
    }
  }

  if (profile.sendKind === 'prompt-append') {
    const text = models.map((m) => buildEmbeddingCode(m)).filter(Boolean).join(', ')
    const targets = filterEmbeddingPromptTargetNodes(registry, settings)
    if (!targets.length || !text) return null
    return {
      mode: 'append',
      targets,
      actions: [{ kind: 'prompt-append', mode: 'append', text, targets }],
    }
  }

  const mode = options?.mode ?? 'append'
  const syntax = models.map((m) => buildLoraSyntax(m, settings)).join(', ')
  const targets = filterLoraTargetNodes(registry, settings)
  if (!targets.length) return null
  return {
    mode,
    targets,
    actions: [{ kind: 'lora', mode, syntax, targets }],
  }
}

/** Execute a prepared model send to all target refs or a subset selected in NodeSelector. */
export async function executePreparedModelSend(
  prepared: PreparedModelSend,
  keys?: string[],
): Promise<{ ok: boolean; partial: boolean; failedCount: number }> {
  let succeeded = 0
  let failed = 0
  for (const action of prepared.actions) {
    const chosen = keys
      ? action.targets.filter((candidate) => keys.includes(candidate.key))
      : action.targets
    const refs: NodeReference[] = chosen
      .map((candidate) => candidate.ref)
      .filter((ref): ref is NodeReference => Boolean(ref && ref.node_id !== undefined && ref.node_id !== null))
    if (!refs.length) {
      failed++
      continue
    }
    try {
      if (action.kind === 'model-widget') {
        const res = await sendWidgetValueToNodes(action.widgetName!, action.widgetValue!, refs)
        if (res.partialFailure) {
          failed++
          succeeded++
        } else {
          succeeded++
        }
      } else if (action.kind === 'prompt-append') {
        const res = await injectPromptTextToNodes(action.text!, refs, 'append')
        if (res.partialFailure) {
          failed++
          succeeded++
        } else {
          succeeded++
        }
      } else {
        await updateLoraCode({ lora_code: action.syntax || '', mode: action.mode, node_ids: refs })
        succeeded++
      }
    } catch {
      failed++
    }
  }
  return {
    ok: succeeded > 0 && failed === 0,
    partial: succeeded > 0 && failed > 0,
    failedCount: failed,
  }
}

/** Relative name helper used by detail file-name displays without trailing extension. */
export function modelRelativeStem(model: Pick<LoraModel, 'folder' | 'file_name'>): string {
  return loraPath(model).replace(WEIGHT_EXT_RE, '')
}
