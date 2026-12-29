import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import ShowcaseLightbox from '@/features/detail/components/ShowcaseLightbox.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

const ITEMS = [
  {
    key: 'preview',
    src: '/preview.webp',
    videoSrc: '/preview.webp',
    alt: 'Preview',
    isVideo: false,
    blurred: false,
    nsfwLabel: 'R-rated Content',
    badgeLabel: 'PREVIEW',
    caption: 'Local preview',
    originalHref: '/preview.webp',
  },
  {
    key: 'civitai:0',
    src: '/one.png',
    videoSrc: '/one.png',
    alt: 'Example 1',
    isVideo: false,
    blurred: true,
    nsfwLabel: 'R-rated Content',
    badgeLabel: 'EXAMPLE 01 · CIVITAI',
    caption: 'a prompt',
    originalHref: '/one.png',
  },
  {
    key: 'civitai:1',
    src: '/two.mp4',
    videoSrc: '/two.mp4',
    alt: 'Example 2',
    isVideo: true,
    blurred: false,
    nsfwLabel: 'PG13',
    badgeLabel: 'EXAMPLE 02 · CIVITAI',
    caption: 'video example',
  },
]

let wrapper: VueWrapper | null = null

async function mountLightbox(activeKey = 'preview') {
  const host = document.createElement('div')
  document.body.appendChild(host)
  wrapper = mount(ShowcaseLightbox, {
    attachTo: host,
    props: { open: true, items: ITEMS, activeKey },
  })
  await nextTick()
  await nextTick()
  return wrapper
}

function q(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
})

afterEach(async () => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
})

describe('ShowcaseLightbox', () => {
  it('renders teleported full-frame media, cycles on arrows/Home/End and traps Escape', async () => {
    const w = await mountLightbox('preview')
    expect(q('detail-lightbox')).toBeTruthy()
    expect(q('detail-lightbox-image').getAttribute('src')).toBe('/preview.webp')
    expect(q('detail-lightbox-count').textContent).toBe('01 / 03')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    await nextTick()
    expect(w.emitted('select')?.at(-1)).toEqual(['civitai:1'])
    // Controlled component: parent applies the new activeKey.
    await w.setProps({ activeKey: 'civitai:1' })
    expect(q('detail-lightbox-video').getAttribute('src')).toBe('/two.mp4')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
    await nextTick()
    expect(w.emitted('select')?.at(-1)).toEqual(['preview'])
    await w.setProps({ activeKey: 'preview' })
    expect(q('detail-lightbox-image').getAttribute('src')).toBe('/preview.webp')

    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(esc)
    await nextTick()
    expect(esc.defaultPrevented).toBe(true)
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.emitted('select')).toHaveLength(2)
  })

  it('keeps NSFW items blurred until revealed and closes only on direct backdrop pointerdown', async () => {
    const w = await mountLightbox('civitai:0')
    expect(q('detail-lightbox-image').classList.contains('lm-lightbox-img-blurred')).toBe(true)
    expect(q('detail-lightbox-show')).toBeTruthy()

    q('detail-lightbox-show').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(w.emitted('reveal')).toEqual([['civitai:0']])

    await w.setProps({ items: ITEMS.map((item) => (item.key === 'civitai:0' ? { ...item, blurred: false } : item)) })
    expect(document.body.querySelector('[data-testid="detail-lightbox-show"]')).toBeNull()

    // Clicking the image itself does not dismiss; clicking the backdrop wrapper does.
    q('detail-lightbox-image').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(w.emitted('close') ?? []).toHaveLength(0)
    q('detail-lightbox-stage').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('shows Create as Recipe only when enabled and handles busy/imported states', async () => {
    const w = await mountLightbox('civitai:0')
    expect(document.body.querySelector('[data-testid="lightbox-create-recipe"]')).toBeNull()

    await w.setProps({ canCreateRecipe: true })
    const create = q('lightbox-create-recipe') as HTMLButtonElement
    expect(create.disabled).toBe(false)
    create.click()
    await nextTick()
    expect(w.emitted('create-recipe')).toEqual([['civitai:0']])
    expect(w.emitted('close')).toBeUndefined()

    await w.setProps({ createRecipeBusy: true })
    expect((q('lightbox-create-recipe') as HTMLButtonElement).disabled).toBe(true)
    await w.setProps({ createRecipeBusy: false, createRecipeImported: true })
    const imported = q('lightbox-create-recipe') as HTMLButtonElement
    expect(imported.disabled).toBe(true)
    expect(imported.getAttribute('title')).toBe('Recipe imported')
  })
})
