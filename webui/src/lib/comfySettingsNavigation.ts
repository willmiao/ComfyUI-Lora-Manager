/**
 * Native SPA bridge to ComfyUI's own Node Settings (plugin mode only).
 * Mirrors static/js/utils/comfySettingsNavigation.js protocol:
 * 1) same-origin opener message -> focus opener tab
 * 2) BroadcastChannel discovery of an existing ComfyUI tab
 * 3) open ComfyUI root with lm_open_settings=1 query flag
 */
import { runtime } from '@/runtime/adapter'

const OPEN_MESSAGE = 'lm:open-comfy-settings'
const OPEN_QUERY = 'lm_open_settings'
const CHANNEL_NAME = 'lm:comfyui-settings'
const DISCOVER_MESSAGE = 'lm:discover-comfyui-settings'
const AVAILABLE_MESSAGE = 'lm:comfyui-settings-available'

export type ComfySettingsOpenResult = 'opener' | 'existing' | 'new' | null

function getSameOriginOpener(): Window | null {
  try {
    if (window.opener && !window.opener.closed && window.opener.location.origin === window.location.origin) {
      return window.opener as Window
    }
  } catch {
    // Cross-origin or closed opener must be ignored.
  }
  return null
}

function requestExistingComfyUITab(discoveryMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window.BroadcastChannel !== 'function') {
      resolve(false)
      return
    }
    let channel: BroadcastChannel
    try {
      channel = new window.BroadcastChannel(CHANNEL_NAME)
    } catch {
      resolve(false)
      return
    }
    const requestId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`
    const candidates: Array<{ tabId: string; lastActive: number }> = []
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null
      if (
        data &&
        data.type === AVAILABLE_MESSAGE &&
        data.requestId === requestId &&
        typeof data.tabId === 'string'
      ) {
        candidates.push({ tabId: data.tabId as string, lastActive: Number(data.lastActive || 0) })
      }
    }
    channel.postMessage({ type: DISCOVER_MESSAGE, requestId })
    window.setTimeout(() => {
      candidates.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0))
      if (candidates.length > 0) {
        channel.postMessage({ type: OPEN_MESSAGE, targetTabId: candidates[0].tabId })
      }
      channel.close()
      resolve(candidates.length > 0)
    }, discoveryMs)
  })
}

export async function openComfyUISettingsNative(discoveryMs = 200): Promise<ComfySettingsOpenResult> {
  let opener = getSameOriginOpener()
  if (opener) {
    try {
      opener.postMessage({ type: OPEN_MESSAGE }, window.location.origin)
    } catch {
      opener = null
    }
    if (opener) {
      try {
        opener.focus()
      } catch {
        // Focus may be blocked; message was already delivered.
      }
      return 'opener'
    }
  }

  if (await requestExistingComfyUITab(discoveryMs)) return 'existing'

  try {
    const base = runtime.url('/')
    const url = `${base}${base.includes('?') ? '&' : '?'}${OPEN_QUERY}=1`
    return window.open(url, '_blank') ? 'new' : null
  } catch {
    return null
  }
}
