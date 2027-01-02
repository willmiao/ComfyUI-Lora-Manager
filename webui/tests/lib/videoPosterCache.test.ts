import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  VIDEO_POSTER_MAX_WIDTH,
  captureVideoPoster,
  getVideoPoster,
  peekVideoPoster,
  resetVideoPosterCacheForTests,
  videoPosterKey,
} from '@/lib/videoPosterCache'

/**
 * Minimal in-memory IndexedDB stand-in (jsdom has no IndexedDB). Backing maps
 * live outside `open()` so resetting module state simulates a page reload while
 * keeping persisted records intact.
 */
type PosterBacking = Map<string, Map<string, Map<string, unknown>>>

function createFakeIndexedDb(backing: PosterBacking) {
  const storeFor = (dbStores: Map<string, Map<string, unknown>>, name: string) => {
    let store = dbStores.get(name)
    if (!store) {
      store = new Map<string, unknown>()
      dbStores.set(name, store)
    }
    return store
  }

  const factory = {
    open() {
      const req: Record<string, unknown> = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      }
      queueMicrotask(() => {
        let stores = backing.get('default')
        const isNew = !stores
        if (!stores) {
          stores = new Map<string, Map<string, unknown>>()
          backing.set('default', stores)
        }
        const dbStores = stores
        const wrapStore = (name: string) => {
          const data = storeFor(dbStores, name)
          return {
            get(key: string) {
              const getReq: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null }
              queueMicrotask(() => {
                getReq.result = data.get(key)
                ;(getReq.onsuccess as ((ev: unknown) => void) | null)?.(new Event('success'))
              })
              return getReq
            },
            put(value: { key: string }) {
              data.set(value.key, value)
              return {}
            },
          }
        }
        const db = {
          objectStoreNames: { contains: (name: string) => dbStores.has(name) },
          createObjectStore(name: string) {
            storeFor(dbStores, name)
            return { createIndex: () => ({}) }
          },
          transaction(name: string) {
            const tx: Record<string, unknown> = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: wrapStore,
            }
            queueMicrotask(() => queueMicrotask(() => {
              ;(tx.oncomplete as ((ev: unknown) => void) | null)?.(new Event('complete'))
            }))
            return tx
          },
          close: vi.fn(),
        }
        req.result = db
        if (isNew) (req.onupgradeneeded as ((ev: unknown) => void) | null)?.(new Event('upgradeneeded'))
        ;(req.onsuccess as ((ev: unknown) => void) | null)?.(new Event('success'))
      })
      return req
    },
  }

  return factory as unknown as IDBFactory
}

function makeFakeVideo(options: { width?: number; height?: number; readyState?: number } = {}): HTMLVideoElement {
  const el = document.createElement('video')
  Object.defineProperty(el, 'videoWidth', { value: options.width ?? 640, configurable: true })
  Object.defineProperty(el, 'videoHeight', { value: options.height ?? 800, configurable: true })
  Object.defineProperty(el, 'readyState', { value: options.readyState ?? 4, configurable: true })
  return el
}

let drawImageMock: ReturnType<typeof vi.fn>
let objectUrlSeq = 0

beforeEach(() => {
  resetVideoPosterCacheForTests()
  drawImageMock = vi.fn()
  objectUrlSeq = 0

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: drawImageMock,
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
    callback(new Blob(['poster-bytes'], { type: type || 'image/webp' }))
  })
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => `blob:poster-${++objectUrlSeq}`),
  })
  vi.stubGlobal('indexedDB', undefined)
})

afterEach(() => {
  resetVideoPosterCacheForTests()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(URL, 'createObjectURL')
})

describe('videoPosterCache', () => {
  it('strips media fragments from cache keys', () => {
    expect(videoPosterKey('/api/lm/previews?path=a.mp4#t=0.001')).toBe('/api/lm/previews?path=a.mp4')
    expect(videoPosterKey('')).toBe('')
    expect(videoPosterKey(null)).toBe('')
    expect(videoPosterKey(undefined)).toBe('')
  })

  it('captures a scaled WebP poster once and serves it from memory afterwards', async () => {
    const url = '/api/lm/previews?path=a.mp4#t=0.001'
    const posterUrl = await captureVideoPoster(url, makeFakeVideo({ width: 960, height: 1200 }))

    expect(posterUrl).toBe('blob:poster-1')
    expect(drawImageMock).toHaveBeenCalledWith(expect.any(HTMLVideoElement), 0, 0, VIDEO_POSTER_MAX_WIDTH, 480)
    // Memory cache is keyed by the fragment-free URL.
    expect(peekVideoPoster('/api/lm/previews?path=a.mp4')).toBe(posterUrl)

    // A second capture for the same URL reuses the memory entry without redrawing.
    drawImageMock.mockClear()
    const again = await captureVideoPoster(url, makeFakeVideo())
    expect(again).toBe(posterUrl)
    expect(drawImageMock).not.toHaveBeenCalled()
    expect(await getVideoPoster(url)).toBe(posterUrl)
  })

  it('does not upscale videos narrower than the poster width', async () => {
    await captureVideoPoster('/api/lm/previews?path=small.mp4', makeFakeVideo({ width: 320, height: 400 }))
    expect(drawImageMock).toHaveBeenCalledWith(expect.any(HTMLVideoElement), 0, 0, 320, 400)
  })

  it('persists posters in IndexedDB and restores them after a simulated reload', async () => {
    const backing: PosterBacking = new Map()
    vi.stubGlobal('indexedDB', createFakeIndexedDb(backing))
    const url = '/api/lm/previews?path=persist.mp4'

    const first = await captureVideoPoster(url, makeFakeVideo())
    expect(first).toBe('blob:poster-1')
    // Allow background IndexedDB transaction to commit.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(backing.get('default')?.get('posters')?.size).toBe(1)

    // Simulate a full page reload: memory Map and cached DB handle are gone.
    resetVideoPosterCacheForTests()
    objectUrlSeq = 0
    expect(peekVideoPoster(url)).toBe('')

    const restored = await getVideoPoster(url)
    expect(restored).toBe('blob:poster-1')
    expect(peekVideoPoster(url)).toBe(restored)
    // Restored from Blob, not by decoding the video again.
    expect(drawImageMock).toHaveBeenCalledTimes(1)
  })

  it('degrades cleanly when IndexedDB is unavailable', async () => {
    const url = '/api/lm/previews?path=noidb.mp4'
    expect(await getVideoPoster(url)).toBe('')

    const captured = await captureVideoPoster(url, makeFakeVideo())
    expect(captured).toBe('blob:poster-1')
    expect(peekVideoPoster(url)).toBe(captured)
  })

  it('skips cross-origin captures so external videos cannot taint the canvas', async () => {
    const external = 'https://cdn.example.com/preview.mp4'
    expect(await captureVideoPoster(external, makeFakeVideo())).toBe('')
    expect(drawImageMock).not.toHaveBeenCalled()
    expect(peekVideoPoster(external)).toBe('')
  })

  it('returns empty string when the video has not decoded a frame yet', async () => {
    expect(await captureVideoPoster('/a.mp4', makeFakeVideo({ readyState: 1 }))).toBe('')
    expect(await captureVideoPoster('/a.mp4', makeFakeVideo({ width: 0 }))).toBe('')
    expect(drawImageMock).not.toHaveBeenCalled()
  })

  it('swallows canvas SecurityError from drawImage instead of throwing', async () => {
    drawImageMock.mockImplementation(() => {
      throw new DOMException('Tainted canvas', 'SecurityError')
    })
    expect(await captureVideoPoster('/a.mp4', makeFakeVideo())).toBe('')
    expect(peekVideoPoster('/a.mp4')).toBe('')
  })
})
