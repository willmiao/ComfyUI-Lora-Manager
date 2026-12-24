import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearNativeTextSelection,
  shouldClearNativeSelectionOnPointerDown,
  installNativeSelectionGuard,
} from '@/lib/nativeSelection'

function selectText(node: Node, end = 4): void {
  const range = document.createRange()
  range.setStart(node, 0)
  range.setEnd(node, Math.min(end, node.textContent?.length ?? end))
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
}

function firePointerDown(target: Element, init: MouseEventInit = {}): PointerEvent {
  const event = new MouseEvent('pointerdown', {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  }) as PointerEvent
  target.dispatchEvent(event)
  return event
}

describe('native text selection guard', () => {
  let source: HTMLParagraphElement
  let dispose: (() => void) | null = null

  beforeEach(() => {
    document.body.innerHTML = ''
    source = document.createElement('p')
    source.textContent = 'Selectable library text'
    document.body.appendChild(source)
    clearNativeTextSelection()
  })

  afterEach(() => {
    dispose?.()
    dispose = null
    clearNativeTextSelection()
    document.body.innerHTML = ''
  })

  it('clears a non-collapsed native selection via clearNativeTextSelection', () => {
    selectText(source.firstChild!)
    expect(window.getSelection()?.isCollapsed).toBe(false)
    clearNativeTextSelection()
    expect(window.getSelection()?.isCollapsed).toBe(true)
  })

  it('only targets plain left mousedown/pointerdown outside text-entry and select-text regions', () => {
    const button = document.createElement('button')
    button.textContent = 'Folder'
    const input = document.createElement('input')
    const selectRegion = document.createElement('div')
    selectRegion.className = 'select-text'
    const inner = document.createElement('span')
    inner.textContent = 'Copyable prompt'
    selectRegion.appendChild(inner)
    document.body.append(button, input, selectRegion)

    expect(shouldClearNativeSelectionOnPointerDown(new MouseEvent('pointerdown', { button: 0 }) as PointerEvent)).toBe(true)
    expect(shouldClearNativeSelectionOnPointerDown(new MouseEvent('pointerdown', { button: 2 }) as PointerEvent)).toBe(false)
    expect(shouldClearNativeSelectionOnPointerDown(new MouseEvent('pointerdown', { button: 0, shiftKey: true }) as PointerEvent)).toBe(false)
    expect(shouldClearNativeSelectionOnPointerDown(new MouseEvent('mousedown', { button: 0 }) as PointerEvent)).toBe(false)

    for (const el of [input, selectRegion, inner]) {
      let captured: Event | null = null
      const spy = (e: Event) => { captured = e }
      el.addEventListener('pointerdown', spy)
      el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      el.removeEventListener('pointerdown', spy)
      expect(shouldClearNativeSelectionOnPointerDown(captured as unknown as PointerEvent)).toBe(false)
    }
  })

  it('clears selection on window capture pointerdown even when inner handlers stop propagation', () => {
    dispose = installNativeSelectionGuard()
    const button = document.createElement('button')
    button.textContent = 'Folder button'
    button.addEventListener('pointerdown', (e) => e.stopPropagation())
    document.body.appendChild(button)

    selectText(source.firstChild!)
    expect(window.getSelection()?.isCollapsed).toBe(false)

    const event = firePointerDown(button)
    expect(event.defaultPrevented).toBe(false)
    expect(window.getSelection()?.isCollapsed).toBe(true)
  })

  it('preserves selection for right click, shift+click, text inputs and select-text regions', () => {
    dispose = installNativeSelectionGuard()
    const input = document.createElement('input')
    const copyable = document.createElement('div')
    copyable.className = 'select-text'
    copyable.textContent = 'Prompt text to copy'
    document.body.append(input, copyable)

    selectText(source.firstChild!)
    firePointerDown(input)
    firePointerDown(copyable)
    firePointerDown(source, { button: 2 })
    firePointerDown(source, { shiftKey: true })
    expect(window.getSelection()?.isCollapsed).toBe(false)
  })

  it('disposer removes the global guard listener', () => {
    dispose = installNativeSelectionGuard()
    const button = document.createElement('button')
    document.body.appendChild(button)
    dispose()
    dispose = null

    selectText(source.firstChild!)
    firePointerDown(button)
    expect(window.getSelection()?.isCollapsed).toBe(false)
  })
})
