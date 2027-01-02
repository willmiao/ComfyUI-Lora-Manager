/**
 * Client-side first-frame poster cache for video previews.
 *
 * Video cards render poster-less `<video preload="metadata">` elements, and
 * browsers do not serve 206 range responses from the HTTP disk cache across
 * page reloads. After a reload every video card therefore sits at
 * `readyState === 1` (metadata only, nothing painted) until Chromium decodes a
 * frame. Once a frame is decoded we snapshot it to a small WebP thumbnail, keep
 * an object URL in memory for instant SPA remounts, and persist the Blob in
 * IndexedDB so `<video poster>` paints on later reloads without waiting for the
 * video stream.
 *
 * Every browser storage / canvas step is best-effort: failures degrade to the
 * previous video-only behavior and never surface as component errors.
 */

const DB_NAME = 'lm-video-posters'
const DB_VERSION = 1
const STORE_NAME = 'posters'
const CREATED_INDEX = 'createdAt'
const DB_OPEN_TIMEOUT_MS = 2000
const PRUNE_DELAY_MS = 10_000
const MAX_STORED_POSTERS = 2500
const MAX_MEMORY_POSTERS = 800

export const VIDEO_POSTER_MAX_WIDTH = 384
export const VIDEO_POSTER_QUALITY = 0.82

interface StoredVideoPoster {
  key: string
  blob: Blob
  createdAt: number
}

/** Object URLs, LRU-ordered by last access. */
const memoryPosters = new Map<string, string>()
const capturePromises = new Map<string, Promise<string>>()
const idbReadPromises = new Map<string, Promise<string>>()

let dbPromise: Promise<IDBDatabase | null> | null = null
let pruneScheduled = false

/** Cache key excludes any media fragment so `...mp4` and `...mp4#t=0.001` share a poster. */
export function videoPosterKey(url: string | null | undefined): string {
  if (!url) return ''
  return String(url).split('#', 1)[0].trim()
}

/** Synchronous in-memory lookup so cached posters land on the very first render. */
export function peekVideoPoster(url: string | null | undefined): string {
  const key = videoPosterKey(url)
  if (!key) return ''
  const hit = memoryPosters.get(key)
  if (!hit) return ''
  memoryPosters.delete(key)
  memoryPosters.set(key, hit)
  return hit
}

function rememberPoster(key: string, blob: Blob): string {
  const existing = memoryPosters.get(key)
  if (existing) {
    memoryPosters.delete(key)
    memoryPosters.set(key, existing)
    return existing
  }

  let objectUrl = ''
  try {
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      objectUrl = URL.createObjectURL(blob)
    }
  } catch {
    return ''
  }
  if (!objectUrl) return ''

  memoryPosters.set(key, objectUrl)
  while (memoryPosters.size > MAX_MEMORY_POSTERS) {
    const oldestKey = memoryPosters.keys().next().value as string | undefined
    if (!oldestKey) break
    memoryPosters.delete(oldestKey)
    // Intentionally do not revoke evicted URLs: a mounted <video poster="...">
    // may still reference them. Browsers release them on document unload.
  }
  return objectUrl
}

/**
 * Only capture same-origin or local blob/data media. Cross-origin previews
 * without CORS headers would taint the canvas; skipping them avoids useless
 * video fetches and SecurityError noise.
 */
function isCapturableSource(key: string): boolean {
  if (!key) return false
  if (key.startsWith('data:') || key.startsWith('blob:')) return true
  if (typeof window === 'undefined') return false
  try {
    const parsed = new URL(key, window.location.href)
    return parsed.origin === window.location.origin
  } catch {
    return false
  }
}

function openPosterDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null)
      return
    }

    let settled = false
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close()
        return
      }
      settled = true
      resolve(db)
    }

    const timer = setTimeout(() => finish(null), DB_OPEN_TIMEOUT_MS)
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        try {
          const db = request.result
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' })
            store.createIndex(CREATED_INDEX, CREATED_INDEX, { unique: false })
          }
        } catch {
          // Upgrade failures surface via request.onerror below.
        }
      }
      request.onsuccess = () => {
        clearTimeout(timer)
        const db = request.result
        db.onversionchange = () => db.close()
        schedulePosterPrune(db)
        finish(db)
      }
      request.onerror = () => {
        clearTimeout(timer)
        finish(null)
      }
      request.onblocked = () => {
        // Another tab may hold an older connection; memory cache still works.
      }
    } catch {
      clearTimeout(timer)
      finish(null)
    }
  })

  return dbPromise
}

function schedulePosterPrune(db: IDBDatabase): void {
  if (pruneScheduled) return
  pruneScheduled = true
  const timer = setTimeout(() => {
    pruneStoredPosters(db)
  }, PRUNE_DELAY_MS)
  ;(timer as unknown as { unref?: () => void }).unref?.()
}

/** Bound IndexedDB growth by dropping the oldest posters above the cap. */
function pruneStoredPosters(db: IDBDatabase): void {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const countRequest = store.count()
    countRequest.onsuccess = () => {
      const total = countRequest.result
      const excess = total - MAX_STORED_POSTERS
      if (excess <= 0) {
        tx.abort()
        return
      }
      let removed = 0
      const cursorRequest = store.index(CREATED_INDEX).openCursor()
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result
        if (!cursor || removed >= excess) return
        cursor.delete()
        removed += 1
        if (removed < excess) cursor.continue()
      }
    }
    tx.onerror = () => {}
    tx.onabort = () => {}
  } catch {
    // Pruning is housekeeping only.
  }
}

function readStoredPoster(key: string): Promise<StoredVideoPoster | null> {
  return openPosterDb().then(
    (db) =>
      new Promise<StoredVideoPoster | null>((resolve) => {
        if (!db) {
          resolve(null)
          return
        }
        let done = false
        const finish = (value: StoredVideoPoster | null) => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve(value)
        }
        const timer = setTimeout(() => finish(null), DB_OPEN_TIMEOUT_MS)
        try {
          const tx = db.transaction(STORE_NAME, 'readonly')
          const req = tx.objectStore(STORE_NAME).get(key)
          req.onsuccess = () => {
            const record = req.result as StoredVideoPoster | undefined
            finish(record && record.blob ? record : null)
          }
          req.onerror = () => finish(null)
          tx.onerror = () => finish(null)
          tx.onabort = () => finish(null)
        } catch {
          finish(null)
        }
      }),
  )
}

function writeStoredPoster(entry: StoredVideoPoster): Promise<void> {
  return openPosterDb().then(
    (db) =>
      new Promise<void>((resolve) => {
        if (!db) {
          resolve()
          return
        }
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(finish, DB_OPEN_TIMEOUT_MS)
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite')
          tx.objectStore(STORE_NAME).put(entry)
          tx.oncomplete = finish
          tx.onerror = finish
          tx.onabort = finish
        } catch {
          finish()
        }
      }),
  )
}

/** Async lookup used on mount when the memory cache misses. */
export function getVideoPoster(url: string | null | undefined): Promise<string> {
  const key = videoPosterKey(url)
  if (!key) return Promise.resolve('')
  const cached = peekVideoPoster(key)
  if (cached) return Promise.resolve(cached)

  const inflight = idbReadPromises.get(key)
  if (inflight) return inflight

  const promise = readStoredPoster(key)
    .then((record) => {
      if (!record) return ''
      // A concurrent capture may have already populated a fresher entry.
      return rememberPoster(key, record.blob)
    })
    .catch(() => '')
    .finally(() => {
      if (idbReadPromises.get(key) === promise) idbReadPromises.delete(key)
    })

  idbReadPromises.set(key, promise)
  return promise
}

function encodePosterBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => {
    let done = false
    const finish = (blob: Blob | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(blob)
    }
    const timer = setTimeout(() => finish(null), DB_OPEN_TIMEOUT_MS)
    try {
      if (typeof canvas.toBlob !== 'function') {
        finish(null)
        return
      }
      canvas.toBlob((blob) => finish(blob && blob.size > 0 ? blob : null), 'image/webp', VIDEO_POSTER_QUALITY)
    } catch {
      finish(null)
    }
  })
}

/**
 * Snapshot the video element's current decoded frame and persist it.
 * Resolves to the shared object URL, or `''` when capture is not possible.
 */
export function captureVideoPoster(
  url: string | null | undefined,
  video: HTMLVideoElement,
): Promise<string> {
  const key = videoPosterKey(url)
  if (!key || !isCapturableSource(key)) return Promise.resolve('')
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return Promise.resolve('')
  }

  const existing = peekVideoPoster(key)
  if (existing) return Promise.resolve(existing)

  const inflight = capturePromises.get(key)
  if (inflight) return inflight

  const promise = (async () => {
    try {
      const scale = Math.min(1, VIDEO_POSTER_MAX_WIDTH / video.videoWidth)
      const width = Math.max(1, Math.round(video.videoWidth * scale))
      const height = Math.max(1, Math.round(video.videoHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return ''

      ctx.drawImage(video, 0, 0, width, height)
      const blob = await encodePosterBlob(canvas)
      if (!blob) return ''

      const objectUrl = rememberPoster(key, blob)
      if (!objectUrl) return ''
      // Persist in the background; the object URL is already usable immediately.
      void writeStoredPoster({ key, blob, createdAt: Date.now() })
      return objectUrl
    } catch {
      // Tainted canvas or frame not decodable: fall back to plain video behavior.
      return ''
    }
  })().finally(() => {
    if (capturePromises.get(key) === promise) capturePromises.delete(key)
  })

  capturePromises.set(key, promise)
  return promise
}

/** Test-only helper to reset module-level memory caches between tests. */
export function resetVideoPosterCacheForTests(): void {
  memoryPosters.clear()
  capturePromises.clear()
  idbReadPromises.clear()
  dbPromise = null
  pruneScheduled = false
}
