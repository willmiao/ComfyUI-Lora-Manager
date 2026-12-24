import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import ModelCard from '@/features/library/components/ModelCard.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { cardDragSession, endCardDragSession } from '@/features/library/cardDragMove'
import { makeModel, makeSettings } from './fixtures'

let wrapper: VueWrapper | null = null

function mountCard(props: Record<string, unknown> = {}) {
  wrapper = mount(ModelCard, {
    props: {
      model: makeModel({ file_path: '/loras/a.safetensors', model_name: 'Alpha' }),
      settings: makeSettings(),
      ...props,
    },
    attachTo: document.body,
  })
  return wrapper
}

function fakeDataTransfer() {
  return {
    effectAllowed: '',
    dropEffect: '',
    types: [] as string[],
    setData: vi.fn(),
    getData: vi.fn(() => ''),
    setDragImage: vi.fn(),
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  endCardDragSession()
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  endCardDragSession()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ModelCard Shift selection & text-selection guard', () => {
  it('is draggable by default and sets user-select:none on card and children', () => {
    const w = mountCard()
    const card = w.get('[data-testid="model-card"]')
    expect(card.attributes('draggable')).toBe('true')
    expect(card.classes()).toContain('select-none')
    const textEl = w.get('[data-testid="card-meta-base"]').element
    expect(getComputedStyle(textEl).userSelect).toBe('none')
  })

  it('allows disabling drag for non-movable surfaces (e.g. Excluded view)', () => {
    const w = mountCard({ draggableCard: false })
    expect(w.get('[data-testid="model-card"]').attributes('draggable')).toBe('false')
  })

  it('prevents default on Shift+mousedown so native text selection never starts', async () => {
    const w = mountCard({ bulkMode: true })
    const card = w.get('[data-testid="model-card"]').element as HTMLElement

    const shiftDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, shiftKey: true })
    card.dispatchEvent(shiftDown)
    expect(shiftDown.defaultPrevented).toBe(true)

    const plainDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, shiftKey: false })
    card.dispatchEvent(plainDown)
    expect(plainDown.defaultPrevented).toBe(false)
  })

  it('clears a pre-existing native text selection when clicking in bulk mode and toggles selection', async () => {
    const outside = document.createElement('p')
    outside.textContent = 'Other page text that was selected'
    document.body.appendChild(outside)
    const range = document.createRange()
    range.selectNodeContents(outside)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    expect(window.getSelection()?.isCollapsed).toBe(false)

    const w = mountCard({ bulkMode: true, selected: true })
    await w.get('[data-testid="card-meta-base"]').trigger('click')
    expect(window.getSelection()?.isCollapsed).toBe(true)
    expect(w.emitted('activate')).toHaveLength(1)
    expect((w.emitted('activate')![0]![1] as { shiftKey: boolean }).shiftKey).toBe(false)
  })

  it('clears a pre-existing native text selection on a plain non-bulk click without preventing mousedown', () => {
    const outside = document.createElement('p')
    outside.textContent = 'Sidebar or header text selection'
    document.body.appendChild(outside)
    const range = document.createRange()
    range.selectNodeContents(outside)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    expect(window.getSelection()?.isCollapsed).toBe(false)

    const w = mountCard({ bulkMode: false })
    const card = w.get('[data-testid="model-card"]').element as HTMLElement
    const plainDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
    card.dispatchEvent(plainDown)

    expect(plainDown.defaultPrevented).toBe(false)
    expect(window.getSelection()?.isCollapsed).toBe(true)
  })
})

describe('ModelCard drag-to-folder payload', () => {
  it('dragging a selected bulk card drags all selected paths and clears on dragend', async () => {
    const other = '/loras/b.safetensors'
    const w = mountCard({
      bulkMode: true,
      selected: true,
      bulkSelectedPaths: ['/loras/a.safetensors', other],
    })
    const dt = fakeDataTransfer()
    await w.get('[data-testid="model-card"]').trigger('dragstart', { dataTransfer: dt })

    expect(cardDragSession.active).toBe(true)
    expect(cardDragSession.paths).toEqual(['/loras/a.safetensors', other])
    expect(cardDragSession.fromBulk).toBe(true)
    expect(w.get('[data-testid="model-card"]').attributes('data-dragging')).toBe('true')
    expect(dt.setData).toHaveBeenCalledWith('application/x-lora-manager-model-card', `/loras/a.safetensors,${other}`)
    expect(dt.setDragImage).toHaveBeenCalled()

    await w.get('[data-testid="model-card"]').trigger('dragend')
    expect(cardDragSession.active).toBe(false)
    expect(w.get('[data-testid="model-card"]').attributes('data-dragging')).toBeUndefined()
  })

  it('dragging an unselected card in bulk mode drags only that card', async () => {
    const w = mountCard({
      bulkMode: true,
      selected: false,
      bulkSelectedPaths: ['/loras/b.safetensors'],
    })
    const dt = fakeDataTransfer()
    await w.get('[data-testid="model-card"]').trigger('dragstart', { dataTransfer: dt })
    expect(cardDragSession.paths).toEqual(['/loras/a.safetensors'])
    expect(cardDragSession.fromBulk).toBe(false)
  })
})
