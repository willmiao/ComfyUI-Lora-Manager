import { reactive, ref } from 'vue'

export interface BatchDownloadResultItem {
  key: string
  downloadId?: string
  label: string
  ok: boolean
  cancelled: boolean
  error?: string
  earlyAccess?: boolean
  sourceUrl?: string
  skipped?: boolean
  /** Set when automatic rate-limit cooldown retries were exhausted (amber, not a hard failure). */
  rateLimited?: boolean
  /** Original job spec so Retry failed can re-run without wizard state. */
  retryJob: DownloadJobSpec
}

export interface DownloadJobSpec {
  key: string
  label: string
  endpoint: 'civitai' | 'source'
  body: Record<string, unknown>
  earlyAccessUrl?: string
  sourceUrl?: string
}

export interface BatchDownloadSummary {
  total: number
  succeeded: number
  failed: number
  cancelled: number
  skipped?: number
  rateLimited?: number
  results: BatchDownloadResultItem[]
}

/** App-wide singleton UI state for download wizard, batch summary and task center. */
export const downloadWizardState = reactive({
  open: false,
  initialUrls: '',
  initialFolder: '',
  apiPrefix: 'loras' as string,
  autoAdvance: '' as '' | 'review' | 'files' | 'destination',
  skipFileStep: false as boolean,
  initialModelName: '' as string,
  openWithUrls(urls: string, folder = '', target?: 'review' | 'files' | 'destination', apiPrefix = 'loras') {
    this.initialUrls = urls
    this.initialFolder = folder
    this.apiPrefix = apiPrefix || 'loras'
    this.autoAdvance = target || ''
    this.skipFileStep = false
    this.initialModelName = ''
    this.open = true
  },
  openForVersion(url: string, folder = '', target: 'review' | 'files' | 'destination' = 'review', modelName = '', apiPrefix = 'loras') {
    this.initialUrls = url
    this.initialFolder = folder
    this.apiPrefix = apiPrefix || 'loras'
    this.autoAdvance = target
    this.skipFileStep = false
    this.initialModelName = modelName
    this.open = true
  },
  openMultiVersions(urls: string | string[], folder = '', modelName = '', apiPrefix = 'loras') {
    this.initialUrls = Array.isArray(urls) ? urls.join('\n') : urls
    this.initialFolder = folder
    this.apiPrefix = apiPrefix || 'loras'
    this.autoAdvance = 'destination'
    this.skipFileStep = true
    this.initialModelName = modelName
    this.open = true
  },
  close() {
    this.open = false
    this.apiPrefix = 'loras'
    this.autoAdvance = ''
    this.skipFileStep = false
    this.initialModelName = ''
  },
})

export const batchSummaryState = reactive({
  open: false,
  summary: null as BatchDownloadSummary | null,
  running: false,
  /** Bumped on every settled batch item so open detail views can refresh even when nothing failed. */
  completedTick: 0,
  openSummary(summary: BatchDownloadSummary) {
    this.summary = summary
    this.open = true
  },
  close() {
    this.open = false
  },
})

export const taskCenterState = ref(false)
