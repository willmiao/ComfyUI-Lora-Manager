import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import TaskDock from '@/components/TaskDock.vue'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { useSelectionStore } from '@/stores/selection'
import { setI18nMessagesForTests } from '@/i18n'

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
  setI18nMessagesForTests('en', {})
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
    expect(qAll('task-progress-indeterminate').length).toBe(1)
  })

  it('omits Cancel for completed tasks and Clear done removes them', async () => {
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
