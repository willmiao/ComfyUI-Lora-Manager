import { t } from '@/i18n'

export interface WebSocketLike {
  readyState: number
  send?(data: string): void
  close(): void
  onopen: ((ev?: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onerror: ((ev?: unknown) => void) | null
  onclose: ((ev?: unknown) => void) | null
}

export type ProgressStatus = 'running' | 'paused' | 'completed' | 'error' | 'cancelled' | 'rate_limited'

export interface ClassifiedProgress {
  kind: 'scan' | 'metadata' | 'examples' | 'updates' | 'ignore'
  taskId: string
  patch: Partial<{
    title: string
    status: ProgressStatus
    progress: number | null
    currentLabel: string
    detail: string
    counters: { ok?: number; fail?: number; skip?: number }
    errorText: string
    canCancel: boolean
  }>
}

export interface DownloadProgressInfo {
  progress: number | null
  status: 'running' | 'paused' | 'completed' | 'error' | 'cancelled' | 'skipped' | 'rate_limited'
  bytesLabel?: string
  detail?: string
}

type ProgressMessage = Record<string, unknown>

const LORA_MODEL_TYPES = new Set(['lora', 'loras', 'checkpoint', 'checkpoints', 'embedding', 'embeddings', 'other', 'workflow', 'workflows', 'wildcard', 'wildcards'])
const METADATA_STATUSES = new Set([
  'started',
  'processing',
  'completed',
  'cancelled',
  'rate_limited',
  'error',
])
const MEBIBYTE = 1024 * 1024
const KIBIBYTE = 1024
const MAX_RECONNECT_DELAY_MS = 15_000

function isRecord(value: unknown): value is ProgressMessage {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

function ratioPercent(processed: unknown, total: unknown): number | undefined {
  const totalNum = asFiniteNumber(total)
  if (totalNum === undefined || totalNum <= 0) return undefined
  const processedNum = asFiniteNumber(processed) ?? 0
  return clampPercent(Math.round((processedNum / totalNum) * 100))
}

function ignoreResult(): ClassifiedProgress {
  return { kind: 'ignore', taskId: '', patch: {} }
}

function classifyScan(msg: ProgressMessage): ClassifiedProgress {
  for (const field of ['model_type', 'pageType'] as const) {
    const value = msg[field]
    if (typeof value === 'string' && !LORA_MODEL_TYPES.has(value)) {
      return ignoreResult()
    }
  }

  const rawStatus = typeof msg.status === 'string' ? msg.status : ''
  let status: ProgressStatus = 'running'
  if (['completed', 'complete', 'done', 'finished'].includes(rawStatus)) {
    status = 'completed'
  } else if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
    status = 'cancelled'
  } else if (rawStatus === 'error') {
    status = 'error'
  }

  const progressValue = asFiniteNumber(msg.progress)
  const patch: ClassifiedProgress['patch'] = {
    title: t('webui.tasks.titleLibraryScan', {}),
    status,
    canCancel: status === 'running',
  }
  if (progressValue !== undefined) patch.progress = clampPercent(progressValue)
  if (typeof msg.stage === 'string' && msg.stage) patch.detail = msg.stage
  if (status === 'error' && typeof msg.error === 'string') patch.errorText = msg.error

  return { kind: 'scan', taskId: 'ws-scan', patch }
}

function classifyMetadata(msg: ProgressMessage): ClassifiedProgress {
  if (msg.type !== undefined) return ignoreResult()
  const rawStatus = typeof msg.status === 'string' ? msg.status : ''
  if (!METADATA_STATUSES.has(rawStatus)) return ignoreResult()
  const hasCounts =
    asFiniteNumber(msg.total) !== undefined || asFiniteNumber(msg.processed) !== undefined
  // Unexpected bulk failures emit {status:'error', error} without counters and must still settle
  // an active task instead of leaving it stuck at Running.
  if (!hasCounts && rawStatus !== 'error') {
    return ignoreResult()
  }

  let status: ProgressStatus = 'running'
  if (rawStatus === 'completed') status = 'completed'
  else if (rawStatus === 'cancelled') status = 'cancelled'
  else if (rawStatus === 'error') status = 'error'
  else if (rawStatus === 'rate_limited') status = 'rate_limited'

  const counters: { ok?: number; fail?: number; skip?: number } = {}
  const ok = asFiniteNumber(msg.success)
  const fail = asFiniteNumber(msg.failure_count)
  const skip = asFiniteNumber(msg.skipped_count)
  if (ok !== undefined) counters.ok = ok
  if (fail !== undefined) counters.fail = fail
  if (skip !== undefined) counters.skip = skip

  const patch: ClassifiedProgress['patch'] = {
    title: t('webui.tasks.titleMetadataFetch', {}),
    status,
    canCancel: status === 'running',
  }
  const progress = ratioPercent(msg.processed, msg.total)
  if (progress !== undefined) patch.progress = progress
  if (Object.keys(counters).length > 0) patch.counters = counters
  if (typeof msg.current_name === 'string') patch.currentLabel = msg.current_name
  if (status === 'error' && typeof msg.error === 'string') patch.errorText = msg.error

  return { kind: 'metadata', taskId: 'ws-metadata', patch }
}

function classifyExamples(msg: ProgressMessage): ClassifiedProgress {
  const rawStatus = typeof msg.status === 'string' ? msg.status : ''
  let status: ProgressStatus = 'running'
  if (rawStatus === 'paused') status = 'paused'
  else if (rawStatus === 'completed' || rawStatus === 'done' || rawStatus === 'success') {
    status = 'completed'
  } else if (rawStatus === 'error' || rawStatus === 'failed') status = 'error'
  else if (rawStatus === 'stopped' || rawStatus === 'cancelled' || rawStatus === 'canceled') {
    status = 'cancelled'
  }

  const patch: ClassifiedProgress['patch'] = {
    title: t('webui.tasks.titleExampleImagesSync', {}),
    status,
    progress: ratioPercent(msg.processed, msg.total),
    canCancel: status === 'running' || status === 'paused',
  }
  if (typeof msg.current_model === 'string') patch.currentLabel = msg.current_model
  if (Array.isArray(msg.errors)) patch.counters = { fail: msg.errors.length }
  if (status === 'error' && typeof msg.last_error === 'string') patch.errorText = msg.last_error

  return { kind: 'examples', taskId: 'ws-examples', patch }
}

function classifyUpdates(msg: ProgressMessage): ClassifiedProgress {
  const taskId = typeof msg.task_id === 'string' ? msg.task_id : ''
  if (!taskId) return ignoreResult()

  const rawStatus = typeof msg.status === 'string' ? msg.status : 'running'
  let status: ProgressStatus = 'running'
  if (['completed', 'complete', 'done', 'finished'].includes(rawStatus)) {
    status = 'completed'
  } else if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
    status = 'cancelled'
  } else if (rawStatus === 'error') {
    status = 'error'
  } else if (rawStatus === 'rate_limited') {
    status = 'rate_limited'
  }

  const rawProgress = asFiniteNumber(msg.progress)
  const progress =
    rawProgress !== undefined
      ? clampPercent(Math.round(rawProgress))
      : ratioPercent(msg.processed, msg.total)
  const patch: ClassifiedProgress['patch'] = { status }
  if (progress !== undefined) patch.progress = progress
  if (status !== 'running') patch.canCancel = false
  if (typeof msg.current_name === 'string' && msg.current_name) {
    patch.currentLabel = msg.current_name
  }
  if (status === 'error' && typeof msg.error === 'string') {
    patch.errorText = msg.error
  }
  return { kind: 'updates', taskId, patch }
}

export function classifyFetchProgress(msg: unknown): ClassifiedProgress {
  if (!isRecord(msg)) return ignoreResult()

  if (msg.type === 'scan_progress') return classifyScan(msg)
  if (msg.type === 'example_images_progress') return classifyExamples(msg)
  if (msg.type === 'model_updates_progress') return classifyUpdates(msg)
  return classifyMetadata(msg)
}

export function isModelsChangedMessage(msg: unknown): boolean {
  return isRecord(msg) && msg.type === 'models_changed'
}

/**
 * Backend reconnect snapshots include recent terminal frames so an already-running local card can
 * settle. A fresh page has nothing to settle and should not resurrect an old task into History.
 */
export function shouldIgnoreReplayedProgress(
  msg: unknown,
  classified: ClassifiedProgress,
  hasExisting: boolean,
): boolean {
  if (!isRecord(msg) || msg._replay !== true || hasExisting) return false
  const status = classified.patch.status
  return status === 'completed' || status === 'cancelled' || status === 'rate_limited' || status === 'error'
}

export function formatMegabytes(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  if (safe >= MEBIBYTE) return `${(safe / MEBIBYTE).toFixed(1)} MB`
  if (safe >= KIBIBYTE) return `${(safe / KIBIBYTE).toFixed(1)} KB`
  return `${Math.round(safe)} B`
}

export function classifyDownloadProgress(msg: unknown): DownloadProgressInfo | null {
  if (!isRecord(msg) || typeof msg.status !== 'string') return null

  const rawProgress = asFiniteNumber(msg.progress)
  const progress = rawProgress !== undefined ? clampPercent(rawProgress) : null
  const detail =
    typeof msg.detail === 'string'
      ? msg.detail
      : typeof msg.message === 'string'
        ? msg.message
        : undefined

  switch (msg.status) {
    case 'progress':
    case 'downloading': {
      const downloaded = asFiniteNumber(msg.bytes_downloaded)
      const totalBytes = asFiniteNumber(msg.total_bytes)
      const speed = asFiniteNumber(msg.bytes_per_second)
      let bytesLabel: string | undefined
      if (downloaded !== undefined) {
        bytesLabel =
          totalBytes !== undefined && totalBytes > 0
            ? `${formatMegabytes(downloaded)} / ${formatMegabytes(totalBytes)}`
            : formatMegabytes(downloaded)
      }
      if (bytesLabel !== undefined && speed !== undefined && speed > 0) {
        bytesLabel += ` · ${formatMegabytes(speed)}/s`
      }
      return {
        status: 'running',
        progress,
        ...(bytesLabel !== undefined ? { bytesLabel } : {}),
        ...(detail !== undefined ? { detail } : {}),
      }
    }
    case 'metadata':
      return { status: 'running', progress: 100, detail: 'Indexing metadata…' }
    case 'cancelled':
      return { status: 'cancelled', progress, ...(detail !== undefined ? { detail } : {}) }
    case 'skipped': {
      const skipDetail = typeof msg.message === 'string' ? msg.message : detail
      return { status: 'skipped', progress, ...(skipDetail !== undefined ? { detail: skipDetail } : {}) }
    }
    case 'paused':
      return { status: 'paused', progress, ...(detail !== undefined ? { detail } : {}) }
    case 'rate_limited':
      return { status: 'rate_limited', progress, ...(detail !== undefined ? { detail } : {}) }
    case 'completed':
    case 'done':
    case 'finished':
      return { status: 'completed', progress: 100 }
    case 'error':
    case 'failed': {
      const errorDetail =
        typeof msg.error === 'string' ? msg.error : detail
      return {
        status: 'error',
        progress,
        ...(errorDetail !== undefined ? { detail: errorDetail } : {}),
      }
    }
    default:
      return null
  }
}

function defaultSocketFactory(url: string): WebSocketLike {
  const SocketCtor = globalThis.WebSocket
  return new SocketCtor(url) as unknown as WebSocketLike
}

function parseFrameData(data: unknown): ProgressMessage | null {
  if (typeof data === 'string') {
    try {
      const parsed: unknown = JSON.parse(data)
      return isRecord(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  return isRecord(data) ? data : null
}

function safeCloseSocket(socket: WebSocketLike): void {
  try {
    socket.close()
  } catch {
    // Ignore close errors from sockets that are already shutting down.
  }
}

export class FetchProgressHub {
  private readonly url: string
  private readonly socketFactory: (url: string) => WebSocketLike
  private readonly reconnectBaseMs: number
  private readonly listeners = new Set<(msg: ProgressMessage) => void>()

  private socket: WebSocketLike | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private retryAttempt = 0
  private running = false
  private isConnected = false

  constructor(options: {
    url: string
    socketFactory?: (url: string) => WebSocketLike
    reconnectBaseMs?: number
  }) {
    this.url = options.url
    this.socketFactory = options.socketFactory ?? defaultSocketFactory
    this.reconnectBaseMs = options.reconnectBaseMs ?? 1500
  }

  get connected(): boolean {
    return this.isConnected
  }

  onMessage(listener: (msg: ProgressMessage) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.retryAttempt = 0
    this.connect()
  }

  stop(): void {
    this.running = false
    this.clearReconnectTimer()
    const active = this.socket
    this.socket = null
    if (active) {
      active.onopen = null
      active.onmessage = null
      active.onerror = null
      active.onclose = null
      safeCloseSocket(active)
    }
    this.isConnected = false
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private connect(): void {
    if (!this.running) return
    this.clearReconnectTimer()

    let socket: WebSocketLike
    try {
      socket = this.socketFactory(this.url)
    } catch {
      this.scheduleReconnect()
      return
    }

    this.socket = socket
    socket.onopen = () => {
      if (this.socket !== socket || !this.running) return
      this.retryAttempt = 0
      this.isConnected = true
    }
    socket.onmessage = (ev: { data: unknown }) => {
      if (!this.running) return
      const parsed = parseFrameData(ev?.data)
      if (!parsed) return
      for (const listener of [...this.listeners]) {
        listener(parsed)
      }
    }
    socket.onerror = () => {
      if (socket.readyState !== 3) safeCloseSocket(socket)
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.socket = null
      this.isConnected = false
      if (this.running) this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer !== null) return
    const delay = Math.min(this.reconnectBaseMs * 2 ** this.retryAttempt, MAX_RECONNECT_DELAY_MS)
    this.retryAttempt += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }
}

export function openDownloadProgressSocket(
  url: string,
  onMessage: (msg: Record<string, unknown>) => void,
  socketFactory?: (url: string) => WebSocketLike,
): { close: () => void } {
  const factory = socketFactory ?? defaultSocketFactory
  const socket = factory(url)
  let closed = false

  socket.onmessage = (ev: { data: unknown }) => {
    if (closed) return
    const parsed = parseFrameData(ev?.data)
    if (parsed) onMessage(parsed)
  }

  return {
    close(): void {
      if (closed) return
      closed = true
      socket.onmessage = null
      socket.onopen = null
      socket.onerror = null
      socket.onclose = null
      safeCloseSocket(socket)
    },
  }
}
