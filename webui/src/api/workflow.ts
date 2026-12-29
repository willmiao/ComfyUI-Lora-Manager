import type { HttpClient } from './http'
import { http as defaultHttp, ApiError } from './http'
import type { AppSettings } from './types'
import { isAbsoluteFsPath } from '@/lib/path'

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

/**
 * Distinguish local filesystem path strings from LM image URLs or remote URLs.
 * Windows absolute paths (`C:/...`, `C:\...`, `\\server\...`) must go as `{ path }`,
 * while LM-served URL paths (`/api/...`, `/example_images_static/...`) stay `{ url }`
 * so the backend's local-URL resolver handles them.
 */
export function resolveImageSourceInput(source: string | ImageSourceInput): ImageSourceInput {
  if (typeof source !== 'string') return source
  const isLmUrl = source.startsWith('/example_images_static') || source.startsWith('/api/')
  return isAbsoluteFsPath(source) && !isLmUrl ? { path: source } : { url: source }
}

/**
 * Classic image target rules (uiHelpers.js:1430-1505): marked targets win over
 * auto targets. Markers on non-image-capable nodes are ignored (with
 * `markerIgnored` + `warning`) when falling back to auto targets.
 */
export function resolveImageSendTargetKeys(nodesMap: Record<string, WorkflowNode> | undefined): {
  keys: string[]
  error?: string
  markerIgnored?: boolean
  warning?: string
  warningTitle?: string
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
  const markedNonImageEntries = markedEntries.filter(([, node]) => {
    const cap = node.capabilities
    return !(cap && typeof cap === 'object' && cap.has_image_widget === true)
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
  // Classic warns on imageMarkerIgnored only when auto fallback found targets.
  if (markedImageEntries.length === 0 && markedNonImageEntries.length > 0) {
    const [firstKey, ignoredNode] = markedNonImageEntries[0]
    const trimmedTitle = typeof ignoredNode.title === 'string' ? ignoredNode.title.trim() : ''
    const title =
      trimmedTitle ||
      (ignoredNode.comfy_class as string) ||
      (ignoredNode.type_name as string) ||
      String(ignoredNode.id ?? firstKey)
    return {
      keys,
      markerIgnored: true,
      warningTitle: title,
      warning: `Ignored the Send Image Target marker on "${title}": the node has no image input. Sending to another image node instead.`,
    }
  }
  return { keys }
}

export interface NodeSendSummaryFields {
  partialFailure?: boolean
  succeededCount?: number
  failedCount?: number
  firstError?: string
}

/**
 * Backend `/api/lm/update-node-widget` and `/api/lm/send-image-to-workflow` return
 * top-level `success: true` after the loop even when some/all node updates failed,
 * carrying per-node outcomes in `results[]`. Throw when every node failed, and
 * annotate `partialFailure` when only a subset failed.
 */
function applyNodeResultsSummary<T extends Record<string, unknown>>(
  response: T,
  fallbackError: string,
): T & NodeSendSummaryFields {
  const results = (response as { results?: unknown }).results
  if (!Array.isArray(results) || results.length === 0) return response as T & NodeSendSummaryFields
  const isFailed = (item: unknown): boolean =>
    !item || typeof item !== 'object' || (item as { success?: unknown }).success === false
  const failed = results.filter(isFailed)
  const firstError =
    failed
      .map((item) =>
        item && typeof item === 'object' && typeof (item as { error?: unknown }).error === 'string'
          ? ((item as { error?: string }).error as string)
          : '',
      )
      .find((text) => Boolean(text)) || ''
  const failedCount = failed.length
  const succeededCount = results.length - failedCount
  if (failedCount > 0 && succeededCount === 0) {
    throw new Error(firstError || fallbackError)
  }
  if (failedCount > 0) {
    return { ...response, partialFailure: true, succeededCount, failedCount, firstError }
  }
  return { ...response, succeededCount, failedCount: 0 }
}

export async function sendImageToWorkflow(
  source: string | ImageSourceInput,
  nodeIds: NodeReference[],
  client: HttpClient = defaultHttp,
): Promise<{ success: boolean; [key: string]: unknown } & NodeSendSummaryFields> {
  const sourcePayload: ImageSourceInput = resolveImageSourceInput(source)
  const response = await client.post<{ success: boolean; error?: string; [key: string]: unknown }>(
    '/api/lm/send-image-to-workflow',
    { body: { source: sourcePayload, node_ids: nodeIds } },
  )
  if (!response || response.success === false) {
    throw new Error(response?.error || 'Could not send image to workflow')
  }
  return applyNodeResultsSummary(response, 'Could not send image to workflow')
}

/**
 * Classic `stripLoraTags` (uiHelpers.js:716): strips `<lora:...>` tags (raw or
 * HTML-escaped) and tidies residual commas and whitespace.
 */
export function stripLoraTags(text: string): string {
  if (typeof text !== 'string') return ''
  return text
    .replace(/<lora:[^>]*>/gi, '')
    .replace(/&lt;lora:[^&]*&gt;/gi, '')
    .replace(/,(\s*,)+/g, ',')
    .replace(/^,\s*/, '')
    .replace(/,\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export interface PromptSendTargetResolution {
  /** Marked prompt targets when present, otherwise all eligible text nodes. */
  keys: string[]
  /** All eligible text-capable nodes (including marked ones). */
  allKeys: string[]
  /** Number of eligible enabled nodes marked `send_prompt_target`. */
  markerCount: number
  /** True only when a dedicated negative-prompt marker target was matched. */
  negativeTargetMatched?: boolean
  error?: string
}

const PROMPT_TARGET_ERROR =
  'No compatible prompt targets in the workflow.\nRight-click a node in ComfyUI → Mark as → Send Prompt Target'

/**
 * Classic prompt target filter (uiHelpers.js:1278-1292) plus marked-target
 * precedence for the selector default. There is no `send_negative_prompt_target`
 * role in the backend (`node_marker.js` SEND_ROLES only has
 * `send_prompt_target`, `send_gen_params`, `send_image_target`), so negative
 * prompts use the same text-node targets unless a future role appears.
 */
export function resolvePromptSendTargetKeys(
  nodesMap: Record<string, WorkflowNode> | undefined,
  options?: { negative?: boolean; settings?: AppSettings },
): PromptSendTargetResolution {
  const nodes = nodesMap && typeof nodesMap === 'object' ? nodesMap : {}
  const isEligibleTextNode = (node: WorkflowNode): boolean => {
    if (!node || typeof node !== 'object') return false
    if (!isNodeEnabled(node)) return false
    // Classic filterRegistryNodes applies send exclusions (per-node exclude_send
    // wins; explicit markers bypass global class/title exclusion lists).
    if (isNodeExcludedFromSendTargets(node, options?.settings)) return false
    const cap = node.capabilities
    if (cap && typeof cap === 'object' && cap.text_widget_connected === true) return false
    const hasTextWidget = Boolean(cap && typeof cap === 'object' && cap.has_text_widget === true)
    return hasTextWidget || node.marker_role === 'send_prompt_target'
  }

  const entries = Object.entries(nodes)
  const allKeys = entries.filter(([, node]) => isEligibleTextNode(node)).map(([key]) => key)
  const markedKeys = allKeys.filter(
    (key) => nodes[key]?.marker_role === 'send_prompt_target',
  )

  let negativeTargetMatched: boolean | undefined
  if (options?.negative === true) {
    const negativeMarkedKeys = entries
      .filter(
        ([, node]) =>
          node &&
          (node.marker_role === 'send_negative_prompt_target' ||
            node.marker_role === 'negative_prompt_target') &&
          isNodeEnabled(node) &&
          !isNodeExcludedFromSendTargets(node, options?.settings),
      )
      .map(([key]) => key)
    negativeTargetMatched = negativeMarkedKeys.length > 0
    if (negativeMarkedKeys.length > 0) {
      return {
        keys: negativeMarkedKeys,
        allKeys: Array.from(new Set([...negativeMarkedKeys, ...allKeys])),
        markerCount: negativeMarkedKeys.length,
        negativeTargetMatched,
      }
    }
  }

  const keys = markedKeys.length > 0 ? markedKeys : allKeys
  return {
    keys,
    allKeys,
    markerCount: markedKeys.length,
    ...(options?.negative === true ? { negativeTargetMatched: Boolean(negativeTargetMatched) } : {}),
    ...(keys.length ? {} : { error: PROMPT_TARGET_ERROR }),
  }
}

export interface UpdateNodeWidgetResponse {
  success: boolean
  error?: string
  results?: Array<{ node_id?: unknown; graph_id?: unknown; success?: boolean; error?: string }>
  partialFailure?: boolean
  succeededCount?: number
  failedCount?: number
  firstError?: string
  [key: string]: unknown
}

/**
 * Classic `sendTextToNodes` -> POST `/api/lm/update-node-widget` with
 * `{ action: 'inject_text', value, mode, node_ids }`.
 * `nodeIds` are resolved `NodeReference` objects (see `resolveNodeReference`).
 */
export async function injectPromptTextToNodes(
  text: string,
  nodeIds: NodeReference[],
  mode: 'replace' | 'append' = 'replace',
  client: HttpClient = defaultHttp,
): Promise<UpdateNodeWidgetResponse> {
  const response = await client.post<UpdateNodeWidgetResponse>(
    '/api/lm/update-node-widget',
    {
      body: {
        action: 'inject_text',
        value: text,
        mode,
        node_ids: nodeIds,
      },
    },
  )
  if (!response || response.success === false) {
    throw new Error(response?.error || 'Failed to send text to workflow')
  }
  return applyNodeResultsSummary(response, 'Failed to send text to workflow')
}

/**
 * Classic `sendWidgetValueToNodes` -> POST `/api/lm/update-node-widget` with
 * `{ widget_name, value, node_ids }`.
 */
export async function sendWidgetValueToNodes(
  widgetName: string,
  value: unknown,
  nodeIds: NodeReference[],
  client: HttpClient = defaultHttp,
): Promise<UpdateNodeWidgetResponse> {
  const response = await client.post<UpdateNodeWidgetResponse>(
    '/api/lm/update-node-widget',
    {
      body: {
        widget_name: widgetName,
        value,
        node_ids: nodeIds,
      },
    },
  )
  if (!response || response.success === false) {
    throw new Error(response?.error || 'Failed to update workflow node')
  }
  return applyNodeResultsSummary(response, 'Failed to update workflow node')
}
