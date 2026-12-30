import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import TaskDock from '@/components/TaskDock.vue'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { useSelectionStore } from '@/stores/selection'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

let wrappers: VueWrapper[] = []
let pinia: ReturnType<typeof createPinia>

function task(id: string, overrides: Partial<TaskEntry> = {}): TaskEntry {
  return {
    id,
    kind: 'bulk',
    title: `Bulk ${id}`,
    status: 'running',
    progress: 40,
    canCancel: true,
    createdAt: Date.now(),
    ...overrides,
  }
}

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDock(): VueWrapper {
  const wrapper = mount(TaskDock, {
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('TaskDock', () => {
  it('renders nothing when there are no tasks', async () => {
    mountDock()
    await settle()
    expect(document.body.querySelector('[data-testid="task-dock"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="task-dock-collapsed"]')).toBeNull()
  })

  it('labels a paused-only collapsed dock as paused and hides the running spinner', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('paused-only', { status: 'paused', canPause: true, canCancel: false }))
    store.setCollapsed(true)
    mountDock()
    await settle()

    expect(q('task-dock-collapsed-active').textContent).toContain('Paused')
    expect(document.body.querySelector('[data-testid="task-dock-collapsed-spinner"]')).toBeNull()
  })

  it('renders a running card with progress bar and Cancel calls store.cancelTask', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('run-1', { progress: 42, counters: { ok: 4, fail: 1 }, detail: '5 / 10' }))
    const cancelSpy = vi.spyOn(store, 'cancelTask').mockResolvedValue(undefined)

    mountDock()
    await settle()

    const dock = q('task-dock')
    expect(dock.className).toContain('rounded-xl')
    expect(dock.className).toContain('border-line-strong')
    expect(dock.className).toContain('bg-surface')
    expect(q('task-dock-active-count').textContent?.trim()).toBe('1')

    const cards = qAll('task-card')
    expect(cards).toHaveLength(1)
    expect(cards[0]?.dataset.taskId).toBe('run-1')
    expect(cards[0]?.dataset.status).toBe('running')
    expect(q('task-progress-text').textContent?.trim()).toBe('42%')
    const bar = q('task-progress-bar')
    expect(bar.style.width).toBe('42%')
    expect(dock.textContent).toContain('OK 4 · Fail 1')

    ;(cards[0]?.querySelector('[data-testid="task-cancel"]') as HTMLButtonElement).click()
    await settle()
    expect(cancelSpy).toHaveBeenCalledWith('run-1')

    // Indeterminate mode renders the animated bar.
    store.upsert(task('ind-1', { progress: null, canCancel: false }))
    await settle()
    const indeterminate = q('task-progress-indeterminate')
    expect(qAll('task-progress-indeterminate').length).toBe(1)
    expect(indeterminate.className).toContain('lm-indeterminate-bar')
    expect(indeterminate.className).not.toContain('w-2/5')
  })

  it('omits Cancel for completed tasks and Clear finished removes them', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('c1', { status: 'completed', progress: 100, canCancel: false }))
    store.upsert(task('r1', { status: 'running', canCancel: true }))

    mountDock()
    await settle()

    const completedCard = qAll('task-card').find((el) => el.dataset.taskId === 'c1')!
    expect(completedCard.querySelector('[data-testid="task-cancel"]')).toBeNull()
    expect(completedCard.querySelector('[data-testid="task-dismiss"]')).not.toBeNull()

    q('task-dock-clear').click()
    await settle()
    expect(store.items.map((item) => item.id)).toEqual(['r1'])
    expect(qAll('task-card')).toHaveLength(1)
  })

  it('only renders dismiss X on finished tasks (completed/error/cancelled), never running or paused', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('running', { status: 'running' }))
    store.upsert(task('paused', { status: 'paused', canPause: true }))
    store.upsert(task('completed', { status: 'completed', canCancel: false }))
    store.upsert(task('error', { status: 'error', canCancel: false }))
    store.upsert(task('cancelled', { status: 'cancelled', canCancel: false }))

    mountDock()
    await settle()

    const cardFor = (id: string) =>
      qAll('task-card').find((el) => el.dataset.taskId === id)!
    for (const id of ['running', 'paused']) {
      expect(cardFor(id).querySelector('[data-testid="task-dismiss"]')).toBeNull()
    }
    for (const id of ['completed', 'error', 'cancelled']) {
      expect(cardFor(id).querySelector('[data-testid="task-dismiss"]')).not.toBeNull()
    }

    // store.remove itself also refuses non-terminal tasks.
    expect(store.remove('running')).toBe(false)
    expect(store.items.some((t) => t.id === 'running')).toBe(true)

    ;(cardFor('error').querySelector('[data-testid="task-dismiss"]') as HTMLButtonElement).click()
    await settle()
    expect(store.items.some((t) => t.id === 'error')).toBe(false)
  })

  it('lifts above the bulk bar in bulkMode and toggles collapse pill both ways', async () => {
    const store = useTaskStore(pinia)
    const selection = useSelectionStore(pinia)
    store.upsert(task('t1'))

    mountDock()
    await settle()

    const root = q('task-dock-root')
    expect(root.className).toContain('bottom-5')
    expect(root.className).toContain('right-5')
    expect(root.className).toContain('z-[135]')

    // No floating bulk bar anymore — dock stays anchored at bottom-5.
    selection.bulkMode = true
    await settle()
    expect(root.className).toContain('bottom-5')
    expect(root.className).not.toContain('bottom-[78px]')

    q('task-dock-collapse').click()
    await settle()
    expect(store.collapsed).toBe(true)
    expect(document.body.querySelector('[data-testid="task-dock"]')).toBeNull()
    const pill = q('task-dock-collapsed')
    expect(pill.textContent).toContain('1')
    expect(pill.textContent?.toLowerCase()).toContain('task')

    pill.click()
    await settle()
    expect(store.collapsed).toBe(false)
    expect(document.body.querySelector('[data-testid="task-dock"]')).not.toBeNull()
  })
})

describe('TaskDock finished status honesty', () => {
  it('renders Failed status without pulsing progress bar and never duplicates identical detail/errorText', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useTaskStore()
    store.upsert({ id: 'err1', kind: 'download', title: 'Model A', status: 'error', progress: null, detail: 'Boom failed', errorText: 'Boom failed', canCancel: false, createdAt: Date.now() })
    const w = mount(TaskDock, { global: { plugins: [pinia] } })
    wrappers.push(w)
    await nextTick()
    const cards = document.querySelectorAll('[data-testid="task-card"]')
    const card = cards[cards.length - 1]!
    expect(card.querySelector('[data-testid="task-finished-status"]')?.textContent?.trim()).toBe('Failed')
    expect(card.querySelector('[data-testid="task-progress-indeterminate"]')).toBeNull()
    expect(card.querySelector('[data-testid="task-progress-bar"]')).toBeNull()
    const occurrences = (card.textContent || '').split('Boom failed').length - 1
    expect(occurrences).toBe(1)
  })
})

describe('TaskDock F07 M5 controls and collapsed progress', () => {
  it('localizes Pause/Resume and shows spinner + Running label instead of jumping per-file averages in collapsed pill', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('p1', { status: 'paused', progress: 40, canPause: true }))
    store.upsert(task('r1', { status: 'running', progress: 60, canPause: true }))
    store.registerPauseHandler('p1', () => {})
    store.registerPauseHandler('r1', () => {})

    mountDock()
    await settle()

    const pauseButtons = qAll('task-pause')
    expect(pauseButtons[0]?.textContent?.trim()).toBe('Resume')
    expect(pauseButtons[1]?.textContent?.trim()).toBe('Pause')

    store.patch('p1', { status: 'running' })
    q('task-dock-collapse').click()
    await settle()
    const pill = q('task-dock-collapsed')
    expect(pill.textContent).toContain('2')
    expect(q('task-dock-collapsed-active').textContent).toContain('Running')
    expect(document.body.querySelector('[data-testid="task-dock-collapsed-spinner"]')).not.toBeNull()
    // Never show averaged per-file progress that jumps 0->90->0 during sequential batches.
    expect(pill.textContent).not.toContain('%')

    // Indeterminate active tasks still show clear running state.
    store.patch('p1', { progress: null })
    store.patch('r1', { progress: null })
    await settle()
    expect(q('task-dock-collapsed-active').textContent).toContain('Running')

    // Once nothing is active, pill returns to plain task count without spinner or Running label.
    store.patch('p1', { status: 'completed' })
    store.patch('r1', { status: 'completed' })
    await settle()
    expect(document.body.querySelector('[data-testid="task-dock-collapsed-spinner"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="task-dock-collapsed-active"]')).toBeNull()
  })

  it('renders Retry on failed task cards when a retry handler is registered', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('err-dl', { kind: 'download', status: 'error', progress: null, errorText: 'HTTP 500', canCancel: false }))
    const retrySpy = vi.fn().mockResolvedValue(undefined)
    store.registerRetryHandler('err-dl', retrySpy)

    mountDock()
    await settle()

    const btn = q<HTMLButtonElement>('task-retry')
    btn.click()
    await settle()
    expect(retrySpy).toHaveBeenCalledTimes(1)
    expect(retrySpy.mock.calls[0]?.[0]?.id).toBe('err-dl')
  })
})

describe('TaskDock actionLabel action button', () => {
  it('renders actionLabel button when handler is registered and runs handler on click', async () => {
    const store = useTaskStore(pinia)
    const spy = vi.fn()
    store.upsert(task('ao-1', { status: 'completed', actionLabel: 'Summary' }))
    store.registerActionHandler('ao-1', spy)
    const w = mountDock()
    await settle()

    const btn = document.body.querySelector<HTMLButtonElement>('[data-testid="task-card"][data-task-id="ao-1"] [data-testid="task-action"]')!
    expect(btn).toBeTruthy()
    expect(btn.textContent).toContain('Summary')
    btn.click()
    expect(spy).toHaveBeenCalledTimes(1)

    store.remove('ao-1')
    expect(store.items.some((entry) => entry.id === 'ao-1')).toBe(false)
    expect(store.hasActionHandler('ao-1')).toBe(true) // still reachable from History
    store.clearCompleted()
    expect(store.hasActionHandler('ao-1')).toBe(false)
    w.unmount()
  })
})

describe('TaskDock rate limit status', () => {
  it('renders Rate limited in amber instead of red Failed for rate_limited tasks', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('meta-rl', { kind: 'metadata', status: 'rate_limited', progress: 40, canCancel: false }))
    mountDock()
    await settle()
    const el = document.querySelector('[data-task-id="meta-rl"] [data-testid="task-finished-status"]')
    expect(el?.textContent).toBe('Rate limited')
    expect(el?.className).toContain('text-amber')
    expect(el?.textContent).not.toBe('Failed')
  })
})

describe('TaskDock Batch 3 hierarchy and Bell mutual exclusion', () => {
  it('renders Running/Paused labels in Inter (non-mono) and raises card action buttons to lm-t-label', async () => {
    const { useUiStore } = await import('@/stores/ui')
    const store = useTaskStore(pinia)
    useUiStore(pinia)
    store.upsert(task('r1', { status: 'running', canPause: true, canCancel: true }))
    store.upsert(task('p1', { status: 'paused', canPause: true, canCancel: false }))
    store.upsert(task('e1', { status: 'error', progress: null, canCancel: false }))
    store.registerRetryHandler('e1', () => {})
    store.upsert(task('a1', { status: 'completed', progress: 100, canCancel: false, actionLabel: 'View report' }))
    store.registerActionHandler('a1', () => {})

    mountDock()
    await settle()

    const statusLabels = qAll('task-status-label')
    expect(statusLabels.map((el) => el.textContent?.trim())).toEqual(['Running', 'Paused'])
    for (const el of statusLabels) {
      expect(el.classList.contains('font-sans')).toBe(true)
      expect(el.classList.contains('font-mono')).toBe(false)
    }

    for (const testId of ['task-pause', 'task-cancel', 'task-retry', 'task-action']) {
      const btn = q(testId)
      expect(btn.classList.contains('lm-t-label')).toBe(true)
      expect(btn.classList.contains('lm-t-meta')).toBe(false)
    }

    // Unified clear label across Dock and Bell panel.
    expect(q('task-dock-clear').textContent?.trim()).toBe('Clear finished')

    // Metadata card detail does not repeat "N handled" when detail is absent; genuine error detail still renders.
    expect(document.body.querySelector('[data-task-id="a1"]')?.textContent).not.toContain('handled')
  })

  it('expanding TaskDock closes an open Bell TaskCenter without loops', async () => {
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore(pinia)
    const store = useTaskStore(pinia)
    store.upsert(task('t1'))
    store.setCollapsed(true)
    ui.taskCenterOpen = true

    mountDock()
    await settle()

    // Dock is collapsed so capsule renders.
    const pill = q('task-dock-collapsed')
    expect(ui.taskCenterOpen).toBe(true)

    pill.click()
    await settle()
    expect(store.collapsed).toBe(false)
    expect(ui.taskCenterOpen).toBe(false)

    // Programmatic expand path also closes Bell.
    store.setCollapsed(true)
    ui.taskCenterOpen = true
    await settle()
    store.setCollapsed(false)
    await settle()
    expect(store.collapsed).toBe(false)
    expect(ui.taskCenterOpen).toBe(false)
  })
})

describe('TaskDock collapse ownership', () => {
  it('collapses only while the detail overlay is open and restores the previous layout afterward', async () => {
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore(pinia)
    const store = useTaskStore(pinia)
    store.upsert(task('t1'))

    mountDock()
    await settle()
    expect(document.body.querySelector('[data-testid="task-dock"]')).not.toBeNull()

    ui.detailOverlayOpen = true
    await settle()
    expect(store.collapsed).toBe(true)
    expect(store.collapsedByUser).toBe(false)
    expect(document.body.querySelector('[data-testid="task-dock-collapsed"]')).not.toBeNull()

    ui.detailOverlayOpen = false
    await settle()
    expect(store.collapsed).toBe(false)
    expect(document.body.querySelector('[data-testid="task-dock"]')).not.toBeNull()
  })

  it('starts a new task expanded when the user never collapsed the dock', async () => {
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore(pinia)
    const store = useTaskStore(pinia)
    mountDock()
    await settle()

    // A previous detail overlay session must not leave a sticky collapse behind.
    ui.detailOverlayOpen = true
    await settle()
    ui.detailOverlayOpen = false
    await settle()

    store.upsert(task('fresh'))
    await settle()
    expect(store.collapsed).toBe(false)
    expect(document.body.querySelector('[data-testid="task-dock"]')).not.toBeNull()
  })
})
