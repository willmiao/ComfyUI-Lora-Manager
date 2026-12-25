import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import {
  buildMetadataFailureCsvText,
  buildMetadataFetchReportText,
  downloadTextFile,
  normalizeFetchSummary,
  type MetadataFetchSummaryData,
} from '@/features/library/metadataFetchReport'
import MetadataFetchSummaryModal from '@/features/library/components/MetadataFetchSummaryModal.vue'
import { buildMetadataFailureCsv, cleanupExampleImageFolders } from '@/api/lora'
import { useToastStore } from '@/stores/toasts'
import type { HttpClient } from '@/api/http'

const wrappers: VueWrapper[] = []

function sampleSummary(overrides: Partial<MetadataFetchSummaryData> = {}): MetadataFetchSummaryData {
  return normalizeFetchSummary({
    success: true,
    updated: 7,
    processed: 12,
    total: 100,
    failure_count: 2,
    skipped_count: 3,
    elapsed_seconds: 12.4,
    failures: [
      { name: 'Alpha LoRA', error: 'HTTP 404' },
      { name: 'Beta "Pro"', error: 'Timeout "connect"' },
    ],
    ...overrides,
  })
}

function mountModal(summary: MetadataFetchSummaryData | null, open = true) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MetadataFetchSummaryModal, {
    attachTo: document.body,
    props: { open, summary },
    global: { plugins: [pinia] },
  })
  wrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('normalizeFetchSummary', () => {
  it('prefers numeric updated count over boolean success and maps numeric fields', () => {
    const summary = normalizeFetchSummary({
      success: true,
      updated: 42,
      processed: 50,
      total: 120,
      skipped_count: 4,
      offline_skipped: 2,
      not_processed: 1,
      elapsed_seconds: 8.5,
      failures: [],
    })
    expect(summary.succeeded).toBe(42)
    expect(summary.processed).toBe(50)
    expect(summary.total).toBe(120)
    expect(summary.skippedCount).toBe(4)
    expect(summary.offlineSkipped).toBe(2)
    expect(summary.notProcessed).toBe(1)
    expect(summary.elapsedSeconds).toBe(8.5)
  })

  it('falls back to numeric success for WS frame variant and never treats boolean true as count', () => {
    expect(normalizeFetchSummary({ success: 19 }).succeeded).toBe(19)
    expect(normalizeFetchSummary({ success: true }).succeeded).toBe(0)
    expect(normalizeFetchSummary({}).succeeded).toBe(0)
  })

  it('uses Math.max(failures.length, failure_count) so failedCount is never 0 when failures exist', () => {
    expect(normalizeFetchSummary({ failure_count: 0, failures: [{ name: 'A', error: 'E' }, { name: 'B', error: 'F' }] }).failedCount).toBe(2)
    expect(normalizeFetchSummary({ failure_count: 9, failures: [{ name: 'A', error: 'E' }] }).failedCount).toBe(9)
  })

  it('normalizes failure entries with Unknown defaults and filters non-objects', () => {
    const summary = normalizeFetchSummary({
      failures: [{ name: 'Model', error: 'Boom' }, { name: '', error: '' }, null, 'bad', {}],
    })
    expect(summary.failures).toEqual([
      { name: 'Model', error: 'Boom' },
      { name: 'Unknown', error: 'Unknown' },
      { name: 'Unknown', error: 'Unknown' },
    ])
    expect(summary.failedCount).toBe(3)
  })

  it('detects cancelled vs rate limited messages', () => {
    const cancelled = normalizeFetchSummary({ success: false, message: 'Operation cancelled' })
    expect(cancelled.cancelled).toBe(true)
    expect(cancelled.rateLimited).toBe(false)

    const limited = normalizeFetchSummary({ success: false, message: 'Rate limit detected. Pausing.' })
    expect(limited.rateLimited).toBe(true)
    expect(limited.cancelled).toBe(false)

    const cancelledWordWithTrue = normalizeFetchSummary({ success: true, message: 'Cancelled cleanup task' })
    expect(cancelledWordWithTrue.cancelled).toBe(false)
  })
})

describe('CSV and report builders', () => {
  it('builds classic CSV with BOM, escaped quotes and summary footer', () => {
    const summary = sampleSummary()
    const csv = buildMetadataFailureCsvText(summary)
    expect(csv).toBe(
      '\uFEFFModel Name,Error\n' +
        '"Alpha LoRA","HTTP 404"\n' +
        '"Beta ""Pro""","Timeout ""connect"""\n' +
        '\n# Summary: 7 success, 2 failed, 3 skipped, 12.4s\n' +
        '# Total scanned: 100\n',
    )
  })

  it('normalizes WS terminal frames with integer success counter and status-based flags', () => {
    const cancelled = normalizeFetchSummary({
      status: 'cancelled',
      success: 4,
      total: 10,
      processed: 5,
      failure_count: 1,
      skipped_count: 2,
      failures: [{ name: 'x', error: 'timeout' }],
    })
    expect(cancelled.cancelled).toBe(true)
    expect(cancelled.succeeded).toBe(4)
    expect(cancelled.failedCount).toBe(1)

    const limited = normalizeFetchSummary({ status: 'rate_limited', success: 2, total: 8, processed: 3, skipped_count: 5 })
    expect(limited.rateLimited).toBe(true)
    expect(limited.cancelled).toBe(false)
  })

  it('annotates CSV when failure detail rows are capped below failedCount', () => {
    const summary = normalizeFetchSummary({ updated: 0, failure_count: 25, failures: [{ name: 'only-row', error: 'e' }] })
    const csv = buildMetadataFailureCsvText(summary)
    expect(csv).toContain('# Note: failure detail rows above are capped at 1 of 25 failed items.\n')
  })

  it('falls back to total=processed and Unknown for empty csv cells', () => {
    const summary = normalizeFetchSummary({
      updated: 0,
      processed: 5,
      total: 0,
      elapsed_seconds: 2,
      failures: [{ name: '', error: '' }],
    })
    const csv = buildMetadataFailureCsvText(summary)
    expect(csv).toContain('"Unknown","Unknown"\n')
    expect(csv).toContain('# Total scanned: 5\n')
  })

  it('builds classic plain-text report block with failed items', () => {
    const summary = sampleSummary()
    const report = buildMetadataFetchReportText(summary)
    const lines = report.split('\n')
    expect(lines[0]).toBe('=== Metadata Refresh Report ===')
    expect(lines[1]).toMatch(/^Date: /)
    expect(lines.slice(2)).toEqual([
      'Duration: 12.4s',
      'Total scanned: 100',
      'Successfully updated: 7',
      'Failed: 2',
      'Skipped: 3',
      '',
      '--- Failed Items ---',
      '1. Alpha LoRA — HTTP 404',
      '2. Beta "Pro" — Timeout "connect"',
      '',
      '====================',
    ])
  })

  it('omits failed items section when failedCount is 0', () => {
    const summary = normalizeFetchSummary({ updated: 5, total: 5, skipped_count: 0, elapsed_seconds: 1 })
    const report = buildMetadataFetchReportText(summary)
    expect(report).not.toContain('--- Failed Items ---')
    expect(report.endsWith('Skipped: 0\n\n====================')).toBe(true)
  })

  it('buildMetadataFailureCsv keeps backward-compatible single-arg signature with classic header', () => {
    const csv = buildMetadataFailureCsv([{ name: 'A"B', error: 'bad' }])
    expect(csv.startsWith('\uFEFFModel Name,Error\n')).toBe(true)
    expect(csv).toContain('"A""B","bad"\n')
  })

  it('downloadTextFile works even when URL.createObjectURL is unavailable', () => {
    const originalCreate = URL.createObjectURL
    URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL
    try {
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
      expect(() => downloadTextFile('test.csv', 'abc', 'text/csv')).not.toThrow()
      expect(clickSpy).toHaveBeenCalledTimes(1)
    } finally {
      if (originalCreate) URL.createObjectURL = originalCreate
    }
  })

  it('cleanupExampleImageFolders posts to cleanup endpoint and returns raw body', async () => {
    const body = { success: false, partial_success: true, moved_total: 3, move_failures: 1 }
    const post = vi.fn().mockResolvedValue(body)
    const client = { post } as unknown as HttpClient
    const result = await cleanupExampleImageFolders(client)
    expect(result).toEqual(body)
    expect(post).toHaveBeenCalledWith('/api/lm/cleanup-example-image-folders', { body: {} })
  })
})

describe('MetadataFetchSummaryModal', () => {
  function q<T extends HTMLElement = HTMLElement>(testid: string): T {
    const el = document.querySelector<T>(`[data-testid="${testid}"]`)
    expect(el, `expected [data-testid="${testid}"] to exist`).toBeTruthy()
    return el!
  }
  function qa(testid: string): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`))
  }
  async function click(el: HTMLElement): Promise<void> {
    el.click()
    await nextTick()
    await flushPromises()
  }

  it('renders stats, failure rows, title and focuses Close on open', async () => {
    mountModal(sampleSummary())
    await flushPromises()
    await nextTick()

    expect(q('fetch-summary-modal')).toBeTruthy()
    expect(q('fetch-summary-overlay').classList.contains('bg-[var(--lm-overlay)]')).toBe(true)
    expect(q('fetch-summary-overlay').classList.contains('bg-black/55')).toBe(false)
    const statGrid = q('fetch-stat-updated').parentElement!.parentElement!
    expect(statGrid.classList.contains('sm:grid-cols-5')).toBe(true)
    expect(statGrid.classList.contains('sm:grid-cols-3')).toBe(false)
    expect(statGrid.children).toHaveLength(5)
    // Subtitle is a short scope phrase, never repeating stat card numbers.
    const subtitle = q('fetch-summary-subtitle').textContent?.trim() ?? ''
    expect(subtitle).toBe('CivitAI metadata refresh')
    expect(subtitle).not.toMatch(/\d/)
    expect(q('fetch-summary-modal').getAttribute('aria-label')).toBe('Metadata fetch report')
    expect(q('fetch-stat-updated').textContent).toBe('7')
    expect(q('fetch-stat-failed').textContent).toBe('2')
    expect(q('fetch-stat-failed').classList.contains('text-danger')).toBe(true)
    expect(q('fetch-stat-skipped').textContent).toBe('3')
    expect(q('fetch-stat-total').textContent).toBe('100')
    expect(q('fetch-stat-duration').textContent).toBe('12s')

    const rows = qa('fetch-failure-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('Alpha LoRA')
    expect(rows[0]!.textContent).toContain('HTTP 404')
    expect(rows[0]!.querySelector('[title="Alpha LoRA"]')).toBeTruthy()
    expect(rows[1]!.querySelector('[title=\'Timeout "connect"\']')).toBeTruthy()

    expect(document.activeElement).toBe(q('fetch-summary-close'))
  })

  it('shows rate-limit / cancelled titles and success state without Copy/CSV when no failures', () => {
    const limitedWrapper = mountModal(normalizeFetchSummary({ success: false, message: 'Rate limit detected', updated: 4, total: 20, failure_count: 1 }))
    expect(document.querySelector('[data-testid="fetch-summary-modal"] h2')?.textContent).toBe('Metadata fetch paused — rate limit')
    const limitedSubtitle = document.querySelector('[data-testid="fetch-summary-subtitle"]')?.textContent?.trim() ?? ''
    // Single rate-limit hint line without repeating the stat card numbers.
    expect(limitedSubtitle).toBe('CivitAI rate limit reached. Remaining items were deferred — retry later.')
    expect(limitedSubtitle).not.toContain('4')
    expect(limitedSubtitle).not.toContain('20')
    expect(document.body.textContent?.split('CivitAI rate limit reached')).toHaveLength(2)
    limitedWrapper.unmount()

    const cancelledWrapper = mountModal(normalizeFetchSummary({ success: false, message: 'Operation cancelled', updated: 4, total: 20 }))
    expect(document.querySelector('[data-testid="fetch-summary-modal"] h2')?.textContent).toBe('Metadata fetch cancelled')
    const cancelledSubtitle = document.querySelector('[data-testid="fetch-summary-subtitle"]')?.textContent?.trim() ?? ''
    expect(cancelledSubtitle).toBe('The operation was stopped before all items finished.')
    expect(cancelledSubtitle).not.toContain('4')
    cancelledWrapper.unmount()

    mountModal(normalizeFetchSummary({ updated: 15, total: 15, failure_count: 0, failures: [] }))
    expect(document.querySelector('[data-testid="fetch-summary-modal"] h2')?.textContent).toBe('Metadata fetch report')
    expect(q('fetch-summary-empty').textContent).toBe('All 15 items updated successfully')
    expect(document.querySelector('[data-testid="fetch-summary-copy"]')).toBeNull()
    expect(document.querySelector('[data-testid="fetch-summary-csv"]')).toBeNull()
  })

  it('renders nothing when open=false or summary is null', () => {
    mountModal(sampleSummary(), false)
    expect(document.querySelector('[data-testid="fetch-summary-overlay"]')).toBeNull()
    mountModal(null, true)
    expect(document.querySelector('[data-testid="fetch-summary-overlay"]')).toBeNull()
  })

  it('copies formatted report to clipboard and shows toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    mountModal(sampleSummary())
    const toastStore = useToastStore()
    await click(q('fetch-summary-copy'))

    expect(writeText).toHaveBeenCalledTimes(1)
    const copied = writeText.mock.calls[0]![0] as string
    expect(copied).toContain('=== Metadata Refresh Report ===')
    expect(copied).toContain('1. Alpha LoRA — HTTP 404')
    expect(toastStore.items.some((item) => item.message === 'Report copied to clipboard')).toBe(true)
  })

  it('falls back to textarea copy when clipboard.writeText rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const execCommand = vi.fn().mockReturnValue(true)
    ;(document as unknown as { execCommand: unknown }).execCommand = execCommand

    mountModal(sampleSummary())
    await click(q('fetch-summary-copy'))
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('downloads CSV with BOM and triggers toast on Download CSV click', async () => {
    const blobSpy = vi.fn().mockReturnValue('blob:mock-csv')
    const revokeSpy = vi.fn()
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    URL.createObjectURL = blobSpy
    URL.revokeObjectURL = revokeSpy
    let clickedDownload = ''
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clickedDownload = this.download
    })

    try {
      mountModal(sampleSummary())
      const toastStore = useToastStore()
      await click(q('fetch-summary-csv'))

      expect(blobSpy).toHaveBeenCalledTimes(1)
      const blob = blobSpy.mock.calls[0]![0] as Blob
      expect(blob.type).toBe('text/csv;charset=utf-8;')
      expect(clickedDownload).toMatch(/^metadata-refresh-failures-\d+\.csv$/)
      expect(revokeSpy).toHaveBeenCalledWith('blob:mock-csv')
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(toastStore.items.some((item) => item.message === 'CSV download started')).toBe(true)
      expect(await blob.text()).toContain('Model Name,Error')
    } finally {
      URL.createObjectURL = originalCreate
      URL.revokeObjectURL = originalRevoke
    }
  })

  it('emits close from Close, X and backdrop self-click (not inner click)', async () => {
    const wrapper = mountModal(sampleSummary())
    await click(q('fetch-summary-close'))
    expect(wrapper.emitted('close')).toHaveLength(1)

    await click(q('fetch-summary-x'))
    expect(wrapper.emitted('close')).toHaveLength(2)

    await click(q('fetch-summary-overlay'))
    expect(wrapper.emitted('close')).toHaveLength(3)

    await click(q('fetch-summary-modal'))
    expect(wrapper.emitted('close')).toHaveLength(3)
  })

  it('Escape emits close and blocks outer window bubble listeners; listener removed on close and unmount', async () => {
    const outerSpy = vi.fn()
    window.addEventListener('keydown', outerSpy)
    try {
      const wrapper = mountModal(sampleSummary())
      await flushPromises()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(outerSpy).not.toHaveBeenCalled()

      // Simulate parent closing modal -> listener removed so outer listener receives event again
      await wrapper.setProps({ open: false })
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(outerSpy).toHaveBeenCalledTimes(1)

      await wrapper.setProps({ open: true })
      wrapper.unmount()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(outerSpy).toHaveBeenCalledTimes(2)
    } finally {
      window.removeEventListener('keydown', outerSpy)
    }
  })

  it('traps Tab within dialog buttons wrapping first and last', async () => {
    mountModal(sampleSummary())
    await flushPromises()
    const first = q('fetch-summary-x')
    const last = q('fetch-summary-close')
    last.focus()
    expect(document.activeElement).toBe(last)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(first)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(last)
  })
})
