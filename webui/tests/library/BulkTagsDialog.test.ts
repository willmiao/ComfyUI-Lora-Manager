import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import BulkTagsDialog from '@/features/library/components/BulkTagsDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

let wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(BulkTagsDialog, {
    attachTo: document.body,
    props: {
      open: true,
      count: 4,
      suggestions: ['cinematic', 'anime', 'character'],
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

async function typeAndKey(input: HTMLInputElement, value: string, key: string): Promise<void> {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await settle()
}

beforeEach(() => {
  setI18nMessagesForTests('en',  {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
})

describe('BulkTagsDialog', () => {
  it('defaults to append, toggles replace warning, and resets on reopen', async () => {
    const wrapper = mountDialog({ open: false })
    await settle()
    expect(document.body.querySelector('[data-testid="bulk-tags-dialog"]')).toBeNull()

    await wrapper.setProps({ open: true })
    await settle()

    const dialog = q('bulk-tags-dialog')
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(q('bulk-tags-input'))
    expect(document.body.querySelector('[data-testid="bulk-tags-replace-warning"]')).toBeNull()

    ;(q('bulk-tags-mode-replace') as HTMLButtonElement).click()
    await settle()
    const warning = q('bulk-tags-replace-warning')
    expect(warning.textContent).toContain('Replaces all existing tags on 4 selected models')

    ;(q('bulk-tags-mode-append') as HTMLButtonElement).click()
    await settle()
    expect(document.body.querySelector('[data-testid="bulk-tags-replace-warning"]')).toBeNull()

    ;(q('bulk-tags-mode-replace') as HTMLButtonElement).click()
    const input = q<HTMLInputElement>('bulk-tags-input')
    await typeAndKey(input, 'drafttag', 'Enter')
    await wrapper.setProps({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    expect(document.body.querySelector('[data-testid="bulk-tags-replace-warning"]')).toBeNull()
    expect(qAll('bulk-tags-chip')).toHaveLength(0)
    expect(input.value).toBe('')
  })

  it('adds tags via Enter, comma and suggestions, dedupes case-insensitively and greys out added suggestions', async () => {
    mountDialog()
    await settle()

    await typeAndKey(q<HTMLInputElement>('bulk-tags-input'), '  Anime  ', 'Enter')
    expect(qAll('bulk-tags-chip').map((el) => el.dataset.tag)).toEqual(['anime'])

    await typeAndKey(q<HTMLInputElement>('bulk-tags-input'), 'ANIME', 'Enter')
    expect(qAll('bulk-tags-chip')).toHaveLength(1)

    await typeAndKey(q<HTMLInputElement>('bulk-tags-input'), 'Fantasy, SciFi', ',')
    expect(qAll('bulk-tags-chip').map((el) => el.dataset.tag)).toEqual(['anime', 'fantasy', 'scifi'])

    const suggestions = qAll('bulk-tags-suggestion')
    const animeSuggestion = suggestions.find((el) => el.dataset.tag === 'anime') as HTMLButtonElement
    expect(animeSuggestion.disabled).toBe(true)
    expect(animeSuggestion.className).toContain('opacity-40')

    const cinematic = suggestions.find((el) => el.dataset.tag === 'cinematic') as HTMLButtonElement
    cinematic.click()
    await settle()
    expect(qAll('bulk-tags-chip').map((el) => el.dataset.tag)).toContain('cinematic')

    // Filter suggestions by draft substring.
    const input = q<HTMLInputElement>('bulk-tags-input')
    input.value = 'char'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(qAll('bulk-tags-suggestion').map((el) => el.dataset.tag)).toEqual(['character'])

    const removeBtn = q('bulk-tags-chip').querySelector<HTMLButtonElement>(
      'button[aria-label="Remove tag anime"]',
    )!
    expect(removeBtn).toBeTruthy()
    removeBtn.click()
    await settle()
    expect(qAll('bulk-tags-chip').map((el) => el.dataset.tag)).not.toContain('anime')
  })

  it('auto-commits a pending draft on submit and never emits when empty', async () => {
    const wrapper = mountDialog({ suggestions: [] })
    await settle()

    const submit = q<HTMLButtonElement>('bulk-tags-submit')
    expect(submit.disabled).toBe(true)
    submit.click()
    await settle()
    expect(wrapper.emitted('apply')).toBeUndefined()

    const input = q<HTMLInputElement>('bulk-tags-input')
    input.value = '  PendingTag  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    q<HTMLButtonElement>('bulk-tags-submit').click()
    await settle()
    expect(wrapper.emitted('apply')).toEqual([
      [{ mode: 'append', tags: ['pendingtag'] }],
    ])

    ;(q('bulk-tags-mode-replace') as HTMLButtonElement).click()
    q<HTMLButtonElement>('bulk-tags-input').value = 'next'
    q<HTMLInputElement>('bulk-tags-input').dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    ;(q('bulk-tags-submit') as HTMLButtonElement).click()
    await settle()
    expect(wrapper.emitted('apply')).toHaveLength(2)
    expect(wrapper.emitted('apply')![1]).toEqual([{ mode: 'replace', tags: ['pendingtag', 'next'] }])
  })

  it('closes on Escape and overlay click unless busy, and disables controls while busy', async () => {
    const wrapper = mountDialog()
    await settle()

    const parentKeydown = () => {}
    window.addEventListener('keydown', parentKeydown)

    const input = q<HTMLInputElement>('bulk-tags-input')
    await typeAndKey(input, 'keep', 'Enter')
    q<HTMLButtonElement>('bulk-tags-cancel').click()
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.setProps({ busy: true })
    await settle()
    expect(q<HTMLButtonElement>('bulk-tags-cancel').disabled).toBe(true)
    expect(q<HTMLButtonElement>('bulk-tags-submit').disabled).toBe(true)
    expect(q('bulk-tags-submit').textContent).toContain('Applying…')
    expect(q<HTMLInputElement>('bulk-tags-input').disabled).toBe(true)

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toHaveLength(1)

    q('bulk-tags-overlay').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.setProps({ busy: false })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)

    window.removeEventListener('keydown', parentKeydown)
  })

  it('traps Tab inside the dialog', async () => {
    mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('bulk-tags-input'))

    // Cycle backwards from first focusable lands on last focusable.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    const activeAfterShiftTab = document.activeElement as HTMLElement
    expect(q('bulk-tags-dialog').contains(activeAfterShiftTab)).toBe(true)

    // Cycle forward from last focusable wraps to first focusable.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).not.toBe(activeAfterShiftTab)
    expect(q('bulk-tags-dialog').contains(document.activeElement)).toBe(true)
  })
})
