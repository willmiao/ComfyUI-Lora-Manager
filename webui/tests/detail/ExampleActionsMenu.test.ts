import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ExampleActionsMenu from '@/features/detail/components/ExampleActionsMenu.vue'
import type { ModelDetailExample } from '@/features/detail/modelDetail'
import { setI18nMessagesForTests } from '@/i18n'

interface MenuProps {
  open: boolean
  x: number
  y: number
  example: ModelDetailExample | null
  isPreviewSource?: boolean
  canManage?: boolean
  canSendImage?: boolean
  canCreateRecipe?: boolean
  createRecipeImported?: boolean
  createRecipeBusy?: boolean
  initialView?: 'actions' | 'rating'
}

const wrappers: VueWrapper[] = []

function makeExample(overrides: Partial<ModelDetailExample> = {}): ModelDetailExample {
  return {
    key: 'custom:abc123',
    source: 'custom',
    civitaiIndex: null,
    customId: 'abc123',
    url: '/example_images_static/custom_abc123.png',
    remoteUrl: '',
    localUrl: '/example_images_static/custom_abc123.png',
    localFileName: 'custom_abc123.png',
    thumbUrl: '/example_images_static/custom_abc123.png',
    showcaseThumbUrl: '/example_images_static/custom_abc123.png',
    isVideo: false,
    width: 1024,
    height: 1024,
    nsfwLevel: 4,
    meta: {
      prompt: 'a hooded mage in candlelight',
      negativePrompt: 'lowres',
      steps: '28',
      sampler: 'DPM++ 2M Karras',
      cfgScale: '4.5',
      seed: '42',
      model: 'Flux.1 D',
      size: '1024×1024',
      clipSkip: '2',
      raw: {},
    },
    ...overrides,
  }
}

function makeCivitaiExample(overrides: Partial<ModelDetailExample> = {}): ModelDetailExample {
  return makeExample({
    key: 'civitai:0',
    source: 'civitai',
    civitaiIndex: 0,
    customId: null,
    url: 'https://image.civitai.com/1.jpeg',
    remoteUrl: 'https://image.civitai.com/1.jpeg',
    localUrl: '',
    localFileName: '',
    thumbUrl: 'https://image.civitai.com/1.jpeg',
    showcaseThumbUrl: 'https://image.civitai.com/1.jpeg',
    ...overrides,
  })
}

function mountMenu(overrides: Partial<MenuProps> = {}): VueWrapper {
  const wrapper = mount(ExampleActionsMenu, {
    attachTo: document.body,
    props: {
      open: true,
      x: 120,
      y: 120,
      example: makeExample(),
      canManage: true,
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

function activeTestId(): string | undefined {
  return (document.activeElement as HTMLElement | null)?.dataset.testid
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  cleanup()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  vi.restoreAllMocks()
})

describe('ExampleActionsMenu — actions view', () => {
  it('renders the custom example actions with labels, roles, separator and danger styling', async () => {
    const wrapper = mountMenu()
    await settle()

    expect(qExists('example-actions-backdrop')).toBe(true)
    expect(q('example-actions-backdrop').className).toContain('z-[95]')

    const menu = q('example-actions-menu')
    expect(menu.getAttribute('role')).toBe('menu')
    expect(menu.getAttribute('aria-label')).toBe('Example actions')
    expect(menu.className).toContain('w-[224px]')
    expect(menu.className).toContain('z-[96]')
    expect(menu.className).toContain('rounded-xl')
    expect(menu.className).toContain('border-line-strong')
    expect(menu.className).toContain('bg-surface')
    expect(menu.className).toContain('max-h-[calc(100vh-16px)]')
    expect(menu.className).toContain('overflow-y-auto')
    expect(qExists('example-actions-title')).toBe(false)

    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    expect(items.map((item) => item.dataset.testid)).toEqual([
      'example-menu-set-preview',
      'example-menu-copy-prompt',
      'example-menu-rating',
      'example-menu-open-original',
      'example-menu-delete',
    ])
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1)
    expect(menu.querySelectorAll('[role="menuitemradio"]')).toHaveLength(0)

    expect(textOf(q('example-menu-set-preview'))).toBe('Set as preview')
    expect(textOf(q('example-menu-copy-prompt'))).toBe('Copy prompt')
    expect(textOf(q('example-menu-rating'))).toBe('Content rating R')
    expect(textOf(q('example-menu-open-original'))).toBe('Open original')
    expect(textOf(q('example-menu-delete'))).toBe('Delete example')

    for (const item of items) {
      expect((item as HTMLButtonElement).disabled).toBe(false)
    }
    // The image icon is accented; delete is the danger item.
    expect(q('example-menu-set-preview').querySelector('svg')?.getAttribute('class')).toContain('text-accent')
    expect(q('example-menu-delete').className).toContain('text-danger')
    expect(q('example-menu-delete').className).toContain('hover:bg-danger/10')
    expect(q('example-menu-delete').querySelector('svg')).not.toBeNull()
    expect(wrapper.emitted('close')).toBeUndefined()

    // CivitAI examples never offer deletion.
    await wrapper.setProps({ example: makeCivitaiExample() })
    await settle()
    expect(qExists('example-menu-delete')).toBe(false)
    expect(document.body.querySelectorAll('[role="menuitem"]')).toHaveLength(4)
    expect(qExists('example-menu-set-preview')).toBe(true)
    expect(qExists('example-menu-open-original')).toBe(true)
  })

  it('handles the preview-source and missing-example states', async () => {
    // Preview source: Set as preview becomes a disabled Current preview label,
    // and initial focus skips it to the next enabled item.
    const preview = mountMenu({ isPreviewSource: true })
    await settle()
    const previewButton = q<HTMLButtonElement>('example-menu-set-preview')
    expect(textOf(previewButton)).toBe('Current preview')
    expect(previewButton.disabled).toBe(true)
    expect(activeTestId()).toBe('example-menu-copy-prompt')
    await click(previewButton)
    expect(preview.emitted('set-preview')).toBeUndefined()
    expect(preview.emitted('close')).toBeUndefined()

    cleanup()

    // No example at all: preview/copy/open are disabled, delete is absent and
    // the rating entry stays available only while management is allowed.
    const empty = mountMenu({ example: null, canManage: true })
    await settle()
    expect(textOf(q('example-menu-set-preview'))).toBe('Set as preview')
    expect(q<HTMLButtonElement>('example-menu-set-preview').disabled).toBe(true)
    expect(q<HTMLButtonElement>('example-menu-copy-prompt').disabled).toBe(true)
    expect(q<HTMLButtonElement>('example-menu-open-original').disabled).toBe(true)
    expect(qExists('example-menu-delete')).toBe(false)
    expect(q<HTMLButtonElement>('example-menu-rating').disabled).toBe(false)
    expect(textOf(q('example-menu-rating'))).toBe('Content rating Unrated')
    expect(activeTestId()).toBe('example-menu-rating')
    await click(q('example-menu-set-preview'))
    await click(q('example-menu-copy-prompt'))
    await click(q('example-menu-open-original'))
    expect(empty.emitted('set-preview')).toBeUndefined()
    expect(empty.emitted('copy-prompt')).toBeUndefined()
    expect(empty.emitted('open-original')).toBeUndefined()
  })

  it('disables Copy prompt without a prompt and emits copy-prompt when available', async () => {
    const wrapper = mountMenu({ example: makeExample({ meta: null }) })
    await settle()

    const copy = q<HTMLButtonElement>('example-menu-copy-prompt')
    expect(copy.disabled).toBe(true)
    await click(copy)
    expect(wrapper.emitted('copy-prompt')).toBeUndefined()

    await wrapper.setProps({ example: makeExample() })
    await settle()
    expect(q<HTMLButtonElement>('example-menu-copy-prompt').disabled).toBe(false)

    await click(q('example-menu-copy-prompt'))
    expect(wrapper.emitted('copy-prompt')).toEqual([['custom:abc123']])
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('renders Create as Recipe when enabled, disables it for imported/busy states, and emits create-recipe + close', async () => {
    const hidden = mountMenu()
    await settle()
    expect(qExists('example-menu-create-recipe')).toBe(false)

    await hidden.setProps({ canCreateRecipe: true })
    await settle()
    const create = q<HTMLButtonElement>('example-menu-create-recipe')
    expect(textOf(create)).toBe('Create as Recipe')
    expect(create.disabled).toBe(false)

    await hidden.setProps({ createRecipeBusy: true })
    await settle()
    expect(q<HTMLButtonElement>('example-menu-create-recipe').disabled).toBe(true)
    await click(q('example-menu-create-recipe'))
    expect(hidden.emitted('create-recipe')).toBeUndefined()

    await hidden.setProps({ createRecipeBusy: false, createRecipeImported: true })
    await settle()
    const imported = q<HTMLButtonElement>('example-menu-create-recipe')
    expect(imported.disabled).toBe(true)
    expect(textOf(imported)).toBe('Recipe imported')

    await hidden.setProps({ createRecipeImported: false })
    await settle()
    await click(q('example-menu-create-recipe'))
    expect(hidden.emitted('create-recipe')).toEqual([['custom:abc123']])
    expect(hidden.emitted('close')).toHaveLength(1)
  })

  it('emits set-preview, open-original and delete with the example key', async () => {
    const wrapper = mountMenu()
    await settle()

    await click(q('example-menu-set-preview'))
    expect(wrapper.emitted('set-preview')).toEqual([['custom:abc123']])

    await click(q('example-menu-open-original'))
    expect(wrapper.emitted('open-original')).toEqual([['custom:abc123']])

    await click(q('example-menu-delete'))
    expect(wrapper.emitted('delete')).toEqual([['custom:abc123']])

    // Each action closes the menu (parent handlers are idempotent).
    expect(wrapper.emitted('close')).toHaveLength(3)
  })

  it('shows Send image above Set as preview only when canSendImage and non-video, and emits send-image + close once', async () => {
    const hiddenByDefault = mountMenu()
    await settle()
    expect(qExists('example-menu-send-image')).toBe(false)

    await hiddenByDefault.setProps({ canSendImage: true })
    await settle()
    const items = Array.from(
      document.body.querySelectorAll<HTMLElement>('[data-testid="example-actions-menu"] [role="menuitem"]'),
    )
    expect(items.map((item) => item.dataset.testid)).toEqual([
      'example-menu-send-image',
      'example-menu-set-preview',
      'example-menu-copy-prompt',
      'example-menu-rating',
      'example-menu-open-original',
      'example-menu-delete',
    ])
    const sendButton = q<HTMLButtonElement>('example-menu-send-image')
    expect(textOf(sendButton)).toBe('Send image to workflow')
    expect(sendButton.querySelector('svg')).not.toBeNull()

    // Viewport clamp uses estimatedHeight including the extra row (5 base rows + 1).
    await hiddenByDefault.setProps({ y: 99999 })
    await settle()
    // estimatedHeight = 6 * 36 + 26 = 242 -> maxTop = innerHeight - 242 - 8
    expect(parseFloat(q('example-actions-menu').style.top)).toBe(window.innerHeight - 242 - 8)

    await click(sendButton)
    expect(hiddenByDefault.emitted('send-image')).toEqual([['custom:abc123']])
    expect(hiddenByDefault.emitted('set-preview')).toBeUndefined()
    expect(hiddenByDefault.emitted('close')).toEqual([[]])

    // Video examples never offer Send image even with canSendImage=true.
    cleanup()
    const videoMenu = mountMenu({
      canSendImage: true,
      example: makeExample({ isVideo: true }),
    })
    await settle()
    expect(qExists('example-menu-send-image')).toBe(false)

    // Null example hides it as well.
    await videoMenu.setProps({ example: null })
    await settle()
    expect(qExists('example-menu-send-image')).toBe(false)
  })

  it('disables Content rating and Delete when management is not allowed', async () => {
    const wrapper = mountMenu()
    await settle()

    await wrapper.setProps({ canManage: false })
    await settle()

    const rating = q<HTMLButtonElement>('example-menu-rating')
    const del = q<HTMLButtonElement>('example-menu-delete')
    expect(rating.disabled).toBe(true)
    expect(del.disabled).toBe(true)
    // Preview, copy and open-original do not require management rights.
    expect(q<HTMLButtonElement>('example-menu-set-preview').disabled).toBe(false)
    expect(q<HTMLButtonElement>('example-menu-copy-prompt').disabled).toBe(false)
    expect(q<HTMLButtonElement>('example-menu-open-original').disabled).toBe(false)

    await click(rating)
    expect(qExists('example-actions-title')).toBe(false)
    expect(qExists('example-menu-set-preview')).toBe(true)

    await click(del)
    expect(wrapper.emitted('delete')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()

    await click(q('example-menu-set-preview'))
    expect(wrapper.emitted('set-preview')).toEqual([['custom:abc123']])
  })
})

describe('ExampleActionsMenu — content rating view', () => {
  it('opens the rating submenu, marks the current option, supports Back and emits set-rating + close', async () => {
    const wrapper = mountMenu()
    await settle()

    await click(q('example-menu-rating'))
    expect(qExists('example-menu-set-preview')).toBe(false)
    expect(qExists('example-menu-delete')).toBe(false)
    expect(textOf(q('example-actions-title'))).toBe('Content rating')
    const back = q('example-menu-back')
    expect(back.getAttribute('aria-label')).toBe('Back')
    expect(back.querySelector('svg')).not.toBeNull()

    const levels = [1, 2, 4, 8, 16]
    const options = levels.map((level) => q(`example-rating-option-${level}`))
    expect(options.every((option) => option.getAttribute('role') === 'menuitemradio')).toBe(true)
    expect(options.map((option) => option.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'true',
      'false',
      'false',
    ])
    expect(options.map((option) => textOf(option))).toEqual(['PG', 'PG13', 'R', 'X', 'XXX'])
    // Only the current option shows the check icon.
    expect(q('example-rating-option-4').querySelector('svg')).not.toBeNull()
    expect(q('example-rating-option-1').querySelector('svg')).toBeNull()
    // Focus lands on the current option.
    expect(activeTestId()).toBe('example-rating-option-4')

    // Back returns to the actions view and focuses the first enabled action.
    await click(back)
    expect(qExists('example-actions-title')).toBe(false)
    expect(qExists('example-menu-back')).toBe(false)
    expect(qExists('example-menu-set-preview')).toBe(true)
    expect(activeTestId()).toBe('example-menu-set-preview')
    expect(wrapper.emitted('close')).toBeUndefined()

    await click(q('example-menu-rating'))
    expect(activeTestId()).toBe('example-rating-option-4')
    await click(q('example-rating-option-8'))
    expect(wrapper.emitted('set-rating')).toEqual([['custom:abc123', 8]])
    expect(wrapper.emitted('close')).toEqual([[]])

    // Reopening resets the view; changing the example while open also resets.
    await wrapper.setProps({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    expect(qExists('example-actions-title')).toBe(false)
    expect(qExists('example-menu-set-preview')).toBe(true)

    await click(q('example-menu-rating'))
    expect(qExists('example-actions-title')).toBe(true)
    await wrapper.setProps({ example: makeCivitaiExample() })
    await settle()
    expect(qExists('example-actions-title')).toBe(false)
    expect(qExists('example-menu-set-preview')).toBe(true)
    expect(qExists('example-menu-delete')).toBe(false)
    expect(activeTestId()).toBe('example-menu-set-preview')
  })

  it('renders options directly for initialView="rating" without Back and supports arrow navigation', async () => {
    const wrapper = mountMenu({ initialView: 'rating', example: makeExample({ nsfwLevel: 8 }) })
    await settle()

    expect(qExists('example-actions-title')).toBe(true)
    expect(textOf(q('example-actions-title'))).toBe('Content rating')
    expect(qExists('example-menu-back')).toBe(false)
    expect(qExists('example-menu-set-preview')).toBe(false)
    expect(q('example-rating-option-8').getAttribute('aria-checked')).toBe('true')
    expect(activeTestId()).toBe('example-rating-option-8')

    // Arrow keys cycle the radio options (current → next → wrap → wrap back).
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-rating-option-16')
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-rating-option-1')
    dispatchKey(document.activeElement!, 'ArrowUp')
    expect(activeTestId()).toBe('example-rating-option-16')
    dispatchKey(document.activeElement!, 'Home')
    expect(activeTestId()).toBe('example-rating-option-1')
    dispatchKey(document.activeElement!, 'End')
    expect(activeTestId()).toBe('example-rating-option-16')
    dispatchKey(document.activeElement!, 'Tab')
    expect(activeTestId()).toBe('example-rating-option-1')
    dispatchKey(document.activeElement!, 'Tab', { shiftKey: true })
    expect(activeTestId()).toBe('example-rating-option-16')

    await click(q('example-rating-option-16'))
    expect(wrapper.emitted('set-rating')).toEqual([['custom:abc123', 16]])
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('shows Unrated below level 1 and normalizes bitmask levels onto option levels', async () => {
    const wrapper = mountMenu({ example: makeExample({ nsfwLevel: 0 }) })
    await settle()
    expect(textOf(q('example-menu-rating'))).toBe('Content rating Unrated')

    await click(q('example-menu-rating'))
    expect(qExists('example-rating-option-1')).toBe(true)
    for (const level of [1, 2, 4, 8, 16]) {
      expect(q(`example-rating-option-${level}`).getAttribute('aria-checked')).toBe('false')
    }
    expect(document.body.querySelector('[role="menuitemradio"] svg')).toBeNull()

    await click(q('example-menu-back'))
    // 12 = X (8) | R (4) collapses to X.
    await wrapper.setProps({ example: makeExample({ nsfwLevel: 12 }) })
    await settle()
    expect(textOf(q('example-menu-rating'))).toBe('Content rating X')
    await click(q('example-menu-rating'))
    expect(q('example-rating-option-8').getAttribute('aria-checked')).toBe('true')
    expect(q('example-rating-option-4').getAttribute('aria-checked')).toBe('false')
  })
})

describe('ExampleActionsMenu — keyboard, dismissal and focus', () => {
  it('cycles enabled actions with Arrow/Home/End/Tab, skips disabled items and closes on Escape', async () => {
    const wrapper = mountMenu()
    await settle()
    expect(activeTestId()).toBe('example-menu-set-preview')

    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-menu-copy-prompt')
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-menu-rating')
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-menu-open-original')
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-menu-delete')
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-menu-set-preview')
    dispatchKey(document.activeElement!, 'ArrowUp')
    expect(activeTestId()).toBe('example-menu-delete')
    dispatchKey(document.activeElement!, 'Home')
    expect(activeTestId()).toBe('example-menu-set-preview')
    dispatchKey(document.activeElement!, 'End')
    expect(activeTestId()).toBe('example-menu-delete')
    dispatchKey(document.activeElement!, 'Tab')
    expect(activeTestId()).toBe('example-menu-set-preview')
    dispatchKey(document.activeElement!, 'Tab', { shiftKey: true })
    expect(activeTestId()).toBe('example-menu-delete')

    // Escape closes and must not reach the parent dialog's document listener.
    const parentKeydown = vi.fn()
    document.addEventListener('keydown', parentKeydown, true)
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(parentKeydown).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toEqual([[]])
    document.removeEventListener('keydown', parentKeydown, true)

    cleanup()

    // Disabled actions are skipped by roving focus.
    const disabled = mountMenu({ isPreviewSource: true, canManage: false })
    await settle()
    expect(activeTestId()).toBe('example-menu-copy-prompt')
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-menu-open-original')
    dispatchKey(document.activeElement!, 'ArrowDown')
    expect(activeTestId()).toBe('example-menu-copy-prompt')
    expect(disabled.emitted('close')).toBeUndefined()
  })

  it('dismisses from the backdrop (pointerdown, click, contextmenu) without bubbling to the parent dialog', async () => {
    const wrapper = mountMenu()
    await settle()

    const parentPointer = vi.fn()
    document.addEventListener('pointerdown', parentPointer)
    const backdrop = q('example-actions-backdrop')

    // pointerdown dismisses and stops propagation so Reka's outside-pointer
    // handler on the parent detail dialog does not fire.
    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true })
    backdrop.dispatchEvent(down)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(parentPointer).not.toHaveBeenCalled()

    // The trailing click from the same gesture is swallowed (no double close).
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    // Presses inside the menu never close it or reach the document listener.
    q('example-menu-set-preview').dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, cancelable: true }),
    )
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(parentPointer).not.toHaveBeenCalled()
    document.removeEventListener('pointerdown', parentPointer)

    cleanup()

    // A plain scripted click on the backdrop also closes.
    const clicked = mountMenu()
    await settle()
    await click(q('example-actions-backdrop'))
    expect(clicked.emitted('close')).toEqual([[]])

    cleanup()

    // Right-clicking the backdrop closes and suppresses the native menu.
    const context = mountMenu()
    await settle()
    const contextEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    q('example-actions-backdrop').dispatchEvent(contextEvent)
    await settle()
    expect(contextEvent.defaultPrevented).toBe(true)
    expect(context.emitted('close')).toEqual([[]])
  })

  it('closes on window scroll and resize but ignores scrolling inside the menu', async () => {
    const wrapper = mountMenu()
    await settle()

    const menu = q('example-actions-menu')
    menu.dispatchEvent(new Event('scroll', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    window.dispatchEvent(new Event('scroll'))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    window.dispatchEvent(new Event('resize'))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('restores focus on close, ignores disconnected triggers, stays inert while closed and cleans up on unmount', async () => {
    // Closed: nothing renders and global listeners do nothing.
    const closed = mountMenu({ open: false })
    await settle()
    expect(qExists('example-actions-backdrop')).toBe(false)
    expect(qExists('example-actions-menu')).toBe(false)
    dispatchKey(window, 'Escape')
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('scroll'))
    await settle()
    expect(closed.emitted('close')).toBeUndefined()

    await closed.setProps({ open: true })
    await settle()
    expect(qExists('example-actions-menu')).toBe(true)
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    closed.unmount()
    wrappers.splice(wrappers.indexOf(closed), 1)
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function), true)
    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('scroll', expect.any(Function), true)
    // Dispatching after unmount is harmless.
    dispatchKey(window, 'Escape')
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('scroll'))
    removeSpy.mockRestore()

    // Restores the element that owned focus before opening.
    const trigger = document.createElement('button')
    trigger.textContent = 'Example trigger'
    document.body.appendChild(trigger)
    trigger.focus()
    const wrapper = mountMenu()
    await settle()
    expect(activeTestId()).toBe('example-menu-set-preview')
    await wrapper.setProps({ open: false })
    await settle()
    expect(qExists('example-actions-menu')).toBe(false)
    expect(document.activeElement).toBe(trigger)
    trigger.remove()

    // A trigger removed while the menu is open is not focused on close.
    cleanup()
    const stale = document.createElement('button')
    document.body.appendChild(stale)
    stale.focus()
    const staleMenu = mountMenu()
    await settle()
    expect(activeTestId()).toBe('example-menu-set-preview')
    stale.remove()
    await staleMenu.setProps({ open: false })
    await settle()
    expect(document.activeElement).not.toBe(stale)

    // If the parent moves focus to another control while closing (for example
    // opening the delete confirmation), the menu does not steal it back.
    cleanup()
    const external = document.createElement('button')
    external.textContent = 'Confirmation control'
    document.body.appendChild(external)
    const handoff = mountMenu()
    await settle()
    external.focus()
    await handoff.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(external)
    external.remove()
  })

  it('clamps the menu inside the viewport with 8px margins', async () => {
    const originalWidth = window.innerWidth
    const originalHeight = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 500 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 400 })
    try {
      const wrapper = mountMenu({ x: 490, y: 390 })
      await settle()
      const menu = q('example-actions-menu')
      expect(menu.style.left).toBe('268px') // 500 - 224 - 8
      const top = parseFloat(menu.style.top)
      expect(top).toBeGreaterThanOrEqual(8)
      expect(top).toBeLessThan(390)
      expect(top).toBeLessThanOrEqual(400 - 8 - 160)

      await wrapper.setProps({ x: 2, y: -40 })
      await settle()
      expect(menu.style.left).toBe('8px')
      expect(menu.style.top).toBe('8px')
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalWidth,
      })
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        writable: true,
        value: originalHeight,
      })
    }
  })
})
