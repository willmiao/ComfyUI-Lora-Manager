import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DownloadBatchSummaryDialog from '@/features/download/components/DownloadBatchSummaryDialog.vue'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import {
  batchSummaryState,
  type BatchDownloadResultItem,
  type BatchDownloadSummary,
  type DownloadJobSpec,
} from '@/features/download/downloadUiState'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import enCatalog from '../../../locales/en.json'

vi.mock('@/features/download/useDownloadController', () => ({
  runBatchDownloadJobs: vi.fn().mockResolvedValue(null),
}))

let wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function maybeTestId(testId: string): HTMLElement | null {
  return document.body.querySelector(`[data-testid="${testId}"]`)
}

function job(key: string, extra: Partial<DownloadJobSpec> = {}): DownloadJobSpec {
  return { key, label: `Job ${key}`, endpoint: 'civitai', body: { model_version_id: Number(key) }, ...extra }
}

function sampleSummary(): BatchDownloadSummary {
  const results: BatchDownloadResultItem[] = [
    { key: 'ok', label: 'Good model', ok: true, cancelled: false, retryJob: job('1') },
    { key: 'fail', label: 'Broken model', ok: false, cancelled: false, error: 'HTTP 500', retryJob: job('2') },
    {
      key: 'ea',
      label: 'Early access model',
      ok: false,
      cancelled: false,
      error: 'Early access required',
      earlyAccess: true,
      retryJob: job('3', { earlyAccessUrl: 'https://civitai.com/models/99?modelVersionId=333' }),
    },
    { key: 'cancel', label: 'Cancelled model', ok: false, cancelled: true, retryJob: job('4') },
  ]
  return { total: 4, succeeded: 1, failed: 2, cancelled: 1, results }
}

async function mountDialog(summary: BatchDownloadSummary): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(DownloadBatchSummaryDialog, {
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  wrappers.push(wrapper)
  batchSummaryState.openSummary(summary)
  await settle()
  return wrapper
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  batchSummaryState.open = false
  batchSummaryState.summary = null
  batchSummaryState.running = false
  vi.mocked(runBatchDownloadJobs).mockResolvedValue(null)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  batchSummaryState.open = false
  batchSummaryState.summary = null
  batchSummaryState.running = false
})

describe('DownloadBatchSummaryDialog', () => {
  it('renders result counts, error texts, status badges and early access link', async () => {
    await mountDialog(sampleSummary())

    expect(q('download-batch-summary').getAttribute('role')).toBe('dialog')
    expect(q('dl-summary-succeeded').textContent).toContain('1 succeeded')
    expect(q('dl-summary-succeeded').className).toContain('text-success')
    expect(q('dl-summary-failed').textContent).toContain('2 failed')
    expect(q('dl-summary-skipped').textContent).toContain('0 skipped')
    expect(q('dl-summary-skipped').className).toContain('text-amber')
    expect(q('dl-summary-cancelled').textContent).toContain('1 cancelled')
    expect(qAll('dl-summary-item')[0]?.className).toContain('bg-danger/10')
    expect(qAll('dl-summary-item')[0]?.className).toContain('border-danger/25')

    expect(qAll('dl-summary-item')).toHaveLength(3)
    const errors = qAll('dl-summary-error')
    expect(errors).toHaveLength(2)
    expect(errors[0]?.textContent?.trim()).toContain('HTTP 500')
    expect(errors[1]?.textContent).toContain('Early access required')
    expect(q('dl-summary-ea-link').querySelector('svg.lucide-external-link')).not.toBeNull()
    expect(q('dl-summary-ea-link').textContent).not.toContain('↗')

    const eaLinks = document.body.querySelectorAll('[data-testid="dl-summary-ea-link"]')
    expect(eaLinks).toHaveLength(1)
    expect(eaLinks[0]?.getAttribute('href')).toBe('https://civitai.com/models/99?modelVersionId=333')
    expect(eaLinks[0]?.getAttribute('target')).toBe('_blank')
  })

  it('prefers earlyAccessUrl over an API sourceUrl for purchase links', async () => {
    const summary: BatchDownloadSummary = {
      total: 1,
      succeeded: 0,
      failed: 1,
      cancelled: 0,
      results: [
        {
          key: 'ea-api',
          label: 'EA with API sourceUrl',
          ok: false,
          cancelled: false,
          error: 'Early Access required',
          earlyAccess: true,
          sourceUrl: '/api/download/models/333',
          retryJob: job('333', {
            earlyAccessUrl: '  https://civitai.com/models/99?modelVersionId=333  ',
            sourceUrl: '/api/download/models/333',
            body: { model_id: 99, model_version_id: 333 },
          }),
        },
      ],
    }
    await mountDialog(summary)

    const link = q<HTMLAnchorElement>('dl-summary-ea-link')
    expect(link.getAttribute('href')).toBe('https://civitai.com/models/99?modelVersionId=333')
    expect(link.getAttribute('href')).not.toContain('/api/download/')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('never points purchase links at /api/download/ URLs when earlyAccessUrl is missing', async () => {
    const summary: BatchDownloadSummary = {
      total: 2,
      succeeded: 0,
      failed: 2,
      cancelled: 0,
      results: [
        {
          key: 'ea-api-only',
          label: 'EA API only',
          ok: false,
          cancelled: false,
          error: 'Early Access required',
          earlyAccess: true,
          sourceUrl: '/api/download/models/555',
          retryJob: job('555', {
            sourceUrl: '/api/download/models/555',
            body: { model_id: 77, model_version_id: 555 },
          }),
        },
        {
          key: 'ea-abs-api',
          label: 'EA absolute API only',
          ok: false,
          cancelled: false,
          error: 'Early Access required',
          earlyAccess: true,
          sourceUrl: 'http://127.0.0.1:8188/api/download/models/777',
          retryJob: job('777', {
            sourceUrl: 'http://127.0.0.1:8188/api/download/models/777',
            body: {},
          }),
        },
      ],
    }
    await mountDialog(summary)

    const links = document.body.querySelectorAll<HTMLAnchorElement>('[data-testid="dl-summary-ea-link"]')
    expect(links).toHaveLength(2)
    expect(links[0]?.getAttribute('href')).toBe('https://civitai.com/models/77?modelVersionId=555')
    expect(links[1]?.getAttribute('href')).toBe('https://civitai.com')
    for (const link of links) {
      expect(link.getAttribute('href')).not.toContain('/api/download/')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
  })

  it('falls back to the configured CivitAI host when building missing links', async () => {
    const summary: BatchDownloadSummary = {
      total: 2,
      succeeded: 0,
      failed: 2,
      cancelled: 0,
      results: [
        {
          key: 'ea-host',
          label: 'Host link',
          ok: false,
          cancelled: false,
          error: 'Early Access required',
          earlyAccess: true,
          retryJob: job('3', {
            sourceUrl: '/api/download/models/555',
            body: { model_id: 77, model_version_id: 555 },
          }),
        },
        {
          key: 'ea-host-home',
          label: 'Host home link',
          ok: false,
          cancelled: false,
          error: 'Early Access required',
          earlyAccess: true,
          retryJob: job('4', {
            sourceUrl: '/api/download/models/777',
            body: {},
          }),
        },
      ],
    }
    const pinia = createPinia()
    setActivePinia(pinia)
    useUiStore(pinia).settings = { civitai_host: 'civitai.red' }
    const wrapper = mount(DownloadBatchSummaryDialog, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    wrappers.push(wrapper)
    batchSummaryState.openSummary(summary)
    await settle()

    const links = document.body.querySelectorAll<HTMLAnchorElement>('[data-testid="dl-summary-ea-link"]')
    expect(links).toHaveLength(2)
    expect(links[0]?.getAttribute('href')).toBe('https://civitai.red/models/77?modelVersionId=555')
    expect(links[1]?.getAttribute('href')).toBe('https://civitai.red')
  })

  it('retries failed and cancelled retryJob items and disables while running', async () => {
    await mountDialog(sampleSummary())

    const retryBtn = q<HTMLButtonElement>('dl-summary-retry-failed')
    expect(retryBtn.disabled).toBe(false)
    expect(retryBtn.textContent).toContain('Retry unfinished (3)')

    retryBtn.click()
    await settle()

    expect(runBatchDownloadJobs).toHaveBeenCalledTimes(1)
    const retried = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(retried).toHaveLength(3)
    expect(retried.map((j) => j.key)).toEqual(['2', '3', '4'])
    expect(batchSummaryState.open).toBe(false)

    batchSummaryState.openSummary(sampleSummary())
    batchSummaryState.running = true
    await nextTick()
    expect(q<HTMLButtonElement>('dl-summary-retry-failed').disabled).toBe(true)
  })

  it('disables retry when there are no failed items', async () => {
    await mountDialog({
      total: 1,
      succeeded: 1,
      failed: 0,
      cancelled: 0,
      results: [{ key: 'ok', label: 'Done', ok: true, cancelled: false, retryJob: job('1') }],
    })
    expect(q<HTMLButtonElement>('dl-summary-retry-failed').disabled).toBe(true)
    expect(q('dl-summary-skipped').textContent).toContain('0 skipped')
    expect(maybeTestId('dl-summary-cancelled')).toBeNull()
  })

  it('closes via close button and Escape key', async () => {
    await mountDialog(sampleSummary())

    batchSummaryState.open = true
    await nextTick()
    expect(document.body.querySelector('[data-testid="download-batch-summary"]')).not.toBeNull()

    q('dl-summary-close').click()
    await nextTick()
    expect(batchSummaryState.open).toBe(false)

    batchSummaryState.open = true
    await nextTick()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(batchSummaryState.open).toBe(false)
  })
})
