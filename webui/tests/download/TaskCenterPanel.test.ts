import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import TaskCenterPanel from '@/components/TaskCenterPanel.vue'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { setI18nMessagesForTests } from '@/i18n'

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
  setI18nMessagesForTests('en', {})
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
})
