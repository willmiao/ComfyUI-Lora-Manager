import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FetchProgressHub,
  classifyDownloadProgress,
  classifyFetchProgress,
  shouldIgnoreReplayedProgress,
  formatMegabytes,
  isModelsChangedMessage,
  openDownloadProgressSocket,
} from '@/lib/wsProgress'
import type { WebSocketLike } from '@/lib/wsProgress'

class FakeSocket implements WebSocketLike {
  static created: FakeSocket[] = []

  readyState = 0
  closeCalls = 0
  sent: string[] = []
  onopen: ((ev?: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev?: unknown) => void) | null = null
  onclose: ((ev?: unknown) => void) | null = null

  constructor(readonly url: string) {
    FakeSocket.created.push(this)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    this.closeCalls += 1
    this.readyState = 3
  }

  open(): void {
    this.readyState = 1
    this.onopen?.({})
  }

  serverClose(): void {
    this.readyState = 3
    this.onclose?.({})
  }

  fail(): void {
    this.onerror?.({})
  }

  emit(data: unknown): void {
    this.onmessage?.({ data })
  }
}

function makeFactory() {
  const urls: string[] = []
  const factory = (url: string): WebSocketLike => {
    urls.push(url)
    return new FakeSocket(url)
  }
  return { factory, urls }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  FakeSocket.created = []
})

describe('classifyFetchProgress', () => {
  it('ignores non-object and non-record inputs safely', () => {
    for (const input of [null, undefined, 42, 'text', true, [1, 2], []]) {
      expect(classifyFetchProgress(input)).toEqual({ kind: 'ignore', taskId: '', patch: {} })
    }
  })

  it('classifies lora scan frames and maps terminal and running statuses', () => {
    const running = classifyFetchProgress({
      type: 'scan_progress',
      status: 'scanning',
      model_type: 'lora',
      progress: 42,
      stage: 'scan_folders',
    })
    expect(running.kind).toBe('scan')
    expect(running.taskId).toBe('ws-scan')
    expect(running.patch.title).toBe('Library scan')
    expect(running.patch.status).toBe('running')
    expect(running.patch.progress).toBe(42)
    expect(running.patch.canCancel).toBe(true)
    expect(running.patch.detail).toBe('scan_folders')

    for (const doneStatus of ['completed', 'complete', 'done', 'finished']) {
      const res = classifyFetchProgress({ type: 'scan_progress', status: doneStatus })
      expect(res.kind).toBe('scan')
      expect(res.patch.status).toBe('completed')
      expect(res.patch.canCancel).toBe(false)
    }

    for (const cancelStatus of ['cancelled', 'canceled']) {
      const res = classifyFetchProgress({ type: 'scan_progress', status: cancelStatus })
      expect(res.patch.status).toBe('cancelled')
      expect(res.patch.canCancel).toBe(false)
    }

    const error = classifyFetchProgress({
      type: 'scan_progress',
      status: 'error',
      pageType: 'loras',
      error: 'disk gone',
    })
    expect(error.patch.status).toBe('error')
    expect(error.patch.errorText).toBe('disk gone')
    expect(error.patch.canCancel).toBe(false)
  })

  it('ignores scan frames for other model types or page types', () => {
    for (const extra of [
      { model_type: 'vae' },
      { model_type: 'upscaler' },
      { pageType: 'recipes' },
      { model_type: 'lora', pageType: 'recipes' },
    ]) {
      const res = classifyFetchProgress({ type: 'scan_progress', status: 'started', ...extra })
      expect(res).toEqual({ kind: 'ignore', taskId: '', patch: {} })
    }
  })

  it('classifies checkpoint and embedding scan frames for native library pages', () => {
    for (const modelType of ['checkpoint', 'checkpoints', 'embedding', 'embeddings']) {
      const res = classifyFetchProgress({ type: 'scan_progress', status: 'started', model_type: modelType })
      expect(res.kind).toBe('scan')
    }
  })

  it('classifies bulk metadata frames only when untyped with known status and numeric total/processed', () => {
    const started = classifyFetchProgress({
      status: 'started',
      total: 200,
      processed: 25,
      handled: 30,
      success: 20,
      failure_count: 3,
      skipped_count: 5,
      current_name: 'Cool LoRA',
    })
    expect(started.kind).toBe('metadata')
    expect(started.taskId).toBe('ws-metadata')
    expect(started.patch.status).toBe('running')
    expect(started.patch.progress).toBe(13)
    expect(started.patch.counters).toEqual({ ok: 20, fail: 3, skip: 5 })
    expect(started.patch.currentLabel).toBe('Cool LoRA')
    expect(started.patch.title).toBe('Metadata fetch')
    // `handled` repeat is dropped so the card never prints redundant `N handled` detail.
    expect(started.patch.detail).toBeUndefined()
    expect(started.patch.canCancel).toBe(true)

    expect(classifyFetchProgress({ status: 'processing', total: 10 }).patch.status).toBe('running')
    expect(classifyFetchProgress({ status: 'completed', total: 10, processed: 10 }).patch.status).toBe(
      'completed',
    )
    expect(classifyFetchProgress({ status: 'cancelled', processed: 3 }).patch.status).toBe('cancelled')

    const limited = classifyFetchProgress({ status: 'rate_limited', processed: 3, error: '429 slow down' })
    expect(limited.patch.status).toBe('rate_limited')
    expect(limited.patch.canCancel).toBe(false)
    expect(limited.patch.errorText).toBeUndefined()

    const errored = classifyFetchProgress({ status: 'error', total: 5, error: 'boom' })
    expect(errored.patch.status).toBe('error')
    expect(errored.patch.errorText).toBe('boom')

    // Unexpected failure frames may omit counters but must still settle the active task.
    const counterlessError = classifyFetchProgress({ status: 'error', error: 'worker crashed' })
    expect(counterlessError.kind).toBe('metadata')
    expect(counterlessError.patch.status).toBe('error')
    expect(counterlessError.patch.errorText).toBe('worker crashed')

    // Random status frames without the right shape must be ignored.
    expect(classifyFetchProgress({ status: 'started' }).kind).toBe('ignore')
    expect(classifyFetchProgress({ status: 'idle', total: 10 }).kind).toBe('ignore')
    expect(classifyFetchProgress({ status: 'completed', total: '10' }).kind).toBe('ignore')
    expect(
      classifyFetchProgress({ type: 'cache_health_warning', status: 'processing', total: 10 }).kind,
    ).toBe('ignore')
  })

  it('classifies example image sync frames across statuses, counters and errors', () => {
    const running = classifyFetchProgress({
      type: 'example_images_progress',
      status: 'running',
      processed: 5,
      total: 8,
      current_model: 'Model A',
      errors: ['a', 'b'],
    })
    expect(running.kind).toBe('examples')
    expect(running.taskId).toBe('ws-examples')
    expect(running.patch.title).toBe('Example images sync')
    expect(running.patch.status).toBe('running')
    expect(running.patch.progress).toBe(63)
    expect(running.patch.currentLabel).toBe('Model A')
    expect(running.patch.counters).toEqual({ fail: 2 })
    expect(running.patch.canCancel).toBe(true)

    const paused = classifyFetchProgress({
      type: 'example_images_progress',
      status: 'paused',
      processed: 5,
      total: 8,
      errors: [],
    })
    expect(paused.patch.status).toBe('paused')
    expect(paused.patch.canCancel).toBe(true)

    for (const status of ['completed', 'done', 'success']) {
      expect(
        classifyFetchProgress({ type: 'example_images_progress', status, total: 0 }).patch,
      ).toMatchObject({ status: 'completed', progress: undefined, canCancel: false })
    }

    for (const status of ['stopped', 'cancelled']) {
      expect(
        classifyFetchProgress({ type: 'example_images_progress', status, total: 10 }).patch.status,
      ).toBe('cancelled')
    }

    const error = classifyFetchProgress({
      type: 'example_images_progress',
      status: 'failed',
      processed: 1,
      total: 10,
      last_error: 'HTTP 403',
    })
    expect(error.patch.status).toBe('error')
    expect(error.patch.errorText).toBe('HTTP 403')
    expect(error.patch.canCancel).toBe(false)

    const nonErrorWithLastError = classifyFetchProgress({
      type: 'example_images_progress',
      status: 'running',
      total: 10,
      last_error: 'stale error',
    })
    expect(nonErrorWithLastError.patch.errorText).toBeUndefined()
  })

  it('classifies model update progress frames by task id without creating canCancel flips', () => {
    const running = classifyFetchProgress({
      type: 'model_updates_progress',
      task_id: 'folder-updates:Alpha',
      status: 'running',
      progress: 37,
      current_name: 'Model A',
    })
    expect(running.kind).toBe('updates')
    expect(running.taskId).toBe('folder-updates:Alpha')
    expect(running.patch).toEqual({
      status: 'running',
      progress: 37,
      currentLabel: 'Model A',
    })
    expect(running.patch.canCancel).toBeUndefined()

    const ratioBased = classifyFetchProgress({
      type: 'model_updates_progress',
      task_id: 'updates-check-all',
      status: 'running',
      processed: 1,
      total: 4,
    })
    expect(ratioBased.patch.progress).toBe(25)

    const done = classifyFetchProgress({
      type: 'model_updates_progress',
      task_id: 'updates-check-all',
      status: 'completed',
      progress: 100,
    })
    expect(done.patch).toMatchObject({
      status: 'completed',
      progress: 100,
      canCancel: false,
    })

    const errored = classifyFetchProgress({
      type: 'model_updates_progress',
      task_id: 'updates-check-all',
      status: 'error',
      error: 'boom',
    })
    expect(errored.patch).toMatchObject({
      status: 'error',
      canCancel: false,
      errorText: 'boom',
    })

    expect(
      classifyFetchProgress({
        type: 'model_updates_progress',
        status: 'running',
        progress: 10,
      }).kind,
    ).toBe('ignore')
  })

  it('keeps auto-organize and unrelated typed broadcasts out of progress kinds', () => {
    for (const type of [
      'auto_organize_progress',
      'auto_organize',
      'filename_template_progress',
      'models_changed',
      'cache_health_warning',
      'random_event',
    ]) {
      expect(classifyFetchProgress({ type, status: 'processing', total: 5 }).kind).toBe('ignore')
    }
  })

  it('detects models_changed messages via isModelsChangedMessage', () => {
    expect(isModelsChangedMessage({ type: 'models_changed' })).toBe(true)
    expect(isModelsChangedMessage({ type: 'models_changed', model_type: 'lora' })).toBe(true)
    expect(isModelsChangedMessage({ type: 'scan_progress' })).toBe(false)
    expect(isModelsChangedMessage(null)).toBe(false)
    expect(isModelsChangedMessage('models_changed')).toBe(false)
  })
})

describe('shouldIgnoreReplayedProgress', () => {
  it('ignores terminal replays on a fresh page but accepts active replays and settlement of existing cards', () => {
    const terminal = classifyFetchProgress({ type: 'scan_progress', status: 'completed', model_type: 'lora' })
    const active = classifyFetchProgress({ type: 'scan_progress', status: 'started', model_type: 'lora' })

    expect(shouldIgnoreReplayedProgress({ _replay: true }, terminal, false)).toBe(true)
    expect(shouldIgnoreReplayedProgress({ _replay: true }, terminal, true)).toBe(false)
    expect(shouldIgnoreReplayedProgress({ _replay: true }, active, false)).toBe(false)
    expect(shouldIgnoreReplayedProgress({}, terminal, false)).toBe(false)
  })
})

describe('FetchProgressHub', () => {
  beforeEach(() => {
    FakeSocket.created = []
  })

  it('starts idempotently and connects to the configured URL once', () => {
    const { factory, urls } = makeFactory()
    const hub = new FetchProgressHub({ url: 'ws://localhost/ws/fetch-progress', socketFactory: factory })
    hub.start()
    hub.start()
    hub.start()

    expect(urls).toEqual(['ws://localhost/ws/fetch-progress'])
    expect(FakeSocket.created).toHaveLength(1)
    expect(hub.connected).toBe(false)
  })

  it('tracks connected state on open and close', () => {
    const { factory } = makeFactory()
    const hub = new FetchProgressHub({ url: 'ws://test/ws', socketFactory: factory })
    hub.start()
    const socket = FakeSocket.created[0]
    expect(hub.connected).toBe(false)

    socket.open()
    expect(hub.connected).toBe(true)

    socket.serverClose()
    expect(hub.connected).toBe(false)
    hub.stop()
  })

  it('parses JSON and object frames and broadcasts to multiple listeners with independent unsubscribe', () => {
    const { factory } = makeFactory()
    const hub = new FetchProgressHub({ url: 'ws://test/ws', socketFactory: factory })
    const first = vi.fn()
    const second = vi.fn()
    const unsubscribeFirst = hub.onMessage(first)
    const unsubscribeSecond = hub.onMessage(second)

    hub.start()
    const socket = FakeSocket.created[0]

    socket.emit('{"type":"scan_progress","status":"started"}')
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenLastCalledWith({ type: 'scan_progress', status: 'started' })

    // Already-parsed object frames are tolerated too.
    socket.emit({ type: 'models_changed' })
    expect(first).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledTimes(2)

    // Invalid JSON, non-object JSON, and empty payloads are ignored safely.
    socket.emit('not json {')
    socket.emit('[1,2,3]')
    socket.emit('null')
    socket.emit(123)
    expect(first).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledTimes(2)

    unsubscribeFirst()
    socket.emit('{"type":"models_changed"}')
    expect(first).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledTimes(3)

    unsubscribeSecond()
    unsubscribeSecond()
    socket.emit('{"type":"models_changed"}')
    expect(second).toHaveBeenCalledTimes(3)
    hub.stop()
  })

  it('schedules reconnect after close with exponential backoff capped at 15s and resets on open', () => {
    vi.useFakeTimers()
    const { factory, urls } = makeFactory()
    const hub = new FetchProgressHub({
      url: 'ws://test/ws',
      socketFactory: factory,
      reconnectBaseMs: 1500,
    })
    hub.start()
    expect(urls).toHaveLength(1)

    // Consecutive failures without opening back up: 1500, 3000, 6000, 12000, 15000 (capped), 15000.
    const expectedDelays = [1500, 3000, 6000, 12000, 15000, 15000]
    for (let i = 0; i < expectedDelays.length; i += 1) {
      const current = FakeSocket.created[FakeSocket.created.length - 1]
      current.serverClose()
      expect(hub.connected).toBe(false)

      vi.advanceTimersByTime(expectedDelays[i] - 1)
      expect(urls).toHaveLength(i + 1)

      vi.advanceTimersByTime(1)
      expect(urls).toHaveLength(i + 2)
    }

    // A successful open resets the backoff back to base delay.
    const opened = FakeSocket.created[FakeSocket.created.length - 1]
    opened.open()
    expect(hub.connected).toBe(true)
    opened.serverClose()
    expect(urls).toHaveLength(7)
    vi.advanceTimersByTime(1499)
    expect(urls).toHaveLength(7)
    vi.advanceTimersByTime(1)
    expect(urls).toHaveLength(8)
    hub.stop()
  })

  it('closes zombie socket on error and reconnects once it closes', () => {
    vi.useFakeTimers()
    const { factory, urls } = makeFactory()
    const hub = new FetchProgressHub({
      url: 'ws://test/ws',
      socketFactory: factory,
      reconnectBaseMs: 1000,
    })
    hub.start()
    const socket = FakeSocket.created[0]
    socket.open()

    socket.fail()
    expect(socket.closeCalls).toBe(1)
    socket.serverClose()
    vi.advanceTimersByTime(1000)
    expect(urls).toHaveLength(2)
    hub.stop()
  })

  it('stop prevents scheduled reconnect, closes active socket, and leaves listeners intact', () => {
    vi.useFakeTimers()
    const { factory, urls } = makeFactory()
    const hub = new FetchProgressHub({
      url: 'ws://test/ws',
      socketFactory: factory,
      reconnectBaseMs: 1000,
    })
    const listener = vi.fn()
    hub.onMessage(listener)

    hub.start()
    const first = FakeSocket.created[0]
    first.open()
    hub.stop()
    expect(first.closeCalls).toBe(1)
    expect(hub.connected).toBe(false)

    // Start again, close socket to arm reconnect timer, then stop before timer fires.
    hub.start()
    expect(urls).toHaveLength(2)
    FakeSocket.created[1].serverClose()
    hub.stop()
    vi.advanceTimersByTime(60_000)
    expect(urls).toHaveLength(2)

    // Listeners were not cleared by stop.
    hub.start()
    FakeSocket.created[2].emit('{"type":"models_changed"}')
    expect(listener).toHaveBeenCalledTimes(1)
    hub.stop()
  })

  it('resolves global WebSocket lazily in default factory when no socketFactory is injected', () => {
    class GlobalFakeSocket extends FakeSocket {
      constructor(url: string) {
        super(url)
      }
    }
    vi.stubGlobal('WebSocket', GlobalFakeSocket)
    const hub = new FetchProgressHub({ url: 'ws://global/ws' })
    hub.start()
    expect(FakeSocket.created).toHaveLength(1)
    expect(FakeSocket.created[0].url).toBe('ws://global/ws')
    hub.stop()
  })
})

describe('openDownloadProgressSocket', () => {
  it('forwards parsed messages and closes cleanly without reconnecting', () => {
    vi.useFakeTimers()
    const { factory, urls } = makeFactory()
    const received: Record<string, unknown>[] = []
    const handle = openDownloadProgressSocket(
      'ws://test/ws/download-progress?id=42',
      (msg) => received.push(msg),
      factory,
    )

    expect(urls).toEqual(['ws://test/ws/download-progress?id=42'])
    const socket = FakeSocket.created[0]
    socket.emit('{"status":"progress","progress":50}')
    socket.emit({ status: 'paused' })
    socket.emit('bad json')
    socket.emit('null')
    expect(received).toEqual([{ status: 'progress', progress: 50 }, { status: 'paused' }])

    handle.close()
    handle.close()
    expect(socket.closeCalls).toBe(1)

    socket.serverClose()
    vi.advanceTimersByTime(120_000)
    expect(urls).toHaveLength(1)
  })
})

describe('formatMegabytes and classifyDownloadProgress', () => {
  it('formats megabytes with 1 decimal and smaller units below 1 MB', () => {
    expect(formatMegabytes(218 * 1024 * 1024)).toBe('218.0 MB')
    expect(formatMegabytes(12.5 * 1024 * 1024)).toBe('12.5 MB')
    expect(formatMegabytes(512 * 1024)).toBe('512.0 KB')
    expect(formatMegabytes(0)).toBe('0 B')
    expect(formatMegabytes(-10)).toBe('0 B')
  })

  it('classifies running progress with byte label, total and optional speed', () => {
    const res = classifyDownloadProgress({
      status: 'progress',
      progress: 130,
      bytes_downloaded: 12.5 * 1024 * 1024,
      total_bytes: 218 * 1024 * 1024,
      bytes_per_second: 6.4 * 1024 * 1024,
    })
    expect(res).not.toBeNull()
    expect(res?.status).toBe('running')
    expect(res?.progress).toBe(100)
    expect(res?.bytesLabel).toContain('/')
    expect(res?.bytesLabel).toContain('MB')
    expect(res?.bytesLabel).toBe('12.5 MB / 218.0 MB · 6.4 MB/s')

    const downloading = classifyDownloadProgress({
      status: 'downloading',
      progress: -5,
      bytes_downloaded: 3 * 1024 * 1024,
      total_bytes: 10 * 1024 * 1024,
    })
    expect(downloading?.status).toBe('running')
    expect(downloading?.progress).toBe(0)
    expect(downloading?.bytesLabel).toBe('3.0 MB / 10.0 MB')

    const noTotal = classifyDownloadProgress({ status: 'progress', progress: 10, bytes_downloaded: 1024 })
    expect(noTotal?.bytesLabel).toBe('1.0 KB')
  })

  it('classifies metadata phase, cancelled/skipped, paused, completed and error statuses', () => {
    expect(classifyDownloadProgress({ status: 'metadata' })).toEqual({
      status: 'running',
      progress: 100,
      detail: 'Indexing metadata…',
    })

    expect(classifyDownloadProgress({ status: 'cancelled', progress: 30 })?.status).toBe('cancelled')
    expect(classifyDownloadProgress({ status: 'skipped' })?.status).toBe('skipped')
    expect(classifyDownloadProgress({ status: 'paused', progress: 60 })).toMatchObject({
      status: 'paused',
      progress: 60,
    })

    for (const status of ['completed', 'done', 'finished']) {
      expect(classifyDownloadProgress({ status })?.status).toBe('completed')
    }

    const err = classifyDownloadProgress({ status: 'error', error: 'connection reset' })
    expect(err?.status).toBe('error')
    expect(err?.detail).toBe('connection reset')
    expect(classifyDownloadProgress({ status: 'failed' })?.status).toBe('error')
  })

  it('returns null for unknown statuses or non-object messages', () => {
    expect(classifyDownloadProgress({ status: 'mystery' })).toBeNull()
    expect(classifyDownloadProgress({})).toBeNull()
    expect(classifyDownloadProgress(null)).toBeNull()
    expect(classifyDownloadProgress('progress')).toBeNull()
  })
})
