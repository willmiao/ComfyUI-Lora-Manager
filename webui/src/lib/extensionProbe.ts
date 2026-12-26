/**
 * Probe the companion LM Civitai browser extension via DOM CustomEvents.
 *
 * Protocol (kept byte-compatible with static/js/utils/extensionReimportBridge.js):
 *   LM page -> extension: `lm:reimportProbe` (detail: JSON string `'{}'`).
 *   extension -> LM page: `lm:reimportProbeResult` (detail: JSON string with
 *   `{ supported, licenseValid, extensionVersion?, reason? }`).
 * Resolves to `null` when no supported extension answers within `timeoutMs`.
 */

export interface ExtensionProbeResult {
  supported: boolean
  licenseValid: boolean
  extensionVersion?: string
  reason?: string
}

export type ExtensionStatus = 'checking' | 'notDetected' | 'connected' | 'licenseInactive' | 'updateRequired'

const PROBE_EVENT = 'lm:reimportProbe'
const PROBE_RESULT_EVENT = 'lm:reimportProbeResult'
export const DEFAULT_PROBE_TIMEOUT_MS = 500

export const CHROME_WEB_STORE_URL = 'https://chromewebstore.google.com/detail/lm-civitai-extension/capigligggeijgmocnaflanlbghnamgm'
export const FIREFOX_DOWNLOAD_URL = 'https://github.com/willmiao/lm-civitai-extension-firefox/releases/latest/download/extension.xpi'
export const EXTENSION_WIKI_URL = 'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki/LoRA-Manager-Civitai-Extension-(Chrome-Extension)'
export const EXTENSION_WIKI_ZH_URL = 'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki/Lora-Manager-%E6%B5%8F%E8%A7%88%E5%99%A8%E6%8F%92%E4%BB%B6'
export const KO_FI_URL = 'https://ko-fi.com/pixelpawsai'
export const AFDIAN_URL = 'https://afdian.com/a/pixelpawsai'
export const PATREON_URL = 'https://patreon.com/PixelPawsAI'

export function probeExtension(timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS): Promise<ExtensionProbeResult | null> {
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (value: ExtensionProbeResult | null): void => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      document.removeEventListener(PROBE_RESULT_EVENT, onResult)
      resolve(value)
    }

    const onResult = (event: Event): void => {
      let detail: unknown
      try {
        detail = JSON.parse((event as CustomEvent<string>).detail ?? 'null')
      } catch {
        return
      }
      if (!detail || typeof detail !== 'object') return
      const record = detail as Record<string, unknown>
      finish({
        supported: Boolean(record.supported),
        licenseValid: Boolean(record.licenseValid),
        extensionVersion: typeof record.extensionVersion === 'string' ? record.extensionVersion : undefined,
        reason: typeof record.reason === 'string' ? record.reason : undefined,
      })
    }

    document.addEventListener(PROBE_RESULT_EVENT, onResult)
    timer = setTimeout(() => finish(null), timeoutMs)
    document.dispatchEvent(new CustomEvent(PROBE_EVENT, { detail: JSON.stringify({}) }))
  })
}

export function extensionStatusFromProbe(probe: ExtensionProbeResult | null): ExtensionStatus {
  if (!probe) return 'notDetected'
  if (probe.supported && probe.licenseValid) return 'connected'
  if (probe.supported) return 'licenseInactive'
  return 'updateRequired'
}

export function buildChromeStoreUrl(source: string): string {
  const url = new URL(CHROME_WEB_STORE_URL)
  url.searchParams.set('utm_source', 'lora_manager')
  url.searchParams.set('utm_medium', 'web_ui')
  url.searchParams.set('utm_campaign', 'lm_civitai_extension')
  url.searchParams.set('utm_content', source.replace(/[^a-z0-9_]/gi, '_') || 'support')
  return url.toString()
}
