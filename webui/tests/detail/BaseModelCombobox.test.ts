import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import BaseModelCombobox from '@/features/detail/components/BaseModelCombobox.vue'
import { resetI18n } from '../components/fixtures'

const fetchBaseModels = vi.fn().mockResolvedValue([{ name: 'Pony' }, { name: 'Pony V7' }, { name: 'Illustrious' }])

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  fetchBaseModels: (...args: unknown[]) => fetchBaseModels(...args),
}))

async function settle(): Promise<void> {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  await nextTick()
}

describe('BaseModelCombobox shared inline editor', () => {
  beforeEach(() => {
    resetI18n()
    document.body.innerHTML = ''
  })

  it('renders filename Suggested group, selects keyboard option, and emits submit when closed', async () => {
    const wrapper = mount(BaseModelCombobox, {
      props: { modelValue: '', inferenceText: 'pony_lora.safetensors', inputTestid: 'detail-base-input' },
      attachTo: document.body,
    })
    await settle()

    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await settle()
    expect(input.attributes('aria-expanded')).toBe('true')
    const listbox = wrapper.get('[role="listbox"]')
    expect(listbox.text()).toContain('Suggested')
    expect(listbox.text()).toContain('Pony')

    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['Pony V7'])
    expect(input.attributes('aria-expanded')).toBe('false')

    await wrapper.setProps({ modelValue: 'Pony V7' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('submit')).toHaveLength(1)
    wrapper.unmount()
  })

  it('supports custom value row and handleEscape closes listbox before field cancel', async () => {
    const wrapper = mount(BaseModelCombobox, {
      props: { modelValue: 'Custom Base', inputTestid: 'recipe-inline-editor-input' },
      attachTo: document.body,
    })
    await settle()
    const input = wrapper.get('input')
    await input.trigger('focus')
    expect(input.attributes('aria-expanded')).toBe('true')

    const options = wrapper.findAll('[data-testid="detail-base-option"]')
    const custom = options.find((el) => el.attributes('data-value') === 'Custom Base')
    expect(custom).toBeDefined()

    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.element.dispatchEvent(ev)
    // Component handleEscape is called via parent capture or local target handler; call exposed API directly to verify contract:
    const vm = wrapper.vm as unknown as { handleEscape: (e: KeyboardEvent) => boolean }
    const secondEv = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    expect(vm.handleEscape(secondEv)).toBe(false) // already closed by first Escape
    wrapper.unmount()
  })

  it('exposes openListbox for explicit entry and cancels pending blur close on refocus', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mount(BaseModelCombobox, {
        props: { modelValue: 'Wan Video 2.2 I2V-A14B', inputTestid: 'detail-base-input' },
        attachTo: document.body,
      })
      await nextTick()
      const vm = wrapper.vm as unknown as { openListbox: () => void }
      const input = wrapper.get<HTMLInputElement>('input')
      expect(input.attributes('aria-expanded')).toBe('false')

      vm.openListbox()
      await nextTick()
      expect(input.attributes('aria-expanded')).toBe('true')

      await input.trigger('blur')
      vi.advanceTimersByTime(50)
      await input.trigger('focus')
      vi.advanceTimersByTime(200)
      await nextTick()
      expect(input.attributes('aria-expanded')).toBe('true')

      await input.trigger('blur')
      vi.advanceTimersByTime(200)
      await nextTick()
      expect(input.attributes('aria-expanded')).toBe('false')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
