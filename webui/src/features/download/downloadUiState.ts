import { reactive, ref } from 'vue'

export interface BatchDownloadResultItem {
  key: string
  downloadId?: string
  label: string
  ok: boolean
  cancelled: boolean
  error?: string
  earlyAccess?: boolean
  /** Original job spec so Retry failed can re-run without wizard state. */
  retryJob: DownloadJobSpec
}

export interface DownloadJobSpec {
  key: string
  label: string
  endpoint: 'civitai' | 'source'
  body: Record<string, unknown>
  earlyAccessUrl?: string
}

export interface BatchDownloadSummary {
  total: number
  succeeded: number
  failed: number
  cancelled: number
  results: BatchDownloadResultItem[]
}

/** App-wide singleton UI state for download wizard, batch summary and task center. */
export const downloadWizardState = reactive({
  open: false,
  initialUrls: '',
  initialFolder: '',
  autoAdvance: '' as '' | 'review' | 'files',
  openWithUrls(urls: string, folder = '') {
    this.initialUrls = urls
    this.initialFolder = folder
    this.autoAdvance = ''
    this.open = true
  },
  openForVersion(url: string, folder = '', target: 'review' | 'files' = 'review') {
    this.initialUrls = url
    this.initialFolder = folder
    this.autoAdvance = target
    this.open = true
  },
  close() {
    this.open = false
    this.autoAdvance = ''
  },
})

export const batchSummaryState = reactive({
  open: false,
  summary: null as BatchDownloadSummary | null,
  running: false,
  openSummary(summary: BatchDownloadSummary) {
    this.summary = summary
    this.open = true
  },
  close() {
    this.open = false
  },
})

export const taskCenterState = ref(false)
