import type { AppSettings } from '@/api/types'
import {
  fetchWorkflowRegistry,
  filterLoraTargetNodes,
  resolveImageSendTargetKeys,
  resolveNodeReference,
  sendImageToWorkflow,
} from '@/api/workflow'
import type { LoraTargetNode, NodeReference } from '@/api/workflow'
import {
  executePreparedModelSend,
  filterEmbeddingPromptTargetNodes,
  type PreparedModelSend,
} from '@/features/library/modelCopySend'

/** Build a PreparedModelSend for recipe `<lora:...>` syntax sent to LoRA-capable prompt nodes. */
export async function prepareRecipeSyntaxSend(
  syntax: string,
  mode: 'append' | 'replace',
  settings: AppSettings,
): Promise<PreparedModelSend | null> {
  const text = syntax.trim()
  if (!text) return null
  const registry = await fetchWorkflowRegistry()
  const targets = filterLoraTargetNodes(registry, settings)
  if (!targets.length) return null
  return {
    mode,
    targets,
    actions: [{ kind: 'lora', mode, syntax: text, targets }],
  }
}

/** Build a PreparedModelSend for prompt/negative text appended to prompt target nodes. */
export async function prepareRecipePromptTextSend(text: string, settings: AppSettings): Promise<PreparedModelSend | null> {
  const trimmed = text.trim()
  if (!trimmed) return null
  const registry = await fetchWorkflowRegistry()
  const targets = filterEmbeddingPromptTargetNodes(registry, settings)
  if (!targets.length) return null
  return {
    mode: 'append',
    targets,
    actions: [{ kind: 'prompt-append', mode: 'append', text: trimmed, targets }],
  }
}

export async function runPreparedSend(prepared: PreparedModelSend, keys?: string[]) {
  return executePreparedModelSend(prepared, keys)
}

/** Resolve image-capable workflow nodes as LoraTargetNode-shaped selector items. */
export async function fetchImageSendTargets(): Promise<LoraTargetNode[]> {
  const registry = await fetchWorkflowRegistry()
  const resolved = resolveImageSendTargetKeys(registry)
  const keys = Array.isArray(resolved) ? resolved : resolved.keys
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

export async function sendRecipePreviewImage(imagePath: string, targets: LoraTargetNode[], keys?: string[]): Promise<boolean> {
  const chosen = keys ? targets.filter((item) => keys.includes(item.key)) : targets
  const refs: NodeReference[] = chosen.map((item) => item.ref).filter(Boolean)
  if (!refs.length) return false
  const source = imagePath.startsWith('/') && !imagePath.startsWith('/api/') ? { path: imagePath } : { url: imagePath }
  const res = await sendImageToWorkflow(source, refs)
  return !('partialFailure' in res && res.partialFailure)
}
