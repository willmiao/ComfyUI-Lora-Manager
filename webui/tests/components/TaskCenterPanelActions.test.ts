import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import TaskCenterPanel from '@/components/TaskCenterPanel.vue'
import { useTaskStore } from '@/stores/tasks'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('TaskCenterPanel result action buttons', () => {
  it('renders action buttons on Active and History rows and invokes the exact row handler', async () => {
    const tasks = useTaskStore()
    tasks.upsert({ id: 'r1', kind: 'bulk', title: 'Run 1', status: 'completed', createdAt: 100, actionLabel: 'View report', actionHistoryKey: 'k1' })
    tasks.upsert({ id: 'r1', kind: 'bulk', title: 'Run 1', status: 'completed', createdAt: 200, actionLabel: 'View report', actionHistoryKey: 'k2' })
    const opened: string[] = []
    tasks.registerActionHandler('r1', () => opened.push('k1'), 'k1')
    tasks.registerActionHandler('r1', () => opened.push('k2'), 'k2')

    const wrapper = mount(TaskCenterPanel, { props: { open: true } })
    await wrapper.get('[data-testid="task-center-tab-history"]').trigger('click')
    const buttons = wrapper.findAll('[data-testid="task-center-history-action"]')
    expect(buttons.length).toBe(2)
    // History is newest-first: buttons[0] is createdAt=200 (k2), buttons[1] is createdAt=100 (k1).
    await buttons[0].trigger('click')
    await buttons[1].trigger('click')
    expect(opened).toEqual(['k2', 'k1'])
    wrapper.unmount()
  })
})
