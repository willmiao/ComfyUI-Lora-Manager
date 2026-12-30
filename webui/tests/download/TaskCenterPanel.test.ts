import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import TaskCenterPanel, { formatRelativeTime } from '@/components/TaskCenterPanel.vue'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

let wrappers: VueWrapper[] = []
let pinia: ReturnType<typeof createPinia>

function task(id: string, overrides: Partial<TaskEntry> = {}): TaskEntry {
  return {
    id,
    kind: 'download',
    title: `Task ${id}`,
    status: 'running',
    progress: 25,
    createdAt: Date.now() - 1000,
    ...overrides,
  }
}

function mountPanel(open = true): VueWrapper {
  const wrapper = mount(TaskCenterPanel, {
    attachTo: document.body,
    props: { open },
    global: { plugins: [pinia] },
  })
  wrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('TaskCenterPanel', () => {
  it('shows only active tasks on Active tab, Cancel-only for downloads without canPause, and invokes cancel handler', async () => {
    const store = useTaskStore(pinia)
    const cancelSpy = vi.fn()
    store.upsert(task('run-1', { canCancel: true, canPause: false, detail: '45%' }))
    store.registerCancelHandler('run-1', cancelSpy)
    store.upsert(task('run-2', { status: 'paused', canPause: true, canCancel: false }))
    store.upsert(task('done-1', { status: 'completed' }))

    const wrapper = mountPanel()
    await nextTick()

    expect(wrapper.find('[data-testid="task-center-active-count"]').text()).toBe('2')
    const items = wrapper.findAll('[data-testid="task-center-item"]')
    expect(items).toHaveLength(2)

    const run1 = wrapper.find('[data-id="run-1"]')
    expect(run1.find('[data-testid="task-center-pause"]').exists()).toBe(false)
    expect(run1.find('[data-testid="task-center-cancel"]').exists()).toBe(true)

    await run1.find('[data-testid="task-center-cancel"]').trigger('click')
    await nextTick()
    expect(cancelSpy).toHaveBeenCalledTimes(1)

    expect(wrapper.findAll('[data-status="completed"]').length > 0 || wrapper.text().includes('Task done-1')).toBe(false)
  })

  it('toggles pause and resume through registered pause handler', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('pause-1', { canPause: true, canCancel: true }))
    store.registerPauseHandler('pause-1', () => {
      const current = store.items.find((t) => t.id === 'pause-1')
      store.patch('pause-1', { status: current?.status === 'paused' ? 'running' : 'paused' })
    })

    const wrapper = mountPanel()
    await nextTick()

    const pauseBtn = wrapper.find('[data-testid="task-center-pause"]')
    expect(pauseBtn.text()).toBe('Pause')
    await pauseBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="task-center-pause"]').text()).toBe('Resume')
    expect(wrapper.find('[data-testid="task-center-active-count"]').text()).toBe('1')

    await wrapper.find('[data-testid="task-center-pause"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="task-center-pause"]').text()).toBe('Pause')
  })

  it('renders history items with statuses and Retry only for registered handlers', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('done-1', { status: 'running' }))
    store.upsert(task('done-2', { title: 'Failed scan', status: 'running' }))
    store.patch('done-1', { status: 'completed' })
    store.patch('done-2', { status: 'error', errorText: 'Network down' })
    expect(store.history).toHaveLength(2)

    const retrySpy = vi.fn()
    store.registerRetryHandler('done-2', retrySpy)

    const wrapper = mountPanel()
    await nextTick()
    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')

    const items = wrapper.findAll('[data-testid="task-center-history-item"]')
    expect(items).toHaveLength(2)
    expect(wrapper.find('[data-status="completed"]').exists()).toBe(true)
    expect(wrapper.find('[data-status="error"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Network down')

    const retryButtons = wrapper.findAll('[data-testid="task-center-retry"]')
    expect(retryButtons).toHaveLength(1)
    await retryButtons[0]!.trigger('click')
    await nextTick()
    expect(retrySpy).toHaveBeenCalledTimes(1)
  })

  it('shows empty states for Active and History tabs', async () => {
    const wrapper = mountPanel()
    await nextTick()
    expect(wrapper.find('[data-testid="task-center-empty"]').exists()).toBe(true)

    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')
    expect(wrapper.find('[data-testid="task-center-history-empty"]').exists()).toBe(true)
  })

  it('emits close from close button and Escape only while open, and renders classic links', async () => {
    const wrapper = mountPanel(false)
    await nextTick()
    expect(wrapper.find('[data-testid="task-center"]').exists()).toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ open: true })
    expect(wrapper.find('[data-testid="task-center-classic-downloads"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="task-center-app-updates"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="task-center-open-download-wizard"]').exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.find('[data-testid="task-center-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('exposes dialog semantics and closes on Escape in capture before background bubble handlers', async () => {
    const trigger = document.createElement('button')
    trigger.dataset.testid = 'header-task-center-trigger'
    document.body.appendChild(trigger)

    // Simulate LibraryView's earlier-registered window bubble Escape listener exiting bulkMode.
    let backgroundEscapeCount = 0
    const bubbleListener = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) backgroundEscapeCount++
    }
    window.addEventListener('keydown', bubbleListener)

    const wrapper = mountPanel(true)
    await nextTick()
    const root = wrapper.get('[data-testid="task-center"]')
    expect(root.attributes('role')).toBe('dialog')
    expect(root.attributes('data-state')).toBe('open')
    expect(root.attributes('aria-label')).toBe('Tasks')
    expect(root.element.closest('[role="dialog"]')).toBe(root.element)
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBe(root.element)

    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(event)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(event.defaultPrevented).toBe(true)
    expect(backgroundEscapeCount).toBe(0)
    expect(document.activeElement).toBe(trigger)

    // Does not close when a modal dialog with aria-modal is open above it.
    const modal = document.createElement('div')
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    document.body.appendChild(modal)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    modal.remove()

    window.removeEventListener('keydown', bubbleListener)
    trigger.remove()
  })

  it('formats relative timestamps and renders history error text with semantic text-danger', async () => {
    const now = new Date('2026-12-23T12:00:00Z').getTime()
    expect(formatRelativeTime(now - 10_000, now)).toBe('Just now')
    expect(formatRelativeTime(now - 120_000, now)).toBe('2m ago')
    expect(formatRelativeTime(now - 5 * 3_600_000, now)).toBe('5h ago')
    expect(formatRelativeTime(now - 3 * 86_400_000, now)).toBe('3d ago')
    expect(formatRelativeTime(now - 10 * 86_400_000, now)).not.toBe('')
    expect(formatRelativeTime(Number.NaN, now)).toBe('')

    vi.spyOn(Date, 'now').mockReturnValue(now)
    const store = useTaskStore(pinia)
    store.upsert(task('err-h', { createdAt: now - 120_000 }))
    store.patch('err-h', { status: 'error', errorText: 'Network down' })

    const wrapper = mountPanel()
    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')
    const item = wrapper.find('[data-testid="task-center-history-item"]')
    expect(item.find('[data-testid="task-center-history-detail"]').classes()).toContain('text-danger')
    expect(item.find('[data-testid="task-center-history-time"]').text()).toBe('2m ago')
  })

  it('Clear completed button clears persisted history while keeping active tasks and uses 4px progress bar', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('run-keep', { status: 'running', canCancel: true, progress: 30 }))
    store.upsert(task('done-clear', { status: 'completed', progress: 100 }))

    const wrapper = mountPanel()
    await nextTick()
    const barTrack = wrapper.find('[data-testid="task-center-item"] .h-1')
    expect(barTrack.exists()).toBe(true)

    const clearBtn = () => wrapper.find<HTMLButtonElement>('[data-testid="task-center-clear-completed"]')
    expect(clearBtn().text()).toBe('Clear finished')
    expect(clearBtn().element.disabled).toBe(false)
    await clearBtn().trigger('click')
    await nextTick()

    expect(store.history).toHaveLength(0)
    expect(store.items.map((t) => t.id)).toEqual(['run-keep'])
    expect(clearBtn().element.disabled).toBe(true)

    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')
    expect(wrapper.find('[data-testid="task-center-history-empty"]').exists()).toBe(true)
  })

  it('keeps failures after Clear finished and disables the action when only non-completed history remains', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('failed-keep', { status: 'error', errorText: 'boom' }))
    store.upsert(task('done-remove', { status: 'completed', progress: 100 }))

    const wrapper = mountPanel()
    await nextTick()
    const clearBtn = () => wrapper.find<HTMLButtonElement>('[data-testid="task-center-clear-completed"]')
    expect(clearBtn().element.disabled).toBe(false)
    await clearBtn().trigger('click')
    await nextTick()

    expect(store.history.map((entry) => entry.id)).toEqual(['failed-keep'])
    expect(clearBtn().element.disabled).toBe(true)
    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')
    expect(wrapper.find('[data-testid="task-center-history-item"]').text()).toContain('boom')
  })

  it('disables Retry for a terminal entry while another task of the same kind is active', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('agent-active', { kind: 'agent', status: 'running' }))
    store.upsert(task('agent-failed', { kind: 'agent', status: 'error', errorText: 'boom' }))
    store.registerRetryHandler('agent-failed', () => {})
    const wrapper = mountPanel()
    await nextTick()
    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')
    const retry = wrapper.find<HTMLButtonElement>('[data-testid="task-center-retry"]')
    expect(retry.exists()).toBe(true)
    expect(retry.element.disabled).toBe(true)
  })

  it('disables Clear completed initially when history is empty', async () => {
    const wrapper = mountPanel()
    await nextTick()
    expect(wrapper.find<HTMLButtonElement>('[data-testid="task-center-clear-completed"]').element.disabled).toBe(true)
  })

  it('links tabs to tabpanels and supports arrow/Home keyboard switching', async () => {
    const wrapper = mountPanel()
    await nextTick()
    const activeTab = wrapper.get<HTMLButtonElement>('#task-center-tab-active')
    const historyTab = wrapper.get<HTMLButtonElement>('#task-center-tab-history')
    expect(activeTab.attributes('aria-controls')).toBe('task-center-panel-active')
    expect(activeTab.attributes('tabindex')).toBe('0')
    expect(historyTab.attributes('tabindex')).toBe('-1')
    expect(wrapper.find('#task-center-panel-active').attributes('role')).toBe('tabpanel')

    await activeTab.trigger('keydown', { key: 'ArrowRight' })
    await nextTick()
    expect(historyTab.attributes('aria-selected')).toBe('true')
    expect(historyTab.attributes('tabindex')).toBe('0')
    expect(document.activeElement).toBe(historyTab.element)
    expect(wrapper.find('#task-center-panel-history').attributes('role')).toBe('tabpanel')

    await historyTab.trigger('keydown', { key: 'Home' })
    await nextTick()
    expect(activeTab.attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(activeTab.element)
  })

  it('restores focus to the Bell trigger after closing with the close button', async () => {
    const trigger = document.createElement('button')
    trigger.dataset.testid = 'header-task-center-trigger'
    document.body.appendChild(trigger)
    const wrapper = mountPanel()
    await nextTick()
    await wrapper.get('[data-testid="task-center-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(document.activeElement).toBe(trigger)
  })

  it('dismisses a single History row and renders task counters and byte labels', async () => {
    const store = useTaskStore(pinia)
    store.upsert(task('run-metrics', {
      status: 'running',
      bytesLabel: '12.5 MB / 40 MB · 2.0 MB/s',
      counters: { ok: 4, fail: 1, skip: 2 },
    }))
    store.upsert(task('done-metrics', {
      status: 'completed',
      bytesLabel: '40 MB',
      counters: { ok: 10, fail: 0 },
      createdAt: Date.now() - 500,
    }))
    store.upsert(task('err-keep', { status: 'error', errorText: 'keep me', createdAt: Date.now() - 600 }))

    const wrapper = mountPanel()
    await nextTick()
    expect(wrapper.find('[data-testid="task-center-item"]').text()).toContain('12.5 MB / 40 MB')
    expect(wrapper.find('[data-testid="task-center-item"]').text()).toContain('OK 4')
    expect(wrapper.find('[data-testid="task-center-item"]').text()).toContain('Skip 2')

    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')
    expect(wrapper.findAll('[data-testid="task-center-history-dismiss"]')).toHaveLength(2)
    expect(wrapper.text()).toContain('OK 10')
    const target = wrapper.findAll('[data-testid="task-center-history-item"]').find((item) => item.text().includes('Task done-metrics'))!
    await target.find('[data-testid="task-center-history-dismiss"]').trigger('click')
    await nextTick()
    expect(store.history.some((entry) => entry.id === 'done-metrics')).toBe(false)
    expect(store.history.some((entry) => entry.id === 'err-keep')).toBe(true)
  })
})
