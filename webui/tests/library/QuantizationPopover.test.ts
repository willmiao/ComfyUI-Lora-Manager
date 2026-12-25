import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import QuantizationPopover from '@/features/library/components/QuantizationPopover.vue'
import type { LoraModel } from '@/api/types'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

function makeModel(overrides: Partial<LoraModel> = {}): LoraModel {
  return {
    model_name: 'Flux Detail LoRA',
    file_name: 'flux_detail',
    file_path: '/models/loras/flux_detail.safetensors',
    quantization: 'FP8',
    quantization_source: 'auto',
    ...overrides,
  }
}

const wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountPopover(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(QuantizationPopover, {
    attachTo: document.body,
    props: {
      open: true,
      x: 160,
      y: 180,
      model: makeModel(),
      ...props,
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

function exists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

beforeEach(() => {
  setI18nMessagesForTests('en',  {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('QuantizationPopover', () => {
  it('renders label, preset chips and manual override badge only for manual source; initializes draft', async () => {
    mountPopover({ model: makeModel({ quantization: 'NVFP4', quantization_source: 'manual' }) })
    await settle()
    expect(q('quantization-popover').textContent).toContain('Precision')
    expect(q('quantization-popover').textContent).not.toContain('Flux Detail LoRA')
    expect(q('quant-manual-badge').textContent).toContain('Manual override')
    expect(q('quant-manual-badge').className).toContain('text-amber')
    expect(q('quant-manual-badge').className).not.toContain('text-amber-400')
    expect(q('quant-manual-badge').getAttribute('title')).toContain('Manual overrides are protected from automatic quantization detection')
    expect(q('quant-save').className).toContain('text-accent-ink')
    expect(q('quant-save').className).not.toContain('text-white')
    expect(q<HTMLInputElement>('quant-input').value).toBe('NVFP4')
    expect(q<HTMLInputElement>('quant-input').maxLength).toBe(32)

    const presets = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[data-testid="quant-preset"]'))
    expect(presets.map((p) => p.dataset.value)).toEqual(['FP8', 'NVFP4', 'INT8', 'Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0'])
  })

  it('omits badge when not manual and refreshes draft on reopen or model change while open', async () => {
    const wrapper = mountPopover()
    await settle()
    expect(exists('quant-manual-badge')).toBe(false)
    expect(exists('quant-manual-hint')).toBe(false)

    await wrapper.setProps({ model: makeModel({ quantization: 'Q4_K_M', file_path: '/models/loras/other.safetensors' }) })
    await settle()
    expect(q<HTMLInputElement>('quant-input').value).toBe('Q4_K_M')

    await wrapper.setProps({ open: false })
    await settle()
    expect(exists('quantization-popover')).toBe(false)
    await wrapper.setProps({ open: true, model: makeModel({ quantization: 'Q8_0' }) })
    await settle()
    expect(q<HTMLInputElement>('quant-input').value).toBe('Q8_0')
  })

  it('preset chips update the draft and Save emits trimmed value without closing early', async () => {
    const wrapper = mountPopover({ model: makeModel({ quantization: '' }) })
    await settle()
    expect(q<HTMLButtonElement>('quant-save').disabled).toBe(true)
    const preset = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[data-testid="quant-preset"]')).find(
      (p) => p.dataset.value === 'Q5_K_M',
    )!
    preset.click()
    await settle()
    expect(q<HTMLInputElement>('quant-input').value).toBe('Q5_K_M')
    expect(q<HTMLButtonElement>('quant-save').disabled).toBe(false)

    const input = q<HTMLInputElement>('quant-input')
    input.value = '  custom-quant  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    q('quant-save').click()
    await settle()
    expect(wrapper.emitted('save')).toEqual([['custom-quant']])
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(exists('quantization-popover')).toBe(true)
  })

  it('does not emit save or close when Save is clicked unchanged or with an unchanged Enter press', async () => {
    const wrapper = mountPopover({ model: makeModel({ quantization: 'FP8', quantization_source: 'auto' }) })
    await settle()
    expect(q<HTMLButtonElement>('quant-save').disabled).toBe(true)
    q('quant-save').click()
    q('quant-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('Save emits null for cleared dirty draft, and Reset to Auto emits null without close while Cancel only closes', async () => {
    const wrapper = mountPopover({ model: makeModel({ quantization: 'FP8' }) })
    await settle()
    const input = q<HTMLInputElement>('quant-input')
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    q('quant-save').click()
    await settle()
    expect(wrapper.emitted('save')).toEqual([[null]])
    expect(wrapper.emitted('close')).toBeUndefined()
    wrapper.unmount()

    const wrapper2 = mountPopover({
      model: makeModel({ quantization: 'FP8', quantization_source: 'manual' }),
    })
    await settle()
    q('quant-reset-auto').click()
    await settle()
    expect(wrapper2.emitted('save')).toEqual([[null]])
    expect(wrapper2.emitted('close')).toBeUndefined()
    wrapper2.unmount()

    const wrapper3 = mountPopover()
    await settle()
    q('quant-cancel').click()
    await settle()
    expect(wrapper3.emitted('save')).toBeUndefined()
    expect(wrapper3.emitted('close')).toHaveLength(1)
  })

  it('disables Reset to Auto when nothing can be reset and keeps manual hint conditional on source', async () => {
    const wrapper = mountPopover({
      model: makeModel({ quantization: '', quantization_source: 'auto' }),
    })
    await settle()
    expect(q<HTMLButtonElement>('quant-reset-auto').disabled).toBe(true)
    expect(exists('quant-manual-hint')).toBe(false)
    q('quant-reset-auto').click()
    expect(wrapper.emitted('save')).toBeUndefined()

    await wrapper.setProps({
      model: makeModel({ quantization: 'FP8', quantization_source: 'manual' }),
    })
    await settle()
    expect(q<HTMLButtonElement>('quant-reset-auto').disabled).toBe(false)
    expect(q('quant-manual-badge').getAttribute('title')).toContain('Manual overrides are protected from automatic quantization detection')
  })

  it('disables Save and Reset when busy', () => {
    mountPopover({ busy: true })
    expect(q<HTMLButtonElement>('quant-save').disabled).toBe(true)
    expect(q<HTMLButtonElement>('quant-reset-auto').disabled).toBe(true)
  })

  it('uses translated keys for save/cancel/reset and compact readable typography', () => {
    setI18nMessagesForTests('en',  {
      common: { actions: { save: 'Save now', cancel: 'Cancel now' } },
      modelCard: { footer: { quantResetAuto: 'Auto reset' } },
      webui: { common: { save: 'WRONG_SAVE', cancel: 'WRONG_CANCEL' }, quantization: { resetAuto: 'WRONG_RESET' } },
    }, enCatalog as Record<string, unknown>)
    mountPopover()
    expect(q('quant-save').textContent).toContain('Save now')
    expect(q('quant-cancel').textContent).toContain('Cancel now')
    expect(q('quant-reset-auto').textContent).toContain('Auto reset')
    expect(q('quantization-popover').className).toContain('max-h-[calc(100vh-16px)]')
    expect(q('quantization-popover').className).toContain('overflow-y-auto')
    const preset = document.body.querySelector<HTMLElement>('[data-testid="quant-preset"]')!
    expect(preset.className).toContain('lm-t-xs')
    expect(preset.className).not.toContain('lm-t-micro')
    for (const id of ['quant-save', 'quant-cancel', 'quant-reset-auto']) {
      expect(q(id).className).toContain('h-8')
      expect(q(id).className).toContain('lm-t-sm')
    }
  })

  it('Escape closes with stopPropagation, backdrop closes, and focus is restored after close', async () => {
    const parentListener = vi.fn()
    document.addEventListener('keydown', parentListener, false)

    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountPopover({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    expect(document.activeElement).toBe(q('quant-input'))

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(parentListener).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toHaveLength(1)
    document.removeEventListener('keydown', parentListener, false)

    await wrapper.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(trigger)

    await wrapper.setProps({ open: true })
    await settle()
    q('quantization-backdrop').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)
    trigger.remove()
  })
})
