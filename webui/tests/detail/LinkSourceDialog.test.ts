import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { setI18nMessagesForTests } from '@/i18n'
import { fetchModelSources } from '@/api/lora'
import LinkSourceDialog from '@/features/detail/components/LinkSourceDialog.vue'
import { FALLBACK_MODEL_SOURCES } from '@/features/detail/linkSource'

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  fetchModelSources: vi.fn(),
}))

const fetchModelSourcesMock = vi.mocked(fetchModelSources)

const wrappers: VueWrapper[] = []

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(LinkSourceDialog, {
    props: {
      open: true,
      mode: 'civitai',
      modelName: 'Test Model',
      ...props,
    },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function exists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

async function typeUrl(value: string): Promise<void> {
  const input = q<HTMLInputElement>('link-source-url-input')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

function pressEnterOnInput(): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  })
  q('link-source-url-input').dispatchEvent(event)
  return !event.defaultPrevented
}

function pressEscape(): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  })
  window.dispatchEvent(event)
  return !event.defaultPrevented
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  fetchModelSourcesMock.mockReset().mockResolvedValue(FALLBACK_MODEL_SOURCES)
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount()
  document.body.innerHTML = ''
})

describe('LinkSourceDialog', () => {
  it('opens in civitai mode with warning, role dialog and initial focus on URL input', async () => {
    mountDialog()
    await settle()
    expect(q('link-source-overlay')).toBeTruthy()
    const dialog = q('link-source-dialog')
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.textContent).toContain('Link to CivitAI / CivArchive')
    expect(exists('link-relink-warning')).toBe(true)
    expect(q('link-relink-warning').textContent).toContain('Overwrites CivitAI metadata')
    expect(q('link-relink-warning').textContent).toContain('trigger words and tags')
    expect(q('link-relink-warning').className).toContain('border-amber/40')
    expect(q('link-relink-warning').className).not.toContain('text-amber-200')
    expect(q<HTMLInputElement>('link-source-url-input').placeholder).toBe('https://civitai.com/models/12345')
    expect(document.activeElement).toBe(q('link-source-url-input'))
  })

  it('switches to source mode, resets input/error, and shows provider chips and source warning absence', async () => {
    const wrapper = mountDialog()
    await settle()
    await typeUrl('bad-url')
    pressEnterOnInput()
    await settle()
    expect(exists('link-source-error')).toBe(true)

    await wrapper.setProps({ mode: 'source' })
    await settle()
    expect(q<HTMLInputElement>('link-source-url-input').value).toBe('')
    expect(exists('link-source-error')).toBe(false)
    expect(exists('link-relink-warning')).toBe(false)
    expect(q('link-source-dialog').textContent).toContain('Link to Model Source')
    expect(q('link-source-dialog').textContent).toContain('Hugging Face')
    expect(q('link-source-dialog').textContent).toContain('OpenModelDB')
    expect(fetchModelSourcesMock).toHaveBeenCalled()

    // Provider chips are 6px-radius chips (no pill/dot separators) rendered above the URL input.
    const chipsContainer = q('link-source-chips')
    expect(chipsContainer.textContent).not.toContain('·')
    const chips = Array.from(chipsContainer.querySelectorAll<HTMLElement>('[data-testid="link-source-chip"]'))
    expect(chips.length).toBeGreaterThanOrEqual(4)
    expect(chips.every((c) => c.className.includes('rounded-[6px]') && !c.className.includes('rounded-full'))).toBe(true)
    const input = q('link-source-url-input')
    expect(chipsContainer.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(q<HTMLInputElement>('link-source-url-input').placeholder).toBe(
      'https://huggingface.co/owner/repo',
    )
  })

  it('shows live client error for invalid URLs, disables submit and blocks click/Enter submit', async () => {
    const wrapper = mountDialog()
    await settle()
    await typeUrl('https://huggingface.co/not-civitai')
    expect(q('link-source-error').textContent?.trim().length).toBeGreaterThan(0)
    expect(q('link-source-error').className).toContain('text-danger')
    expect(q('link-source-error').className).not.toContain('text-red-300')
    expect(q<HTMLButtonElement>('link-source-submit').disabled).toBe(true)
    q('link-source-submit').click()
    await settle()
    expect(q('link-source-error').textContent?.trim().length).toBeGreaterThan(0)
    expect(wrapper.emitted('submit')).toBeUndefined()

    expect(pressEnterOnInput()).toBe(false)
    await settle()
    expect(exists('link-source-error')).toBe(true)
    expect(wrapper.emitted('submit')).toBeUndefined()
  })

  it('emits parsed CivitAI result (with modelVersionId) and does not self-close', async () => {
    const wrapper = mountDialog()
    await settle()
    await typeUrl('https://civitai.com/models/12345?modelVersionId=678')
    expect(q('link-source-parsed').textContent).toBe('✓ Parsed · model_id 12345 · version 678')
    expect(q('link-source-parsed').className).toContain('text-success')
    expect(exists('link-source-error')).toBe(false)
    expect(q<HTMLButtonElement>('link-source-submit').disabled).toBe(false)
    q('link-source-submit').click()
    await settle()
    expect(wrapper.emitted('submit')).toEqual([
      [{ ok: true, kind: 'civitai', modelId: 12345, modelVersionId: 678 }],
    ])
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(exists('link-source-dialog')).toBe(true)
  })

  it('emits parsed CivArchive URL with source civarchive via Enter key', async () => {
    const wrapper = mountDialog()
    await settle()
    await typeUrl('https://civitaiarchive.com/models/555?modelVersionId=777')
    expect(pressEnterOnInput()).toBe(false)
    await settle()
    expect(wrapper.emitted('submit')).toEqual([
      [{ ok: true, kind: 'civitai', modelId: 555, modelVersionId: 777, source: 'civarchive' }],
    ])
  })

  it('emits parsed source URL in source mode', async () => {
    const wrapper = mountDialog({ mode: 'source' })
    await settle()
    await typeUrl('https://huggingface.co/owner/repo')
    expect(q('link-source-parsed').textContent).toContain('Hugging Face')
    const hfChip = document.body.querySelector<HTMLElement>('[data-testid="link-source-chip"][data-platform="huggingface"]')!
    expect(hfChip.className).toContain('bg-accent-soft')
    q('link-source-submit').click()
    await settle()
    expect(wrapper.emitted('submit')).toEqual([
      [{ ok: true, kind: 'source', sourceUrl: 'https://huggingface.co/owner/repo' }],
    ])
  })

  it('shows model-only parsed preview, rejects unsupported hosts in source mode and notes TensorArt non-AI enrichment', async () => {
    const wrapper = mountDialog()
    await settle()
    await typeUrl('https://civitai.com/models/99')
    expect(q('link-source-parsed').textContent).toBe('✓ Parsed · model_id 99')
    expect(exists('link-source-error')).toBe(false)

    await wrapper.setProps({ mode: 'source' })
    await settle()
    await typeUrl('https://example.com/owner/repo')
    expect(exists('link-source-error')).toBe(true)
    expect(exists('link-source-parsed')).toBe(false)
    expect(q<HTMLButtonElement>('link-source-submit').disabled).toBe(true)
    q('link-source-submit').click()
    await settle()
    expect(wrapper.emitted('submit')).toBeUndefined()

    await typeUrl('https://tensor.art/models/827823520299086029')
    expect(exists('link-source-error')).toBe(false)
    expect(q('link-source-parsed').textContent).toContain('TensorArt')
    expect(q('link-source-enrich-note').textContent.length).toBeGreaterThan(0)
    expect(q<HTMLButtonElement>('link-source-submit').disabled).toBe(false)
  })

  it('falls back to built-in provider chips when fetchModelSources fails', async () => {
    fetchModelSourcesMock.mockRejectedValueOnce(new Error('offline'))
    mountDialog({ mode: 'source' })
    await settle()
    const labels = Array.from(document.body.querySelectorAll('[data-testid="link-source-chip"]')).map((el) =>
      el.textContent?.trim(),
    )
    expect(labels).toContain('Hugging Face')
    expect(labels).toContain('OpenModelDB')
    await typeUrl('https://huggingface.co/owner/repo')
    expect(q<HTMLButtonElement>('link-source-submit').disabled).toBe(false)
  })

  it('displays serverError prop', async () => {
    mountDialog({ serverError: 'Relink failed: HTTP 502' })
    await settle()
    expect(q('link-source-error').textContent).toContain('Relink failed: HTTP 502')
  })

  it('disables buttons and blocks Escape and overlay close when busy', async () => {
    const wrapper = mountDialog({ busy: true })
    await settle()
    await typeUrl('https://civitai.com/models/42')
    expect(q<HTMLButtonElement>('link-source-submit').disabled).toBe(true)
    expect(q<HTMLButtonElement>('link-source-cancel').disabled).toBe(true)
    expect(q('link-source-submit').textContent).toContain('Working…')

    pressEscape()
    q('link-source-overlay').click()
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('emits close from cancel button, X button, Escape and overlay self-click when idle', async () => {
    const wrapper = mountDialog()
    await settle()
    expect(pressEscape()).toBe(false)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    q('link-source-cancel').click()
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)

    q('link-source-close').click()
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(3)

    q('link-source-overlay').click()
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(4)
  })

  it('traps Tab focus inside the dialog and restores focus on close', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'Open link'
    document.body.appendChild(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('link-source-url-input'))

    const cancel = q<HTMLButtonElement>('link-source-cancel')
    cancel.focus()
    expect(document.activeElement).toBe(cancel)
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(document.activeElement).toBe(q('link-source-close'))

    // Shift+Tab wraps backwards from first focusable
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
    )
    await settle()
    expect(dialogContains(document.activeElement)).toBe(true)

    await wrapper.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(trigger)
    expect(exists('link-source-dialog')).toBe(false)
  })
})

function dialogContains(element: Element | null): boolean {
  return Boolean(element && q('link-source-dialog').contains(element))
}
