import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import LogsDialog from '@/components/LogsDialog.vue'
import { fetchRuntimeLogs, type RuntimeLogEntry, type RuntimeLogsResponse } from '@/api/logs'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/logs', () => ({
  fetchRuntimeLogs: vi.fn(),
}))

const mockedFetch = vi.mocked(fetchRuntimeLogs)

function makeEntry(id: number, message: string, level = 'INFO'): RuntimeLogEntry {
  return {
    id,
    ts: 1767000000 + id,
    level,
    logger: 'py.services.demo',
    source: 'services/demo.py',
    message,
  }
}

function makeResponse(
  entries: RuntimeLogEntry[],
  overrides: Partial<RuntimeLogsResponse> = {},
): RuntimeLogsResponse {
  const lastId = entries.length ? entries[entries.length - 1].id : 0
  return {
    success: true,
    entries,
    next_since: lastId,
    last_id: lastId,
    first_id: entries[0]?.id ?? 0,
    total_buffered: entries.length,
    capacity: 5000,
    reset: false,
    ...overrides,
  }
}

function q<T extends HTMLElement = HTMLElement>(testid: string): T {
  const el = document.body.querySelector(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`Missing element ${testid}`)
  return el as T
}

let wrapper: VueWrapper | null = null

beforeEach(() => {
  vi.useFakeTimers()
  mockedFetch.mockReset()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  document.body.innerHTML = ''
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('LogsDialog', () => {
  it('loads initial logs, renders entries, and re-queries with new level filter', async () => {
    mockedFetch.mockResolvedValueOnce(
      makeResponse([makeEntry(1, 'Started'), makeEntry(2, 'Target exists conflict', 'WARNING')]),
    )
    wrapper = mount(LogsDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()

    expect(mockedFetch).toHaveBeenNthCalledWith(
      1,
      { since: 0, level: 'INFO', q: undefined, limit: 1000 },
      undefined,
      expect.any(AbortSignal),
    )
    expect(document.body.querySelectorAll('[data-testid="logs-row"]')).toHaveLength(2)
    expect(q('logs-list').textContent).toContain('Target exists conflict')

    mockedFetch.mockResolvedValueOnce(
      makeResponse([makeEntry(3, 'Hard failure', 'ERROR')], { next_since: 3, last_id: 3 }),
    )
    q('logs-level-error').click()
    await flushPromises()

    expect(mockedFetch).toHaveBeenLastCalledWith(
      { since: 0, level: 'ERROR', q: undefined, limit: 1000 },
      undefined,
      expect.any(AbortSignal),
    )
    expect(document.body.querySelectorAll('[data-testid="logs-row"]')).toHaveLength(1)
    expect(q('logs-list').textContent).toContain('Hard failure')
  })

  it('distinguishes an empty log buffer from a filter that matches nothing', async () => {
    mockedFetch.mockResolvedValueOnce(
      makeResponse([], { total_buffered: 0, capacity: 5000 }),
    )
    wrapper = mount(LogsDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()
    expect(q('logs-empty').textContent).toContain('No log entries yet')
    expect(q('logs-empty').textContent).toContain('Run an operation')
    expect(q('logs-empty').textContent).not.toContain('No log entries match')

    mockedFetch.mockResolvedValueOnce(
      makeResponse([], { total_buffered: 5, capacity: 5000 }),
    )
    q('logs-level-error').click()
    await flushPromises()
    expect(q('logs-empty').textContent).toContain('No log entries match')
    expect(q('logs-empty').textContent).toContain('Try a different log level or search term.')
    expect(q('logs-empty').textContent).not.toContain('Run an operation')
  })

  it('polls incrementally while live, appends new entries, and stops after closing', async () => {
    mockedFetch.mockResolvedValueOnce(
      makeResponse([makeEntry(10, 'Initial entry')], { next_since: 10, last_id: 10 }),
    )
    wrapper = mount(LogsDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()

    mockedFetch.mockResolvedValueOnce(
      makeResponse([makeEntry(11, 'Incremental warning', 'WARNING')], {
        next_since: 11,
        last_id: 11,
        total_buffered: 11,
      }),
    )
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()

    expect(mockedFetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ since: 10 }),
      undefined,
      expect.any(AbortSignal),
    )
    expect(document.body.querySelectorAll('[data-testid="logs-row"]')).toHaveLength(2)

    // Clear view hides existing rows; only newer entries arrive on next poll.
    q('logs-clear-view').click()
    await flushPromises()
    expect(document.body.querySelectorAll('[data-testid="logs-row"]')).toHaveLength(0)
    mockedFetch.mockResolvedValueOnce(
      makeResponse([makeEntry(12, 'After clear')], { next_since: 12, last_id: 12 }),
    )
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(q('logs-list').textContent).toContain('After clear')
    expect(q('logs-list').textContent).not.toContain('Initial entry')

    await wrapper.setProps({ open: false })
    const callsAtClose = mockedFetch.mock.calls.length
    await vi.advanceTimersByTimeAsync(10000)
    expect(mockedFetch.mock.calls.length).toBe(callsAtClose)
  })

  it('debounces search input and replaces entries on server reset flag', async () => {
    mockedFetch.mockResolvedValueOnce(makeResponse([makeEntry(1, 'Alpha')]))
    wrapper = mount(LogsDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()

    mockedFetch.mockResolvedValueOnce(
      makeResponse([makeEntry(8, 'Search hit Alpha')], { next_since: 8, last_id: 8 }),
    )
    const input = q<HTMLInputElement>('logs-search')
    input.value = 'Alpha'
    input.dispatchEvent(new Event('input'))
    await vi.advanceTimersByTimeAsync(260)
    await flushPromises()

    expect(mockedFetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ since: 0, q: 'Alpha' }),
      undefined,
      expect.any(AbortSignal),
    )
    expect(q('logs-list').textContent).toContain('Search hit Alpha')

    // Simulate cursor eviction: server responds reset=true with fresh tail.
    mockedFetch.mockResolvedValueOnce(
      makeResponse([makeEntry(9, 'Fresh tail after reset')], { reset: true, next_since: 9, last_id: 9 }),
    )
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(document.body.querySelectorAll('[data-testid="logs-row"]')).toHaveLength(1)
    expect(q('logs-list').textContent).toContain('Fresh tail after reset')
  })

  it('closes on Escape without leaking key handling to underlying views', async () => {
    mockedFetch.mockResolvedValueOnce(makeResponse([]))
    const outerHit = vi.fn()
    window.addEventListener('keydown', outerHit)
    wrapper = mount(LogsDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(outerHit).not.toHaveBeenCalled()
    window.removeEventListener('keydown', outerHit)
  })
})
