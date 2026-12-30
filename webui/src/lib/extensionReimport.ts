/**
 * Re-import bridge to the companion LM Civitai browser extension.
 * Ported from static/js/utils/extensionReimportBridge.js.
 * `probeExtension` lives in `./extensionProbe` (same DOM CustomEvent protocol).
 */
import { probeExtension } from './extensionProbe'

const REIMPORT_EVENT = 'lm:reimportViaExtension'
const PROGRESS_EVENT = 'lm:reimportProgress'
const BATCH_DONE_EVENT = 'lm:reimportBatchDone'

const DEFAULT_REIMPORT_TIMEOUT_MS = 3 * 60 * 1000

// Mirrors py/utils/civitai_utils.py (_SUPPORTED_CIVITAI_PAGE_HOSTS).
const SUPPORTED_CIVITAI_PAGE_HOSTS = new Set(['civitai.com', 'civitai.red', 'civitai.green'])

export interface ExtensionReimportItem {
  recipeId: string
  imageId: number
  imageUrl: string
  title: string
}

export interface ExtensionReimportProgress {
  requestId?: string
  current?: number
  total?: number
  recipeId?: string
  title?: string
  status?: string
  message?: string
  [key: string]: unknown
}

export interface ExtensionReimportBatchResult {
  completed: number
  failed: number
}

export { probeExtension }

function parseDetail(event: Event): Record<string, unknown> | null {
  try {
    const detail = JSON.parse(String((event as CustomEvent<string>).detail ?? 'null'))
    return detail && typeof detail === 'object' ? (detail as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function dispatchProtocolEvent(type: string, payload: unknown): void {
  document.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(payload ?? {}) }))
}

function generateRequestId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return `lm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function delegateReimport(
  recipes: ExtensionReimportItem[],
  options: {
    onProgress?: (progress: ExtensionReimportProgress) => void
    timeoutMs?: number
  } = {},
): Promise<ExtensionReimportBatchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_REIMPORT_TIMEOUT_MS
  return new Promise((resolve, reject) => {
    if (!Array.isArray(recipes) || recipes.length === 0) {
      reject(new Error('delegateReimport requires a non-empty recipe list'))
      return
    }

    const requestId = generateRequestId()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const cleanup = (): void => {
      if (timer !== null) clearTimeout(timer)
      document.removeEventListener(PROGRESS_EVENT, onProgressEvent)
      document.removeEventListener(BATCH_DONE_EVENT, onBatchDone)
    }
    const succeed = (value: ExtensionReimportBatchResult): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const armTimer = (): void => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => fail(new Error('Extension re-import timed out')), timeoutMs)
    }

    const onProgressEvent = (event: Event): void => {
      const detail = parseDetail(event)
      if (!detail || detail.requestId !== requestId) return
      armTimer()
      if (options.onProgress) {
        try {
          options.onProgress(detail as ExtensionReimportProgress)
        } catch (error) {
          console.error('[extensionReimport] onProgress callback failed:', error)
        }
      }
    }
    const onBatchDone = (event: Event): void => {
      const detail = parseDetail(event)
      if (!detail || detail.requestId !== requestId) return
      succeed({
        completed: Number.isInteger(detail.completed) ? Number(detail.completed) : 0,
        failed: Number.isInteger(detail.failed) ? Number(detail.failed) : 0,
      })
    }

    document.addEventListener(PROGRESS_EVENT, onProgressEvent)
    document.addEventListener(BATCH_DONE_EVENT, onBatchDone)
    armTimer()
    dispatchProtocolEvent(REIMPORT_EVENT, { requestId, recipes })
  })
}

/**
 * Extract Civitai image page info from a recipe `source_path`.
 * Returns `{ imageId, imageUrl }` for `/images/<id>` URLs on civitai.com/.red/.green, else null.
 */
export function getCivitaiImageInfo(sourcePath: string | null | undefined): { imageId: number; imageUrl: string } | null {
  if (!sourcePath || typeof sourcePath !== 'string') return null
  let parsed: URL
  try {
    parsed = new URL(sourcePath)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (!SUPPORTED_CIVITAI_PAGE_HOSTS.has(parsed.hostname.toLowerCase())) return null
  const pathMatch = parsed.pathname.match(/\/images\/(\d+)/)
  if (!pathMatch) return null
  return { imageId: Number(pathMatch[1]), imageUrl: sourcePath }
}
