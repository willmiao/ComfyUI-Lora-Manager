import { http as defaultHttp, type HttpClient } from './http'
import type { AppSettings } from './types'

/** Error carrying backend error `kind` and extra payload (wildcard conflicts). */
export class ResourcePageError extends Error {
  kind?: string
  status?: number
  payload?: Record<string, unknown>

  constructor(message: string, opts?: { kind?: string; status?: number; payload?: Record<string, unknown> }) {
    super(message)
    this.name = 'ResourcePageError'
    this.kind = opts?.kind
    this.status = opts?.status
    this.payload = opts?.payload
  }
}

async function postJson<T extends Record<string, unknown>>(
  path: string,
  body: Record<string, unknown>,
  client: HttpClient,
): Promise<T> {
  const data = await client.post<T>(path, { body })
  if (!data || (data as Record<string, unknown>).success === false) {
    const err = (data || {}) as Record<string, unknown>
    throw new ResourcePageError(String(err.message || err.error || `HTTP error`), {
      kind: typeof err.error === 'string' ? err.error : undefined,
      payload: err,
    })
  }
  return data
}

/* ----------------------------- Workflows ----------------------------- */

/** Push a workflow JSON document into the running ComfyUI graph (plugin mode). */
export async function sendWorkflowToComfy(filePath: string, client: HttpClient = defaultHttp): Promise<Record<string, unknown>> {
  try {
    return await postJson('/api/lm/workflows/send-to-comfy', { file_path: filePath }, client)
  } catch (error) {
    if (error instanceof ResourcePageError) {
      throw new ResourcePageError(error.message, { kind: error.kind || error.message, payload: error.payload })
    }
    throw error
  }
}

/** Fetch the extracted ComfyUI workflow JSON document (works in standalone mode). */
export async function fetchWorkflowDocument(filePath: string, client: HttpClient = defaultHttp): Promise<Record<string, unknown>> {
  const data = await client.get<{ success?: boolean; workflow?: Record<string, unknown>; error?: string; message?: string }>(
    '/api/lm/workflows/content',
    { query: new URLSearchParams({ file_path: filePath }) },
  )
  if (!data || data.success === false || !data.workflow) {
    throw new ResourcePageError(data?.message || data?.error || 'Failed to load workflow', { kind: data?.error })
  }
  return data.workflow
}

export async function updateWorkflowFromComfy(filePath: string, client: HttpClient = defaultHttp): Promise<Record<string, unknown>> {
  const data = await client.post<Record<string, unknown>>('/api/lm/workflows/update-from-comfy', {
    body: { file_path: filePath },
  })
  if (!data || data.success === false) {
    throw new ResourcePageError(
      String(data?.message || data?.error || 'Failed to update from ComfyUI'),
      { kind: typeof data?.error === 'string' ? data.error : undefined, payload: data },
    )
  }
  return data
}

export async function restoreWorkflowDownloaded(filePath: string, client: HttpClient = defaultHttp): Promise<Record<string, unknown>> {
  const data = await client.post<Record<string, unknown>>('/api/lm/workflows/restore', {
    body: { file_path: filePath },
  })
  if (!data || data.success === false) {
    throw new ResourcePageError(
      String(data?.message || data?.error || 'Failed to restore workflow'),
      { kind: typeof data?.error === 'string' ? data.error : undefined, payload: data },
    )
  }
  return data
}

export interface WorkflowComfyState {
  client_id?: string
  file_path?: string
  sha256?: string
  dirty?: boolean
}

export async function fetchWorkflowComfyStates(client: HttpClient = defaultHttp): Promise<WorkflowComfyState[]> {
  const data = await client.get<{ success?: boolean; states?: WorkflowComfyState[] }>('/api/lm/workflows/comfyui-state')
  return Array.isArray(data?.states) ? data.states : []
}

/* ----------------------------- Wildcards ----------------------------- */

export interface WildcardActivateResult extends Record<string, unknown> {
  success?: boolean
  resource?: Record<string, unknown>
}

export async function activateWildcard(
  filePath: string,
  namespace = '',
  aliases: Record<string, string> = {},
  client: HttpClient = defaultHttp,
): Promise<WildcardActivateResult> {
  const data = await client.post<WildcardActivateResult>('/api/lm/wildcards/activate', {
    body: { file_path: filePath, namespace, aliases },
  })
  if (!data || data.success === false) {
    const err = (data || {}) as Record<string, unknown>
    throw new ResourcePageError(String(err.error || 'Failed to activate wildcard'), {
      status: 400,
      payload: err,
    })
  }
  return data
}

export async function deactivateWildcard(filePath: string, client: HttpClient = defaultHttp): Promise<WildcardActivateResult> {
  const data = await client.post<WildcardActivateResult>('/api/lm/wildcards/deactivate', {
    body: { file_path: filePath },
  })
  if (!data || data.success === false) {
    const err = (data || {}) as Record<string, unknown>
    throw new ResourcePageError(String(err.error || 'Failed to deactivate wildcard'), { status: 400, payload: err })
  }
  return data
}

export async function bulkSetWildcardsActive(
  filePaths: string[],
  active: boolean,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const endpoint = active ? '/api/lm/wildcards/bulk-activate' : '/api/lm/wildcards/bulk-deactivate'
  const data = await client.post<Record<string, unknown>>(endpoint, { body: { file_paths: filePaths } })
  if (!data || data.success === false) {
    throw new ResourcePageError(String(data?.error || 'Bulk activation failed'), { payload: data })
  }
  return data
}

export interface WildcardEntryValuesResponse {
  key: string
  source_key?: string
  source_path?: string
  values: string[]
  total: number
  offset: number
}

export async function fetchWildcardEntryValues(
  filePath: string,
  key: string,
  offset = 0,
  limit = 200,
  client: HttpClient = defaultHttp,
): Promise<WildcardEntryValuesResponse> {
  const data = await client.get<WildcardEntryValuesResponse & { success?: boolean; error?: string }>(
    '/api/lm/wildcards/entries',
    { query: new URLSearchParams({ file_path: filePath, key, offset: String(offset), limit: String(limit) }) },
  )
  if (!data || (data as { success?: boolean }).success === false) {
    throw new ResourcePageError(String((data as { error?: string })?.error || 'Failed to load wildcard values'))
  }
  return data
}

/* -------------------------- Settings helpers ------------------------- */

export async function fetchSettingsSnapshot(client: HttpClient = defaultHttp): Promise<AppSettings> {
  return client.get<AppSettings>('/api/lm/settings')
}
