import { afterEach, describe, expect, it } from 'vitest'
import { effectScope, ref } from 'vue'
import { useChipPointerSort } from '@/features/detail/useChipPointerSort'

describe('useChipPointerSort window blur cleanup', () => {
  afterEach(() => {
    document.body.style.userSelect = ''
    document.body.innerHTML = ''
  })

  it('cancels an active sort and restores body userSelect when the window blurs', () => {
    const items = ref(['alpha', 'beta', 'gamma'])
    const handle = document.createElement('div')
    const chip = document.createElement('div')
    chip.className = 'chip-item'
    chip.setAttribute('data-source-index', '0')
    chip.appendChild(handle)
    document.body.appendChild(chip)
    chip.getBoundingClientRect = () => ({ left: 0, top: 0, width: 160, height: 32, right: 160, bottom: 32, x: 0, y: 0, toJSON() {} }) as DOMRect

    const scope = effectScope()
    const sort = scope.run(() =>
      useChipPointerSort({
        items,
        chipAttr: 'data-sort-chip',
        itemSelector: '.chip-item',
      }),
    )!

    sort.onHandlePointerDown(0, {
      button: 0,
      clientX: 10,
      clientY: 10,
      pointerId: 1,
      currentTarget: handle,
    } as unknown as PointerEvent)

    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 40, clientY: 10 }))
    expect(sort.sortDrag.value).not.toBeNull()
    expect(document.body.style.userSelect).toBe('none')

    window.dispatchEvent(new Event('blur'))
    expect(sort.sortDrag.value).toBeNull()
    expect(document.body.style.userSelect).toBe('')
    expect(items.value).toEqual(['alpha', 'beta', 'gamma'])

    // Pointermove after blur must not restart the sort.
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 80, clientY: 10 }))
    expect(sort.sortDrag.value).toBeNull()
    scope.stop()
  })
})
