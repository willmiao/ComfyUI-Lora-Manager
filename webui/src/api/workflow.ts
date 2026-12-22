import type { HttpClient } from './http'
import { http as defaultHttp, ApiError } from './http'
import type { AppSettings } from './types'

export interface WorkflowNode {
  id?: string | number
  type?: string | number
  title?: string
  mode?: number
  bgcolor?: string
  graph_name?: string
  graph_id?: string | null
  comfy_class?: string
  type_name?: string
  exclude_send?: boolean
  marker_role?: string
  capabilities?: { supports_lora?: boolean; [key: string]: unknown } | null
  [key: string]: unknown
}

export interface NodeReference {
  node_id: string | number
  graph_id: string | null
}

export interface LoraTargetNode {
  /** Registry object key */
  key: string
  /** Resolved reference for the send endpoints */
  ref: NodeReference
  id: string | number
  title: string
  graphName: string
  comfyClass: string
  bgcolor: string
  graph_id: string | null
}

export type WorkflowBridgeErrorKind = 'standalone' | 'empty' | 'failed'

export class WorkflowBridgeError extends Error {
  readonly kind: WorkflowBridgeErrorKind

  constructor(kind: WorkflowBridgeErrorKind, message: string) {
    super(message)
    this.name = 'WorkflowBridgeError'
    this.kind = kind
  }
}

interface WorkflowRegistryResponse {
  success?: boolean
  data?: ({ nodes?: Record<string, WorkflowNode> } | Record<string, WorkflowNode>) | null
  error?: string
  [key: string]: unknown
}

interface WorkflowSettingsExclusions {
  node_classes: string[]
  title_patterns: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bridgeErrorForMessage(message: string): WorkflowBridgeError {
  if (message === 'Standalone Mode Active') {
    return new WorkflowBridgeError('standalone', message)
  }
  if (message === 'Empty Registry' || message.includes('Empty Registry')) {
    return new WorkflowBridgeError('empty', message)
  }
  return new WorkflowBridgeError('failed', message || 'Failed to fetch workflow registry')
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && isRecord(error.body) && typeof error.body.error === 'string' && error.body.error) {
    return error.body.error
  }
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return fallback
}

function readExclusions(settings?: AppSettings): { node_classes: unknown[]; title_patterns: unknown[] } {
  const raw = settings?.send_to_workflow_exclusions
  const record = isRecord(raw) ? raw : undefined
  return {
    node_classes: Array.isArray(record?.node_classes) ? record.node_classes : [],
    title_patterns: Array.isArray(record?.title_patterns) ? record.title_patterns : [],
  }
}

export async function fetchWorkflowRegistry(
  client: HttpClient = defaultHttp,
): Promise<Record<string, WorkflowNode>> {
  let body: WorkflowRegistryResponse
  try {
    body = await client.get<WorkflowRegistryResponse>('/api/lm/get-registry')
  } catch (error) {
    if (error instanceof ApiError) {
      throw bridgeErrorForMessage(extractErrorMessage(error, error.message))
    }
    throw error
  }

  if (!body || body.success === false) {
    const message =
      body && typeof body.error === 'string' && body.error
        ? body.error
        : 'Failed to fetch workflow registry'
    throw bridgeErrorForMessage(message)
  }

  const data = body.data
  if (!isRecord(data)) return {}
  if ('nodes' in data) {
    return isRecord(data.nodes) ? (data.nodes as Record<string, WorkflowNode>) : {}
  }
  return data as Record<string, WorkflowNode>
}

export function isNodeEnabled(node: WorkflowNode): boolean {
  if (!node) return false
  return node.mode === undefined || node.mode === 0
}

export function isNodeExcludedFromSendTargets(node: WorkflowNode, settings?: AppSettings): boolean {
  if (!node) return false
  if (node.exclude_send === true) return true
  if (node.marker_role) return false

  const exclusions = readExclusions(settings)
  const nodeClass = node.comfy_class || node.type_name
  if (
    nodeClass &&
    exclusions.node_classes.some((entry) => typeof entry === 'string' && entry === nodeClass)
  ) {
    return true
  }

  const title = typeof node.title === 'string' ? node.title.toLowerCase() : ''
  return exclusions.title_patterns.some((pattern) => {
    if (typeof pattern !== 'string' || !pattern.trim()) return false
    return title.includes(pattern.trim().toLowerCase())
  })
}

export function resolveNodeReference(
  nodeKey: string,
  nodesMap?: Record<string, WorkflowNode>,
): NodeReference | null {
  if (!nodeKey) return null

  const fallbackNodeId = (): string | number => {
    const numericId = Number(nodeKey)
    return Number.isNaN(numericId) ? nodeKey : numericId
  }

  const directMatch = nodesMap?.[nodeKey]
  if (directMatch) {
    return {
      node_id: directMatch.id !== undefined ? directMatch.id : fallbackNodeId(),
      graph_id: directMatch.graph_id ?? null,
    }
  }

  if (typeof nodeKey === 'string' && nodeKey.includes(':')) {
    const [graphId, ...rest] = nodeKey.split(':')
    const nodeIdPart = rest.join(':')
    const numericNodeId = Number(nodeIdPart)
    return {
      node_id: Number.isNaN(numericNodeId) ? nodeIdPart : numericNodeId,
      graph_id: graphId || null,
    }
  }

  return { node_id: fallbackNodeId(), graph_id: null }
}

export function filterLoraTargetNodes(
  nodesMap: Record<string, WorkflowNode> | undefined,
  settings?: AppSettings,
): LoraTargetNode[] {
  if (!nodesMap || typeof nodesMap !== 'object') return []

  const entries: Array<{ target: LoraTargetNode; rawType: unknown }> = []
  for (const [key, node] of Object.entries(nodesMap)) {
    if (!node || typeof node !== 'object') continue
    if (!isNodeEnabled(node) || isNodeExcludedFromSendTargets(node, settings)) continue

    const supportsLora =
      node.capabilities &&
      typeof node.capabilities === 'object' &&
      node.capabilities.supports_lora === true
    const numericType = typeof node.type === 'number' && node.type > 0
    if (!supportsLora && !numericType) continue

    const ref =
      resolveNodeReference(key, nodesMap) ||
      ({ node_id: node.id ?? key, graph_id: node.graph_id ?? null } as NodeReference)
    if (!ref || ref.node_id === undefined || ref.node_id === null || ref.node_id === '') continue

    entries.push({
      rawType: node.type,
      target: {
        key,
        ref,
        id: node.id ?? key,
        title: String(node.title ?? node.comfy_class ?? node.type_name ?? key),
        graphName: node.graph_name || '',
        comfyClass: node.comfy_class || node.type_name || '',
        bgcolor: node.bgcolor || '#7EA5FF',
        graph_id: node.graph_id ?? null,
      },
    })
  }

  entries.sort((a, b) => {
    if (typeof a.rawType === 'number' && typeof b.rawType === 'number' && a.rawType !== b.rawType) {
      return a.rawType - b.rawType
    }
    const byTitle = a.target.title.localeCompare(b.target.title)
    if (byTitle !== 0) return byTitle
    const na = Number(a.target.id)
    const nb = Number(b.target.id)
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb
    const byId = String(a.target.id).localeCompare(String(b.target.id))
    if (byId !== 0) return byId
    return a.target.key.localeCompare(b.target.key)
  })

  return entries.map((entry) => entry.target)
}

export interface UpdateLoraCodeBody {
  lora_code: string
  mode: 'append' | 'replace'
  node_ids?: NodeReference[]
}

export async function updateLoraCode(
  body: UpdateLoraCodeBody,
  client: HttpClient = defaultHttp,
): Promise<{ success: boolean; [key: string]: unknown }> {
  const response = await client.post<{ success: boolean; error?: string; [key: string]: unknown }>(
    '/api/lm/update-lora-code',
    { body },
  )
  if (!response || response.success === false) {
    throw new Error(response?.error || 'Could not update LoRA in workflow')
  }
  return response
}

export async function sendLoraToNodes(
  keys: string[],
  nodesMap: Record<string, WorkflowNode> | undefined,
  loraSyntax: string,
  replaceMode: boolean,
  client: HttpClient = defaultHttp,
): Promise<{ success: boolean; [key: string]: unknown }> {
  const references = (keys || [])
    .map((key) => resolveNodeReference(key, nodesMap))
    .filter((ref): ref is NodeReference => ref !== null)

  const body: UpdateLoraCodeBody = {
    lora_code: loraSyntax,
    mode: replaceMode ? 'replace' : 'append',
  }
  if (references.length > 0) body.node_ids = references
  return updateLoraCode(body, client)
}

export async function addNodeClassExclusion(
  comfyClass: string,
  settings?: AppSettings,
  client: HttpClient = defaultHttp,
): Promise<WorkflowSettingsExclusions> {
  const existing = readExclusions(settings)
  const updated: WorkflowSettingsExclusions = {
    node_classes: existing.node_classes.filter((entry): entry is string => typeof entry === 'string'),
    title_patterns: existing.title_patterns.filter(
      (entry): entry is string => typeof entry === 'string',
    ),
  }
  if (!updated.node_classes.includes(comfyClass)) {
    updated.node_classes.push(comfyClass)
  }

  const response = await client.post<{ success?: boolean; error?: string }>('/api/lm/settings', {
    body: { send_to_workflow_exclusions: updated },
  })
  if (!response || response.success === false) {
    throw new Error(response?.error || 'Failed to update send-to-workflow exclusions')
  }
  return updated
}

export interface ImageSourceInput {
  url?: string
  path?: string
}

/** Classic image target rules (uiHelpers.js:1430-1495): marked targets win over auto targets. */
export function resolveImageSendTargetKeys(nodesMap: Record<string, WorkflowNode> | undefined): {
  keys: string[]
  error?: string
} {
  const nodes = nodesMap && typeof nodesMap === 'object' ? nodesMap : {}
  const isTargetable = (node: WorkflowNode): boolean => {
    if (!isNodeEnabled(node)) return false
    const cap = node.capabilities
    if (!cap || cap.has_image_widget !== true) return false
    const folder = cap['image_folder']
    if (folder && folder !== 'input') return false
    if (cap['image_widget_connected'] === true) return false
    return true
  }
  const entries = Object.entries(nodes)
  const markedEntries = entries.filter(([, node]) => node && node.marker_role === 'send_image_target')
  const markedImageEntries = markedEntries.filter(([, node]) => {
    const cap = node.capabilities
    return Boolean(cap && typeof cap === 'object' && cap.has_image_widget === true)
  })
  let keys: string[]
  if (markedImageEntries.length > 0) {
    const usableMarked = markedImageEntries.filter(([, node]) => isTargetable(node)).map(([k]) => k)
    if (!usableMarked.length) {
      return { keys: [], error: 'The node marked as image target cannot receive images (connected input or non-input folder).' }
    }
    keys = usableMarked
  } else {
    keys = entries
      .filter(([, node]) => isTargetable(node))
      .map(([k]) => k)
  }
  if (!keys.length) {
    return { keys: [], error: 'No compatible image targets in the workflow. Mark a Load Image node as Send Image Target in ComfyUI.' }
  }
  return { keys }
}

export async function sendImageToWorkflow(
  source: string | ImageSourceInput,
  nodeIds: NodeReference[],
  client: HttpClient = defaultHttp,
): Promise<{ success: boolean; [key: string]: unknown }> {
  const sourcePayload: ImageSourceInput =
    typeof source === 'string' ? (source.startsWith('/') && !source.startsWith('/example_images_static') && !source.startsWith('/api/') ? { path: source } : { url: source }) : source
  const response = await client.post<{ success: boolean; error?: string; [key: string]: unknown }>(
    '/api/lm/send-image-to-workflow',
    { body: { source: sourcePayload, node_ids: nodeIds } },
  )
  if (!response || response.success === false) {
    throw new Error(response?.error || 'Could not send image to workflow')
  }
  return response
}
