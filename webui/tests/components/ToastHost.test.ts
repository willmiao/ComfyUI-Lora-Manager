import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ToastHost from '@/components/ToastHost.vue'
import { useToastStore } from '@/stores/toasts'

afterEach(() => { document.body.innerHTML = '' })

describe('ToastHost action button', () => {
  it('renders action button, invokes onAction and dismisses toast', async () => {
    setActivePinia(createPinia())
    const onAction = vi.fn()
    const store = useToastStore()
    const wrapper = mount(ToastHost, { attachTo: document.body })
    store.info('3 models deleted', { actionLabel: 'Undo', onAction, duration: 0 })
    await wrapper.vm.$nextTick()
    const btn = document.body.querySelector<HTMLButtonElement>('[data-testid^="toast-action-"]')!
    expect(btn?.textContent).toContain('Undo')
    btn.click()
    await wrapper.vm.$nextTick()
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(store.items).toHaveLength(0)
    wrapper.unmount()
  })
})
