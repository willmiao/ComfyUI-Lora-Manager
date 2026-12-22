import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import BulkBaseModelDialog from '@/features/library/components/BulkBaseModelDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'

const MODELS = [
  { name: 'SDXL 1.0', count: 40 },
  { name: 'SD 1.5', count: 25 },
  { name: 'PonyXL', count: 12 },
  { name: 'Flux.1', count: 9 },
]

let wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(BulkBaseModelDialog, {
    attachTo: document.body,
    props: {
      open: true,
      count: 3,
      baseModels: MODELS,
      ...props,
    },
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
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
})

describe('BulkBaseModelDialog', () => {
  it('filters options by case-insensitive substring and caps at 30 rows', async () => {
    mountDialog()
    await settle()
    expect(q('base-model-dialog').getAttribute('role')).toBe('dialog')
    expect(qAll('base-model-option')).toHaveLength(4)

    const input = q<HTMLInputElement>('base-model-search')
    input.value = 'xl'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(qAll('base-model-option').map((el) => el.dataset.value)).toEqual(['SDXL 1.0', 'PonyXL'])

    input.value = 'XL'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(qAll('base-model-option')).toHaveLength(2)

    const many = Array.from({ length: 45 }, (_, i) => ({ name: `Model ${i}`, count: i }))
    await mountDialog({ baseModels: many }).setProps({})
    await settle()
    const wrappersCount = wrappers.length
    expect(wrappersCount).toBe(2)
    // The latest mounted dialog is last in the DOM.
    const dialogs = document.body.querySelectorAll('[data-testid="base-model-dialog"]')
    expect(dialogs[dialogs.length - 1]?.querySelectorAll('[data-testid="base-model-option"]')).toHaveLength(30)
  })

  it('clicking an option fills the input and submit emits the trimmed value', async () => {
    const wrapper = mountDialog()
    await settle()
    expect(q<HTMLButtonElement>('base-model-submit').disabled).toBe(true)

    const option = qAll('base-model-option').find((el) => el.dataset.value === 'PonyXL')!
    option.click()
    await settle()
    expect(q<HTMLInputElement>('base-model-search').value).toBe('PonyXL')

    q('base-model-submit').click()
    await settle()
    expect(wrapper.emitted('apply')).toEqual([['PonyXL']])

    const input = q<HTMLInputElement>('base-model-search')
    input.value = '  Custom Base Model  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    q('base-model-submit').click()
    await settle()
    expect(wrapper.emitted('apply')![1]).toEqual(['Custom Base Model'])
  })

  it('blocks cancel/overlay/Esc while busy and closes cleanly when idle', async () => {
    const wrapper = mountDialog({ busy: true })
    await settle()
    expect(q<HTMLButtonElement>('base-model-cancel').disabled).toBe(true)
    expect(q<HTMLButtonElement>('base-model-submit').disabled).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    q('base-model-overlay').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ busy: false })
    await settle()
    q('base-model-overlay').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
