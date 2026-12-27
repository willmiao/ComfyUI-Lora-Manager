import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ExampleDeleteDialog from '@/features/detail/components/ExampleDeleteDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'

interface DialogProps {
  open: boolean
  exampleName?: string
  busy?: boolean
  error?: string | null
}

const wrappers: VueWrapper[] = []

function mountDialog(overrides: Partial<DialogProps> = {}): VueWrapper {
  const wrapper = mount(ExampleDeleteDialog, {
    attachTo: document.body,
    props: {
      open: true,
      exampleName: 'crimson_oracle_v2.webp',
      ...overrides,
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

function cleanup(): void {
  for (const wrapper of wrappers.splice(0)) {
    try {
      wrapper.unmount()
    } catch {
      /* already detached */
    }
  }
  document.body.innerHTML = ''
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const element = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!element) {
    throw new Error(`Missing [data-testid="${testId}"]. Body excerpt: ${document.body.innerHTML.slice(0, 600)}`)
  }
  return element
}

function qExists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

function textOf(element: Element): string {
  return (element.textContent || '').replace(/\s+/g, ' ').trim()
}

async function click(element: HTMLElement): Promise<void> {
  element.click()
  await settle()
}

function dispatchKey(target: EventTarget, key: string, init: KeyboardEventInit = {}): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
}

function pointerDown(element: Element): MouseEvent {
  const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true })
  element.dispatchEvent(event)
  return event
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  cleanup()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  vi.restoreAllMocks()
})

describe('ExampleDeleteDialog — rendering', () => {
  it('renders the alert dialog with the mono file name, body copy and actions', async () => {
    mountDialog()
    await settle()

    const overlay = q('example-delete-overlay')
    expect(overlay.className).toContain('z-[94]')
    expect(overlay.className).toContain('bg-[rgba(4,6,9,0.68)]')
    expect(overlay.className).toContain('backdrop-blur')

    const dialog = q('example-delete-dialog')
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-labelledby')).toBe('example-delete-title')
    expect(dialog.getAttribute('aria-describedby')).toBe('example-delete-body')
    expect(dialog.className).toContain('z-[95]')
    expect(dialog.className).toContain('rounded-2xl')
    expect(dialog.className).toContain('border-line-strong')
    expect(dialog.className).toContain('bg-surface')
    expect(dialog.className).toContain('w-[min(440px,calc(100vw-24px))]')

    const title = q('example-delete-title')
    expect(title.tagName).toBe('H2')
    expect(textOf(title)).toBe('Delete this custom example?')
    expect(title.className).toContain('text-ink-strong')
    expect(title.className).toContain('lm-t-h2')

    const body = q('example-delete-body')
    expect(body.className).toContain('lm-t-base')
    expect(textOf(body)).toBe(
      "crimson_oracle_v2.webp will be removed from this model's gallery and deleted from the example images folder. This can't be undone.",
    )
    const name = body.querySelector<HTMLElement>('strong.font-mono')
    expect(name?.textContent).toBe('crimson_oracle_v2.webp')
    expect(name?.className).toContain('text-ink-soft')
    expect(name?.className).toContain('lm-t-label')
    expect(name?.className).toContain('break-words')
    expect(name?.className).not.toContain('break-all')
    expect(body.querySelectorAll('.font-mono')).toHaveLength(1)

    expect(textOf(q('example-delete-cancel'))).toBe('Cancel')
    expect(textOf(q('example-delete-confirm'))).toBe('Delete example')
    expect(q<HTMLButtonElement>('example-delete-cancel').disabled).toBe(false)
    expect(q<HTMLButtonElement>('example-delete-confirm').disabled).toBe(false)
    expect(q('example-delete-cancel').className).toContain('border-line-strong')
    expect(q('example-delete-cancel').className).toContain('h-9')
    expect(q('example-delete-cancel').className).toContain('lm-t-label')
    expect(q('example-delete-confirm').className).toContain('bg-[#b6535c]')
    expect(q('example-delete-confirm').className).toContain('h-9')
    expect(q('example-delete-confirm').className).toContain('lm-t-label')
    expect(qExists('example-delete-error')).toBe(false)

    // The danger icon tile uses the semantic danger tokens.
    const iconTile = dialog.querySelector('span[aria-hidden="true"]')
    expect(iconTile?.className).toContain('border-danger/40')
    expect(iconTile?.className).toContain('bg-danger/10')
    expect(iconTile?.className).toContain('text-danger')
  })

  it('falls back to a generic plain body without a name and honours translated bodies', async () => {
    const fallback = mountDialog({ exampleName: undefined })
    await settle()
    const body = q('example-delete-body')
    expect(textOf(body)).toBe(
      "This example will be removed from this model's gallery and deleted from the example images folder. This can't be undone.",
    )
    expect(body.querySelector('.font-mono')).toBeNull()
    expect(fallback.emitted('cancel')).toBeUndefined()

    cleanup()

    // A translated body keeps the file name in mono and the surrounding text plain.
    setI18nMessagesForTests('en', {
      webui: { detail: { deleteBody: 'Remove {name} from the examples folder?' } },
    })
    mountDialog()
    await settle()
    const translated = q('example-delete-body')
    expect(textOf(translated)).toBe('Remove crimson_oracle_v2.webp from the examples folder?')
    expect(translated.querySelector('.font-mono')?.textContent).toBe('crimson_oracle_v2.webp')
  })
})

describe('ExampleDeleteDialog — focus and actions', () => {
  it('focuses Cancel on open, restores previous focus on close and stays inert while closed', async () => {
    const closed = mountDialog({ open: false })
    await settle()
    expect(qExists('example-delete-overlay')).toBe(false)
    expect(qExists('example-delete-dialog')).toBe(false)
    dispatchKey(window, 'Escape')
    await settle()
    expect(closed.emitted('cancel')).toBeUndefined()
    cleanup()

    const trigger = document.createElement('button')
    trigger.textContent = 'Delete trigger'
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('example-delete-cancel'))
    expect(document.activeElement).not.toBe(q('example-delete-confirm'))

    await wrapper.setProps({ open: false })
    await settle()
    expect(qExists('example-delete-dialog')).toBe(false)
    expect(document.activeElement).toBe(trigger)
    trigger.remove()

    // If the parent already focused another control while closing, keep it.
    cleanup()
    const external = document.createElement('button')
    external.textContent = 'Gallery control'
    document.body.appendChild(external)
    const handoff = mountDialog()
    await settle()
    external.focus()
    await handoff.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(external)
    external.remove()
  })

  it('emits cancel and confirm from the buttons', async () => {
    const wrapper = mountDialog()
    await settle()

    await click(q('example-delete-cancel'))
    expect(wrapper.emitted('cancel')).toEqual([[]])
    expect(wrapper.emitted('confirm')).toBeUndefined()

    await click(q('example-delete-confirm'))
    expect(wrapper.emitted('confirm')).toEqual([[]])
    expect(wrapper.emitted('cancel')).toEqual([[]])
  })

  it('cancels on Escape and backdrop, stops propagation and never double-emits', async () => {
    const wrapper = mountDialog()
    await settle()

    const parentKeydown = vi.fn()
    const parentPointer = vi.fn()
    document.addEventListener('keydown', parentKeydown, true)
    document.addEventListener('pointerdown', parentPointer)

    // Escape cancels, prevents default and never reaches the parent dialog.
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(parentKeydown).not.toHaveBeenCalled()
    expect(wrapper.emitted('cancel')).toHaveLength(1)

    // Backdrop pointerdown cancels, prevents default and stops propagation.
    const down = pointerDown(q('example-delete-overlay'))
    await settle()
    expect(down.defaultPrevented).toBe(true)
    expect(parentPointer).not.toHaveBeenCalled()
    expect(wrapper.emitted('cancel')).toHaveLength(2)

    // The trailing click from that press is swallowed.
    q('example-delete-overlay').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    )
    await settle()
    expect(wrapper.emitted('cancel')).toHaveLength(2)

    document.removeEventListener('keydown', parentKeydown, true)
    document.removeEventListener('pointerdown', parentPointer)

    cleanup()

    // A plain click on the backdrop cancels too.
    const clicked = mountDialog()
    await settle()
    await click(q('example-delete-overlay'))
    expect(clicked.emitted('cancel')).toEqual([[]])

    cleanup()

    // Presses inside the dialog never reach the parent's outside-pointer handler.
    const inner = mountDialog()
    await settle()
    const innerPointer = vi.fn()
    document.addEventListener('pointerdown', innerPointer)
    pointerDown(q('example-delete-confirm'))
    await settle()
    expect(innerPointer).not.toHaveBeenCalled()
    expect(inner.emitted('cancel')).toBeUndefined()
    document.removeEventListener('pointerdown', innerPointer)
  })

  it('cycles focus between Cancel and Delete example with Tab', async () => {
    mountDialog()
    await settle()

    expect(document.activeElement).toBe(q('example-delete-cancel'))

    const parentKeydown = vi.fn()
    document.addEventListener('keydown', parentKeydown, true)

    dispatchKey(document.activeElement!, 'Tab')
    expect(document.activeElement).toBe(q('example-delete-confirm'))
    dispatchKey(document.activeElement!, 'Tab')
    expect(document.activeElement).toBe(q('example-delete-cancel'))
    dispatchKey(document.activeElement!, 'Tab', { shiftKey: true })
    expect(document.activeElement).toBe(q('example-delete-confirm'))
    expect(parentKeydown).not.toHaveBeenCalled()

    document.removeEventListener('keydown', parentKeydown, true)
  })
})

describe('ExampleDeleteDialog — busy and error states', () => {
  it('disables both buttons, shows a spinner and ignores every close path while busy', async () => {
    const wrapper = mountDialog({ busy: true })
    await settle()

    const cancel = q<HTMLButtonElement>('example-delete-cancel')
    const confirm = q<HTMLButtonElement>('example-delete-confirm')
    expect(cancel.disabled).toBe(true)
    expect(confirm.disabled).toBe(true)
    expect(confirm.getAttribute('aria-busy')).toBe('true')
    expect(confirm.querySelector('svg.animate-spin')).not.toBeNull()

    // Direct dispatch bypasses the native disabled guard, so the busy checks
    // in the handlers are what keep these inert.
    cancel.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('cancel')).toBeUndefined()
    expect(wrapper.emitted('confirm')).toBeUndefined()

    // Escape is consumed but does not cancel or reach the parent dialog.
    const parentKeydown = vi.fn()
    const parentPointer = vi.fn()
    document.addEventListener('keydown', parentKeydown, true)
    document.addEventListener('pointerdown', parentPointer)
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(parentKeydown).not.toHaveBeenCalled()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    // Backdrop presses are consumed without cancelling.
    const down = pointerDown(q('example-delete-overlay'))
    await settle()
    expect(down.defaultPrevented).toBe(true)
    expect(parentPointer).not.toHaveBeenCalled()
    q('example-delete-overlay').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    )
    await settle()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    // Tab does not move focus while both buttons are disabled.
    const focusedBefore = document.activeElement
    dispatchKey(window, 'Tab')
    await settle()
    expect(document.activeElement).toBe(focusedBefore)
    document.removeEventListener('keydown', parentKeydown, true)
    document.removeEventListener('pointerdown', parentPointer)

    // Once the request settles, the actions work again.
    await wrapper.setProps({ busy: false })
    await settle()
    expect(q<HTMLButtonElement>('example-delete-cancel').disabled).toBe(false)
    expect(q<HTMLButtonElement>('example-delete-confirm').disabled).toBe(false)
    expect(q('example-delete-confirm').querySelector('svg.animate-spin')).toBeNull()
    expect(q('example-delete-confirm').getAttribute('aria-busy')).toBeNull()
    await click(q('example-delete-confirm'))
    expect(wrapper.emitted('confirm')).toEqual([[]])
  })

  it('shows the error message and keeps both actions available', async () => {
    const wrapper = mountDialog({ error: 'Could not delete the example image.' })
    await settle()

    const error = q('example-delete-error')
    expect(textOf(error)).toBe('Could not delete the example image.')
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.className).toContain('text-danger')
    expect(error.className).toContain('border-danger/40')
    expect(error.className).toContain('bg-danger/10')
    expect(q<HTMLButtonElement>('example-delete-cancel').disabled).toBe(false)
    expect(q<HTMLButtonElement>('example-delete-confirm').disabled).toBe(false)

    await click(q('example-delete-confirm'))
    expect(wrapper.emitted('confirm')).toEqual([[]])
    // Retrying keeps the error visible until the parent clears it.
    expect(qExists('example-delete-error')).toBe(true)

    await wrapper.setProps({ error: null })
    await settle()
    expect(qExists('example-delete-error')).toBe(false)
    expect(wrapper.emitted('cancel')).toBeUndefined()
  })
})
