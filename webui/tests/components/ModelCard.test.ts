import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ModelCard from '@/features/library/components/ModelCard.vue'
import { captureVideoPoster, resetVideoPosterCacheForTests } from '@/lib/videoPosterCache'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { makeModel, makeSettings, resetI18n } from './fixtures'

function mountCard(
  model: Partial<LoraModel> = {},
  settings = makeSettings(),
  props: Record<string, unknown> = {},
) {
  const fullModel = makeModel(model)
  const wrapper = mount(ModelCard, {
    props: {
      model: fullModel,
      settings,
      ...props,
    },
  })
  return { wrapper, model: fullModel, settings }
}

/** Adds a bubble listener to the mount target to assert stopPropagation. */
function spyOnMountParent(wrapper: VueWrapper) {
  const parent = wrapper.element.parentElement as HTMLElement
  const spy = vi.fn()
  parent.addEventListener('click', spy)
  return spy
}

beforeEach(() => {
  resetI18n()
  resetVideoPosterCacheForTests()
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => 'blob:cached-video-poster'),
  })
})

afterEach(() => {
  resetI18n()
  resetVideoPosterCacheForTests()
  vi.restoreAllMocks()
  Reflect.deleteProperty(URL, 'createObjectURL')
})

describe('ModelCard — overlay title and fixed meta', () => {
  it('renders the full title in the overlay with a title tooltip and 3-line clamp', () => {
    const longTitle =
      'Illustrious_Anime_Painterly_Portrait_Style_Vol2_SDXL_Flux_Compatible_000004500_Extended_Edition'
    const { wrapper } = mountCard({ model_name: longTitle })
    const title = wrapper.get('[data-testid="card-title"]')

    expect(title.text()).toBe(longTitle)
    expect(title.attributes('title')).toBe(longTitle)
    expect(title.classes()).toContain('clamp-3')
    expect(title.classes()).toContain('pointer-events-none')
    const cover = wrapper.get('[data-testid="card-cover"]')
    expect(cover.classes()).toContain('aspect-[4/5]')
    expect(cover.find('.lm-scrim').exists()).toBe(true)
    expect(cover.element.contains(title.element)).toBe(true)
  })

  it('uses the file name as the overlay title when model_name_display is file_name', () => {
    const { wrapper } = mountCard(
      { model_name: 'Readable Name', file_name: 'readable_name.safetensors' },
      makeSettings({ model_name_display: 'file_name' }),
    )
    const title = wrapper.get('[data-testid="card-title"]')
    expect(title.text()).toBe('readable_name.safetensors')
    expect(title.attributes('title')).toBe('readable_name.safetensors')
  })

  it('renders three fixed tracks for BASE · VERSION · SIZE with full title tooltip', () => {
    const { wrapper } = mountCard()
    const meta = wrapper.get('[data-testid="card-meta"]')
    expect(wrapper.get('[data-testid="card-meta-base"]').text()).toBe('SDXL 1.0')
    expect(wrapper.get('[data-testid="card-meta-base"]').classes()).toContain('lm-card-base-chip')
    expect(wrapper.get('[data-testid="card-meta-version"]').text()).toBe('V2')
    expect(wrapper.get('[data-testid="card-meta-size"]').text()).toBe('156 MB')
    expect(meta.attributes('title')).toBe('SDXL 1.0 · V2 · 156 MB')
    expect(wrapper.get('[data-testid="card-meta-base"]').classes()).toContain('max-w-[45%]')
    expect(wrapper.get('[data-testid="card-meta-base"]').classes()).toContain('truncate')
    expect(wrapper.get('[data-testid="card-meta-version"]').classes()).toContain('flex-1')
    expect(wrapper.get('[data-testid="card-meta-size"]').classes()).toContain('shrink-0')

    const row = wrapper.get('[data-testid="card-meta-row"]')
    expect(row.classes()).toContain('lm-card-meta')
  })

  it('renders compact Wan base/version while keeping full names in tooltips', () => {
    const { wrapper } = mountCard({
      base_model: 'Wan Video 2.2 I2V-A14B',
      auto_tags: ['HIGH'],
      civitai: { name: 'WAN 2.2 I2V V3.0HighNoise' },
    })
    const base = wrapper.get('[data-testid="card-meta-base"]')
    expect(base.text()).toBe('Wan2.2 I2V')
    expect(base.attributes('title')).toBe('Wan Video 2.2 I2V-A14B')
    expect(wrapper.get('[data-testid="card-meta-version"]').text()).toBe('V3.0')
    expect(wrapper.get('[data-testid="card-meta"]').attributes('title')).toBe(
      'Wan Video 2.2 I2V-A14B · WAN 2.2 I2V V3.0HighNoise · HIGH · 156 MB',
    )
  })

  it('renders non-Wan version names without prefix or bracket shortening', () => {
    const { wrapper } = mountCard({
      base_model: 'Flux.1 D',
      civitai: { name: 'Flux.1 D v5.0' },
    })
    expect(wrapper.get('[data-testid="card-meta-base"]').text()).toBe('Flux.1 D')
    expect(wrapper.get('[data-testid="card-meta-version"]').text()).toBe('Flux.1 D v5.0')
    expect(wrapper.get('[data-testid="card-meta-version"]').attributes('title')).toBe('Flux.1 D v5.0')
    expect(wrapper.get('[data-testid="card-meta"]').attributes('title')).toBe(
      'Flux.1 D · Flux.1 D v5.0 · 156 MB',
    )
  })

  it('places HIGH/LOW chips in the right tail slot outside the version dot separator', () => {
    const withVer = mountCard({ base_model: 'Wan Video 2.2 I2V-A14B', auto_tags: ['HIGH'], civitai: { name: 'v1.0' } }).wrapper
    const order = Array.from(withVer.get('[data-testid="card-meta"]').element.querySelectorAll('[data-testid]'))
      .map((el) => el.getAttribute('data-testid'))
    expect(order.indexOf('card-meta-version')).toBeLessThan(order.indexOf('card-hl-high'))
    expect(order.indexOf('card-hl-high')).toBeLessThan(order.indexOf('card-meta-size'))

    const emptyVer = mountCard({
      base_model: 'Wan Video 2.2 I2V-A14B',
      auto_tags: ['HIGH'],
      civitai: { name: 'Wan2.2-HighNoise' },
    }).wrapper
    expect(emptyVer.find('[data-testid="card-meta-version"]').exists()).toBe(false)
    expect(emptyVer.get('[data-testid="card-meta-tail"] [data-testid="card-hl-high"]').text()).toBe('HIGH')
    expect(emptyVer.get('[data-testid="card-meta"]').text()).not.toContain('·')
  })

  it('drops version and size tracks when absent', () => {
    const noVersion = mountCard({ civitai: { modelId: 5 } })
    expect(noVersion.wrapper.find('[data-testid="card-meta-version"]').exists()).toBe(false)
    expect(noVersion.wrapper.get('[data-testid="card-meta-size"]').text()).toBe('156 MB')

    const unknownBase = mountCard({ base_model: null })
    expect(unknownBase.wrapper.get('[data-testid="card-meta-base"]').text()).toBe('Unknown')

    const noSize = mountCard({ file_size: 0 })
    expect(noSize.wrapper.find('[data-testid="card-meta-size"]').exists()).toBe(false)
    expect(noSize.wrapper.get('[data-testid="card-meta-version"]').text()).toBe('V2')
  })

  it('renders no bottom-right footer action button so meta row is pure text', () => {
    const { wrapper } = mountCard()
    expect(wrapper.find('[data-testid="card-footer-action"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="card-meta-row"]').classes()).toContain('lm-card-meta')
  })

  it('keeps the cover, gap and meta footprint identical regardless of title length', () => {
    const short = mountCard({ model_name: 'A' }).wrapper
    const long = mountCard({ model_name: 'A'.repeat(160) }).wrapper
    for (const wrapper of [short, long]) {
      expect(wrapper.get('[data-testid="model-card"]').classes()).toEqual(
        expect.arrayContaining(['flex', 'flex-col', 'gap-[6px]']),
      )
      expect(wrapper.get('[data-testid="card-cover"]').classes()).toContain('aspect-[4/5]')
      expect(wrapper.get('[data-testid="card-meta-row"]').classes()).toContain('lm-card-meta')
      // Title lives inside the cover, so it cannot add a layout row.
      expect(wrapper.get('[data-testid="card-cover"]').element.contains(wrapper.get('[data-testid="card-title"]').element)).toBe(true)
    }
  })
})

describe('ModelCard — subtype badge and update chip', () => {
  it('hides redundant LORA badge on plain LoRA and shows distinct non-default subtype badges with tooltip', () => {
    const { wrapper } = mountCard()
    expect(wrapper.find('[data-testid="card-type-badge"]').exists()).toBe(false)
    const locon = mountCard({ sub_type: 'locon' }).wrapper
    const badge = locon.get('[data-testid="card-type-badge"]')
    expect(badge.text()).toBe('LYCORIS')
    expect(badge.attributes('title')).toBe('LyCORIS')
    expect(badge.element.closest('[data-slot="top-left"]')).not.toBeNull()
  })

  it('renders DoRA and Diffusion badges with their full tooltip names', () => {
    const dora = mountCard({ sub_type: 'dora' }).wrapper
    const doraBadge = dora.get('[data-testid="card-type-badge"]')
    expect(doraBadge.text()).toBe('DORA')
    expect(doraBadge.attributes('title')).toBe('DoRA')

    const diffusion = mountCard({ sub_type: 'diffusion_model' }).wrapper
    const diffusionBadge = diffusion.get('[data-testid="card-type-badge"]')
    expect(diffusionBadge.text()).toBe('DIFFUSION')
    expect(diffusionBadge.attributes('title')).toBe('Diffusion Model')
    // All subtype badges share the same glass treatment.
    expect(diffusionBadge.classes()).toEqual(doraBadge.classes())
    const ckptBadge = mountCard({ sub_type: 'checkpoint' }, makeSettings(), { subtypeBadgeMode: 'all' }).wrapper.get('[data-testid="card-type-badge"]')
    const dmBadge = mountCard({ sub_type: 'diffusion_model' }, makeSettings(), { subtypeBadgeMode: 'all' }).wrapper.get('[data-testid="card-type-badge"]')
    expect(ckptBadge.text()).toBe('CKPT')
    expect(dmBadge.text()).toBe('DM')
    expect(dmBadge.classes()).toEqual(ckptBadge.classes())
  })

  it('hides the subtype badge when showSubtype is false but keeps the update chip', () => {
    const hidden = mountCard({ update_available: true }, makeSettings(), { showSubtype: false }).wrapper
    expect(hidden.find('[data-testid="card-type-badge"]').exists()).toBe(false)
    expect(hidden.find('[data-testid="card-update-chip"]').exists()).toBe(true)
  })

  it('renders UPDATE and subtype badge together at top-left in normal mode with top-right free', () => {
    const { wrapper } = mountCard({ sub_type: 'dora', update_available: true })
    const chip = wrapper.get('[data-testid="card-update-chip"]')
    const badge = wrapper.get('[data-testid="card-type-badge"]')
    expect(chip.text().toUpperCase()).toBe('UPDATE')
    expect(chip.element.closest('[data-slot="top-left"]')).toBe(badge.element.closest('[data-slot="top-left"]'))
    // Subtype badge first, UPDATE chip to its right.
    const kids = Array.from(badge.element.parentElement!.children)
    expect(kids.indexOf(badge.element)).toBeLessThan(kids.indexOf(chip.element))
    expect(wrapper.find('[data-slot="top-right"]').exists()).toBe(false)
  })

  it('keeps badges at top-left and checkbox at top-right in bulk mode', () => {
    const { wrapper } = mountCard({ sub_type: 'dora', update_available: true }, makeSettings(), { bulkMode: true })
    const chip = wrapper.get('[data-testid="card-update-chip"]')
    const badge = wrapper.get('[data-testid="card-type-badge"]')
    expect(chip.element.closest('[data-slot="top-left"]')).not.toBeNull()
    expect(badge.element.closest('[data-slot="top-left"]')).not.toBeNull()
    expect(chip.element.closest('[data-slot="top-left"]')).toBe(badge.element.closest('[data-slot="top-left"]'))
    expect(badge.element.closest('[data-slot="top-right"]')).toBeNull()
    expect(chip.element.closest('[data-slot="top-right"]')).toBeNull()
    // Top-right is reserved for the bulk checkbox.
    expect(wrapper.get('[data-slot="top-right"]').attributes('data-testid')).toBe('card-checkbox')
  })

  it('omits the UPDATE chip when no update is available', () => {
    const { wrapper } = mountCard({ update_available: false })
    expect(wrapper.find('[data-testid="card-update-chip"]').exists()).toBe(false)
  })
})

describe('ModelCard — workflow badge', () => {
  it('renders the accent glass chip outside the hover-yielding top-badges group', () => {
    const { wrapper } = mountCard({
      recipe_data: { id: 'r1', title: 'With workflow', has_workflow: true, loras: [] },
    })
    const chip = wrapper.get('[data-testid="card-workflow-chip"]')
    const host = chip.element.parentElement as HTMLElement

    expect(host.classList.contains('lm-card-workflow-badge')).toBe(true)
    expect(host.classList.contains('lm-card-top-badges')).toBe(false)
    expect(host.dataset.slot).toBe('top-left')
    expect(chip.classes()).toEqual(
      expect.arrayContaining([
        'lm-card-workflow-chip',
        'bg-[var(--lm-glass)]',
        'backdrop-blur-md',
        'h-[var(--lm-card-chip-h)]',
        'w-[var(--lm-card-chip-h)]',
      ]),
    )
    expect(chip.attributes('title')).toBeTruthy()
  })

  it('omits the workflow badge without has_workflow or outside recipe cards', () => {
    const noWorkflow = mountCard({
      recipe_data: { id: 'r2', title: 'No workflow', has_workflow: false, loras: [] },
    }).wrapper
    const modelCard = mountCard().wrapper

    expect(noWorkflow.find('[data-testid="card-workflow-chip"]').exists()).toBe(false)
    expect(modelCard.find('[data-testid="card-workflow-chip"]').exists()).toBe(false)
  })
})

describe('ModelCard — activation and keyboard', () => {
  it('emits activate(model, {shiftKey}) on a card click', async () => {
    const { wrapper, model } = mountCard()
    const card = wrapper.get('[data-testid="model-card"]')

    await card.trigger('click')
    expect(wrapper.emitted('activate')).toEqual([[model, { shiftKey: false }]])

    await card.trigger('click', { shiftKey: true })
    expect(wrapper.emitted('activate')?.[1]).toEqual([model, { shiftKey: true }])
  })

  it('activates when clicking the image, title and meta row', async () => {
    const { wrapper, model } = mountCard()
    await wrapper.get('[data-testid="card-image"]').trigger('click')
    await wrapper.get('[data-testid="card-title"]').trigger('click')
    await wrapper.get('[data-testid="card-meta"]').trigger('click')
    expect(wrapper.emitted('activate')).toEqual([
      [model, { shiftKey: false }],
      [model, { shiftKey: false }],
      [model, { shiftKey: false }],
    ])
  })

  it('activates from the dedicated open button', async () => {
    const { wrapper, model } = mountCard()
    const open = wrapper.get('[data-testid="card-open"]')
    expect(open.element.tagName).toBe('BUTTON')
    await open.trigger('click')
    expect(wrapper.emitted('activate')).toEqual([[model, { shiftKey: false }]])
  })

  it('does not treat keyboard activation on a nested control as card activation', async () => {
    const { wrapper } = mountCard()
    await wrapper.get('[data-testid="card-favorite"]').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('activate')).toBeUndefined()
  })

  it('ignores unrelated keys on the card root', async () => {
    const { wrapper } = mountCard()
    await wrapper.get('[data-testid="model-card"]').trigger('keydown', { key: 'a' })
    expect(wrapper.emitted('activate')).toBeUndefined()
  })

  it('uses a dedicated open button instead of making the whole card a button', () => {
    const { wrapper } = mountCard()
    const card = wrapper.get('[data-testid="model-card"]')
    expect(card.attributes('role')).toBeUndefined()
    expect(card.attributes('tabindex')).toBeUndefined()
    expect(card.attributes('aria-label')).toBeUndefined()
    expect(card.attributes('aria-pressed')).toBeUndefined()
    expect(card.attributes('data-file-path')).toBe('anime/anime_style.safetensors')
    const open = wrapper.get('[data-testid="card-open"]')
    expect(open.attributes('aria-label')).toContain('Anime Style LoRA')
    expect(open.attributes('aria-pressed')).toBeUndefined()
    expect(open.element.closest('[role="button"]')).toBeNull()
  })

  it('supports a class attribute passthrough / caller test hooks', () => {
    const { wrapper } = mountCard()
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['lm-model-card', 'model-card']))
  })
})

describe('ModelCard — bulk mode', () => {
  it('keeps badge fixed at top-left, shows a checkbox top-right and no hover pill in bulk mode', () => {
    const { wrapper } = mountCard({ sub_type: 'dora' }, makeSettings(), { bulkMode: true })
    expect(wrapper.find('[data-testid="card-type-badge"]').element.closest('[data-slot="top-left"]')).not.toBeNull()
    const checkbox = wrapper.get('[data-testid="card-checkbox"]')
    expect(checkbox.attributes('role')).toBe('checkbox')
    expect(checkbox.attributes('aria-checked')).toBe('false')
    expect(checkbox.element.closest('[data-slot="top-right"]')).not.toBeNull()
    expect(wrapper.find('[data-testid="card-hover-pill"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="model-card"]').classes()).not.toContain('is-selected')
    expect(wrapper.get('[data-testid="model-card"]').attributes('aria-pressed')).toBeUndefined()
    expect(wrapper.find('[data-testid="card-open"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="model-card"]').attributes('data-bulk-mode')).toBe('true')
  })

  it('renders the selected ring, checked box and aria state when selected', () => {
    const { wrapper } = mountCard({}, makeSettings(), { bulkMode: true, selected: true })
    const card = wrapper.get('[data-testid="model-card"]')
    expect(card.classes()).toContain('is-selected')
    expect(card.attributes('data-selected')).toBe('true')
    expect(card.attributes('aria-pressed')).toBeUndefined()
    expect(card.attributes('aria-label')).toBeUndefined()
    expect(wrapper.find('[data-testid="card-selected-ring"]').exists()).toBe(false)
    expect(wrapper.findAll('.lm-card-cover')).toHaveLength(1)

    const checkbox = wrapper.get('[data-testid="card-checkbox"]')
    expect(checkbox.attributes('aria-checked')).toBe('true')
    expect(checkbox.attributes('aria-label')).toBe('Deselect Anime Style LoRA')
    expect(checkbox.find('svg').exists()).toBe(true)
  })

  it('emits activate once with shiftKey from the checkbox and stops propagation', async () => {
    const { wrapper, model } = mountCard({}, makeSettings(), { bulkMode: true })
    const parentClick = spyOnMountParent(wrapper)
    const checkbox = wrapper.get('[data-testid="card-checkbox"]')

    await checkbox.trigger('click')
    expect(wrapper.emitted('activate')).toEqual([[model, { shiftKey: false }]])
    expect(parentClick).not.toHaveBeenCalled()

    await checkbox.trigger('click', { shiftKey: true })
    expect(wrapper.emitted('activate')?.[1]).toEqual([model, { shiftKey: true }])
  })

  it('toggles selection when the card body is clicked in bulk mode', async () => {
    const { wrapper, model } = mountCard({}, makeSettings(), { bulkMode: true })
    await wrapper.get('[data-testid="card-image"]').trigger('click', { shiftKey: true })
    expect(wrapper.emitted('activate')).toEqual([[model, { shiftKey: true }]])
  })

  it('has a single favorite control even in bulk mode or for favorited cards', () => {
    const { wrapper } = mountCard({ favorite: true }, makeSettings(), { bulkMode: true })
    expect(wrapper.find('[data-testid="card-meta-favorite"]').exists()).toBe(false)
  })
})

describe('ModelCard — favorite, source, copy actions', () => {
  it('has no second favorite star in the meta row and toggles favorite only from the hover pill', async () => {
    const fav = mountCard({ favorite: true })
    expect(fav.wrapper.find('[data-testid="card-meta-favorite"]').exists()).toBe(false)
    const star = fav.wrapper.get('[data-testid="card-favorite"]')
    expect(star.attributes('aria-label')).toBe('Remove from favorites')
    expect(star.attributes('aria-pressed')).toBe('true')
    expect(star.find('svg').attributes('fill')).toBe('currentColor')
    expect(mountCard({ favorite: false }).wrapper.find('[data-testid="card-favorite"]').attributes('aria-pressed')).toBe('false')

    const { wrapper, model } = mountCard({ favorite: true })
    const parentClick = spyOnMountParent(wrapper)
    await wrapper.get('[data-testid="card-favorite"]').trigger('click')
    expect(wrapper.emitted('toggle-favorite')).toEqual([[model]])
    expect(wrapper.emitted('activate')).toBeUndefined()
    expect(parentClick).not.toHaveBeenCalled()
  })

  it('does not activate the card when clicking the hover pill padding', async () => {
    const { wrapper } = mountCard()
    await wrapper.get('[data-testid="card-hover-pill"]').trigger('click')
    expect(wrapper.emitted('activate')).toBeUndefined()
  })

  it('shows the favorite hover button only when showFavorite is true', () => {
    const hidden = mountCard({ favorite: true }, makeSettings(), { showFavorite: false }).wrapper
    expect(hidden.find('[data-testid="card-favorite"]').exists()).toBe(false)
    // The rest of the pill remains available.
    expect(hidden.find('[data-testid="card-open-source"]').exists()).toBe(true)
    expect(hidden.find('[data-testid="card-copy-syntax"]').exists()).toBe(true)
    expect(hidden.find('[data-testid="card-edit"]').exists()).toBe(false)

    const shown = mountCard({ favorite: false }).wrapper
    expect(shown.find('[data-testid="card-edit"]').exists()).toBe(false)
    expect(shown.find('[data-testid="card-favorite"]').exists()).toBe(true)
    expect(shown.get('[data-testid="card-favorite"]').attributes('aria-pressed')).toBe('false')
  })

  it('disables favorite controls while favoritePending and ignores clicks', async () => {
    const { wrapper } = mountCard({ favorite: true }, makeSettings(), { favoritePending: true })
    const pillFav = wrapper.get('[data-testid="card-favorite"]')
    expect(pillFav.attributes('disabled')).toBeDefined()
    expect(pillFav.attributes('aria-busy')).toBe('true')

    await pillFav.trigger('click')
    expect(wrapper.emitted('toggle-favorite')).toBeUndefined()
    expect(wrapper.emitted('activate')).toBeUndefined()
  })

  it('disables the globe without a source target and never emits', async () => {
    const { wrapper } = mountCard({ civitai: null, source_url: undefined, hf_url: undefined })
    const globe = wrapper.get('[data-testid="card-open-source"]')
    expect(globe.attributes('disabled')).toBeDefined()
    expect(globe.attributes('aria-disabled')).toBe('true')
    expect(globe.attributes('aria-label')).toBe('Not available from Civitai')
    expect(globe.attributes('title')).toBe('Not available from Civitai')

    await globe.trigger('click')
    expect(wrapper.emitted('open-source')).toBeUndefined()
    expect(wrapper.emitted('activate')).toBeUndefined()
  })

  it('emits open-source when a Civitai, Hugging Face or other source target exists', async () => {
    const civitai = mountCard()
    await civitai.wrapper.get('[data-testid="card-open-source"]').trigger('click')
    expect(civitai.wrapper.emitted('open-source')).toEqual([[civitai.model]])
    expect(civitai.wrapper.emitted('activate')).toBeUndefined()
    expect(civitai.wrapper.get('[data-testid="card-open-source"]').attributes('title')).toBe('View on Civitai')

    const hf = mountCard({ civitai: null, hf_url: 'https://huggingface.co/example/model' })
    expect(hf.wrapper.get('[data-testid="card-open-source"]').attributes('title')).toBe('View on Hugging Face')

    const other = mountCard({
      civitai: null,
      source_url: 'https://github.com/example/model',
      source_platform: 'GitHub',
    })
    expect(other.wrapper.get('[data-testid="card-open-source"]').attributes('title')).toBe('View on GitHub')
  })

  it('emits copy-syntax and stops propagation', async () => {
    const { wrapper, model } = mountCard()
    const parentClick = spyOnMountParent(wrapper)

    const copy = wrapper.get('[data-testid="card-copy-syntax"]')
    expect(copy.attributes('title')).toBe('Copy LoRA Syntax')
    await copy.trigger('click')
    expect(wrapper.emitted('copy-syntax')).toEqual([[model]])

    expect(wrapper.emitted('activate')).toBeUndefined()
    expect(parentClick).not.toHaveBeenCalled()
  })

  it('adapts the copy label for checkpoints and embeddings', () => {
    expect(
      mountCard({ sub_type: 'checkpoint' }).wrapper.get('[data-testid="card-copy-syntax"]').attributes('title'),
    ).toBe('Copy checkpoint name')
    expect(
      mountCard({ sub_type: 'embedding' }).wrapper.get('[data-testid="card-copy-syntax"]').attributes('title'),
    ).toBe('Copy embedding name')
  })
})

function blurVars(el: Element): string {
  return (el as HTMLElement).style.getPropertyValue('--lm-blur-px').trim()
}

function isBlurred(el: Element): boolean {
  return el.classList.contains('is-blurred') && el.getAttribute('data-blurred') === 'true'
}

describe('ModelCard — NSFW blur overlay', () => {
  it('blurs the preview and shows the warning label plus Show button', () => {
    const { wrapper } = mountCard({ preview_nsfw_level: 8 })
    const overlay = wrapper.get('[data-testid="card-nsfw-overlay"]')
    expect(overlay.attributes('aria-label')).toBe('X-rated Content')
    expect(overlay.text()).toContain('X-rated Content')
    expect(wrapper.get('[data-testid="card-nsfw-show"]').text()).toBe('Show')

    const media = wrapper.get('[data-testid="card-image"]').element
    expect(isBlurred(media)).toBe(true)
    expect(blurVars(media)).toBe('12px')
  })

  it('reveals the preview when Show is clicked without activating the card', async () => {
    const { wrapper } = mountCard({ preview_nsfw_level: 8 })
    const parentClick = spyOnMountParent(wrapper)

    await wrapper.get('[data-testid="card-nsfw-show"]').trigger('click')

    expect(wrapper.find('[data-testid="card-nsfw-overlay"]').exists()).toBe(false)
    const media = wrapper.get('[data-testid="card-image"]').element
    expect(isBlurred(media)).toBe(false)
    expect(media.getAttribute('data-blurred')).toBeNull()
    expect(blurVars(media)).toBe('')
    expect(wrapper.emitted('activate')).toBeUndefined()
    expect(parentClick).not.toHaveBeenCalled()
  })

  it('still activates when clicking the blurred area outside the Show button', async () => {
    const { wrapper, model } = mountCard({ preview_nsfw_level: 8 })
    await wrapper.get('[data-testid="card-nsfw-overlay"]').trigger('click')
    expect(wrapper.emitted('activate')).toEqual([[model, { shiftKey: false }]])
  })

  it('labels mature content variants from the NSFW level', () => {
    const r = mountCard(
      { preview_nsfw_level: 4 },
      makeSettings({ mature_blur_level: 'R' }),
    ).wrapper
    expect(r.get('[data-testid="card-nsfw-overlay"]').attributes('aria-label')).toBe('R-rated Content')

    const xxx = mountCard({ preview_nsfw_level: 16 }).wrapper
    expect(xxx.get('[data-testid="card-nsfw-overlay"]').attributes('aria-label')).toBe('XXX-rated Content')

    const mature = mountCard(
      { preview_nsfw_level: 2 },
      makeSettings({ mature_blur_level: 'PG13' }),
    ).wrapper
    expect(mature.get('[data-testid="card-nsfw-overlay"]').attributes('aria-label')).toBe('Mature Content')
  })

  it('uses the fixed 12px card blur even when a legacy card_blur_amount is stored', () => {
    const { wrapper } = mountCard(
      { preview_nsfw_level: 8 },
      makeSettings({ card_blur_amount: 14 }),
    )
    const media = wrapper.get('[data-testid="card-image"]').element
    expect(isBlurred(media)).toBe(true)
    expect(blurVars(media)).toBe('12px')
  })

  it('does not blur when mature blur is disabled or the level is below threshold', () => {
    const disabled = mountCard(
      { preview_nsfw_level: 16 },
      makeSettings({ blur_mature_content: false }),
    ).wrapper
    expect(disabled.find('[data-testid="card-nsfw-overlay"]').exists()).toBe(false)

    const below = mountCard({ preview_nsfw_level: 2 }, makeSettings({ mature_blur_level: 'R' })).wrapper
    expect(below.find('[data-testid="card-nsfw-overlay"]').exists()).toBe(false)
  })

  it('does not blur below the configured threshold', () => {
    const { wrapper } = mountCard(
      { preview_nsfw_level: 8 },
      makeSettings({ mature_blur_level: 'XXX' }),
    )
    expect(wrapper.find('[data-testid="card-nsfw-overlay"]').exists()).toBe(false)
    expect(isBlurred(wrapper.get('[data-testid="card-image"]').element)).toBe(false)
  })

  it('resets the reveal state when a recycled card receives another model', async () => {
    const { wrapper } = mountCard({ preview_nsfw_level: 8 })
    await wrapper.get('[data-testid="card-nsfw-show"]').trigger('click')
    expect(wrapper.find('[data-testid="card-nsfw-overlay"]').exists()).toBe(false)

    await wrapper.setProps({
      model: makeModel({ file_path: 'other/other.safetensors', preview_nsfw_level: 8 }),
    })
    expect(wrapper.find('[data-testid="card-nsfw-overlay"]').exists()).toBe(true)
    const media = wrapper.get('[data-testid="card-image"]').element
    expect(isBlurred(media)).toBe(true)
    expect(blurVars(media)).toBe('12px')
  })
})

describe('ModelCard — preview media, fallback and video', () => {
  it('renders the resolved preview image with lazy loading by default', () => {
    const { wrapper } = mountCard()
    const img = wrapper.get('[data-testid="card-image"]')
    expect(img.attributes('src')).toBe('/loras_static/images/preview.jpg')
    expect(img.attributes('alt')).toBe('Anime Style LoRA preview')
    expect(img.attributes('loading')).toBe('lazy')
    expect(img.attributes('data-fallback')).toBeUndefined()
  })

  it('marks eager images with eager loading and high fetch priority', () => {
    const { wrapper } = mountCard({}, makeSettings(), { eager: true })
    const img = wrapper.get('[data-testid="card-image"]')
    expect(img.attributes('loading')).toBe('eager')
    expect(img.attributes('decoding')).toBe('sync')
    expect(img.attributes('fetchpriority')).toBe('high')
  })

  it('shows the inline fallback component when the preview is missing or fails to load', async () => {
    const missing = mountCard({ preview_url: null }).wrapper
    const missingFallback = missing.get('[data-testid="card-image"]')
    expect(missingFallback.element.tagName).not.toBe('IMG')
    expect(missingFallback.attributes('data-fallback')).toBe('true')
    expect(missingFallback.text()).toContain('No preview')

    const broken = mountCard().wrapper
    await broken.get('[data-testid="card-image"]').trigger('error')
    const fallback = broken.get('[data-testid="card-image"]')
    expect(fallback.element.tagName).not.toBe('IMG')
    expect(fallback.attributes('data-fallback')).toBe('true')
  })

  it('resets the fallback state when the preview URL changes', async () => {
    const { wrapper } = mountCard()
    await wrapper.get('[data-testid="card-image"]').trigger('error')
    expect(wrapper.get('[data-testid="card-image"]').attributes('data-fallback')).toBe('true')

    await wrapper.setProps({
      model: makeModel({ preview_url: '/loras_static/images/next.jpg' }),
    })
    const img = wrapper.get('[data-testid="card-image"]')
    expect(img.attributes('src')).toBe('/loras_static/images/next.jpg')
    expect(img.attributes('data-fallback')).toBeUndefined()
  })

  it('renders a muted looping video for video preview URLs', () => {
    const { wrapper } = mountCard({ preview_url: '/loras_static/videos/demo.mp4' })
    const video = wrapper.get('[data-testid="card-video"]')
    expect(wrapper.find('[data-testid="card-image"]').exists()).toBe(false)
    expect(video.attributes('src')).toBe('/loras_static/videos/demo.mp4#t=0.001')
    expect(video.attributes('loop')).toBeDefined()
    expect(video.attributes('playsinline')).toBeDefined()
    const el = video.element as HTMLVideoElement
    expect(el.muted || video.attributes('muted') !== undefined).toBe(true)
    expect(el.autoplay || video.attributes('autoplay') !== undefined).toBe(false)
  })

  it('requests a first frame while paused so Safari paints the thumbnail', () => {
    const { wrapper } = mountCard({ preview_url: '/loras_static/videos/demo.mp4?t=42' })
    const video = wrapper.get('[data-testid="card-video"]')
    expect(video.attributes('src')).toBe('/loras_static/videos/demo.mp4?t=42#t=0.001')
    expect(video.attributes('preload')).toBe('metadata')
  })

  it('returns hover-played previews to the painted first frame on leave', async () => {
    const { wrapper } = mountCard({ preview_url: '/loras_static/videos/demo.mp4' })
    const video = wrapper.get('[data-testid="card-video"]').element as HTMLVideoElement
    video.currentTime = 4
    vi.spyOn(video, 'pause').mockImplementation(() => {})
    await wrapper.trigger('mouseleave')
    expect(video.currentTime).toBe(0.001)
  })

  it('autoplays video previews only when the setting is enabled', () => {
    const { wrapper } = mountCard(
      { preview_url: '/loras_static/videos/demo.mp4?t=42' },
      makeSettings({ autoplay_video_previews: true }),
    )
    const video = wrapper.get('[data-testid="card-video"]')
    const el = video.element as HTMLVideoElement
    expect(video.attributes('src')).toBe('/loras_static/videos/demo.mp4?t=42')
    expect(Boolean(el.autoplay) || video.attributes('autoplay') !== undefined).toBe(true)
  })

  it('falls back to the placeholder image when a video fails', async () => {
    const { wrapper } = mountCard({ preview_url: '/loras_static/videos/demo.webm' })
    await wrapper.get('[data-testid="card-video"]').trigger('error')
    expect(wrapper.find('[data-testid="card-video"]').exists()).toBe(false)
    const fallback = wrapper.get('[data-testid="card-image"]')
    expect(fallback.element.tagName).not.toBe('IMG')
    expect(fallback.attributes('data-fallback')).toBe('true')
  })

  function mockDecodableVideo(video: HTMLVideoElement, canvasDraw = vi.fn()) {
    Object.defineProperty(video, 'videoWidth', { value: 480, configurable: true })
    Object.defineProperty(video, 'videoHeight', { value: 600, configurable: true })
    Object.defineProperty(video, 'readyState', { value: 4, configurable: true })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: canvasDraw,
    } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
      callback(new Blob(['poster'], { type: type || 'image/webp' }))
    })
    return canvasDraw
  }

  it('sets a native poster after first frame capture on loadeddata', async () => {
    const { wrapper } = mountCard({ preview_url: '/loras_static/videos/demo.mp4' })
    const videoWrapper = wrapper.get('[data-testid="card-video"]')
    expect(videoWrapper.attributes('poster')).toBeUndefined()

    const drawImage = mockDecodableVideo(videoWrapper.element as HTMLVideoElement)
    await videoWrapper.trigger('loadeddata')
    await flushPromises()

    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="card-video"]').attributes('poster')).toBe('blob:cached-video-poster')
  })

  it('attaches a cached poster synchronously on first render', async () => {
    const preview = '/loras_static/videos/cached.mp4'
    const preVideo = document.createElement('video')
    Object.defineProperty(preVideo, 'videoWidth', { value: 480, configurable: true })
    Object.defineProperty(preVideo, 'videoHeight', { value: 600, configurable: true })
    Object.defineProperty(preVideo, 'readyState', { value: 4, configurable: true })
    mockDecodableVideo(preVideo)
    expect(await captureVideoPoster(preview, preVideo)).toBe('blob:cached-video-poster')

    const { wrapper } = mountCard({ preview_url: preview })
    expect(wrapper.get('[data-testid="card-video"]').attributes('poster')).toBe('blob:cached-video-poster')
  })

  it('scopes posters to the current preview URL when card props change', async () => {
    const previewA = '/loras_static/videos/a.mp4'
    const preVideo = document.createElement('video')
    Object.defineProperty(preVideo, 'videoWidth', { value: 480, configurable: true })
    Object.defineProperty(preVideo, 'videoHeight', { value: 600, configurable: true })
    Object.defineProperty(preVideo, 'readyState', { value: 4, configurable: true })
    mockDecodableVideo(preVideo)
    await captureVideoPoster(previewA, preVideo)

    const { wrapper } = mountCard({ preview_url: previewA })
    expect(wrapper.get('[data-testid="card-video"]').attributes('poster')).toBe('blob:cached-video-poster')

    await wrapper.setProps({ model: makeModel({ preview_url: '/loras_static/videos/b.mp4' }) })
    expect(wrapper.get('[data-testid="card-video"]').attributes('poster')).toBeUndefined()

    await wrapper.setProps({ model: makeModel({ preview_url: previewA }) })
    expect(wrapper.get('[data-testid="card-video"]').attributes('poster')).toBe('blob:cached-video-poster')
  })
})

describe('ModelCard — i18n integration', () => {
  it('reads labels through the shared i18n catalog with English fallbacks', () => {
    setI18nMessagesForTests('en', {
      modelCard: {
        actions: {
          show: 'Reveal',
          copyLoRASyntax: 'Copy prompt syntax',
          addToFavorites: 'Favourite',
        },
      },
    })
    const { wrapper } = mountCard({ preview_nsfw_level: 8 })
    expect(wrapper.get('[data-testid="card-nsfw-show"]').text()).toBe('Reveal')
    expect(wrapper.get('[data-testid="card-copy-syntax"]').attributes('title')).toBe('Copy prompt syntax')
    expect(wrapper.get('[data-testid="card-favorite"]').attributes('aria-label')).toBe('Favourite')
  })
})

describe('ModelCard — mouse vs keyboard focus retention', () => {
  it('drops mouse focus on card click so Esc cannot turn on the card focus ring', async () => {
    const { wrapper } = mountCard()
    // Mount attached so blur() updates document.activeElement like a browser.
    document.body.appendChild(wrapper.element)
    const openEl = wrapper.get('[data-testid="card-open"]').element as HTMLButtonElement
    openEl.focus()
    expect(document.activeElement).toBe(openEl)

    await wrapper.get('[data-testid="card-open"]').trigger('click', { detail: 1 })
    expect(document.activeElement).not.toBe(openEl)
    expect(wrapper.emitted('activate')).toHaveLength(1)

    // Keyboard activation (detail 0) keeps card focus for continued navigation.
    openEl.focus()
    await wrapper.get('[data-testid="card-open"]').trigger('click', { detail: 0 })
    expect(document.activeElement).toBe(openEl)
    wrapper.unmount()
  })

  it('blurs card-send on mouse click before emitting send-to-workflow, but keeps keyboard focus', async () => {
    const { wrapper } = mountCard()
    document.body.appendChild(wrapper.element)
    const send = wrapper.get('[data-testid="card-send"]')
    const sendEl = send.element as HTMLButtonElement

    sendEl.focus()
    await send.trigger('click', { detail: 1 })
    expect(document.activeElement).not.toBe(sendEl)
    expect(wrapper.emitted('send-to-workflow')).toHaveLength(1)

    sendEl.focus()
    await send.trigger('click', { detail: 0 })
    expect(document.activeElement).toBe(sendEl)
    wrapper.unmount()
  })
})

describe('ModelCard — 2B badges and meta parity', () => {
  it('shows a skip-metadata-refresh icon in the top-left group whenever flag is set', () => {
    const { wrapper } = mountCard({ skip_metadata_refresh: true }, makeSettings(), { showSubtype: false })
    const badge = wrapper.get('[data-testid="card-skip-refresh-badge"]')
    expect(badge.element.closest('[data-slot="top-left"]')).not.toBeNull()
    expect(badge.attributes('title')).toBe('Metadata refresh skipped')

    const clean = mountCard({ skip_metadata_refresh: false }).wrapper
    expect(clean.find('[data-testid="card-skip-refresh-badge"]').exists()).toBe(false)
    clean.unmount()
  })

  it('honors show_quantization_on_card for the card quant chip', () => {
    const on = mountCard({ quantization: 'Q6_K' }, makeSettings({ show_quantization_on_card: true })).wrapper
    expect(on.get('[data-testid="card-quant-badge"]').text()).toBe('Q6_K')
    on.unmount()

    const off = mountCard({ quantization: 'Q6_K' }, makeSettings({ show_quantization_on_card: false })).wrapper
    expect(off.find('[data-testid="card-quant-badge"]').exists()).toBe(false)
    off.unmount()
  })

  it('keeps BASE and SIZE tracks in group-by-model mode with versions link replacing only VERSION', () => {
    const { wrapper } = mountCard(
      { quantization: 'Q8_0', auto_tags: ['HIGH'], version_count: 3, file_size: 1024 * 1024 * 24 },
      makeSettings({ group_by_model: true }),
      { groupByModel: true },
    )
    expect(wrapper.get('[data-testid="card-meta-base"]').text().length).toBeGreaterThan(0)
    expect(wrapper.get('[data-testid="card-meta-size"]').text().length).toBeGreaterThan(0)
    const link = wrapper.get('[data-testid="card-versions-link"]')
    expect(link.text()).toBe('3 versions')
    expect(link.element.closest('[data-testid="card-meta"]')).not.toBeNull()
    expect(wrapper.find('[data-testid="card-quant-badge"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="card-hl-high"]').exists()).toBe(false)
  })

  it('renders HIGH/LOW chips with density short labels outside group mode', () => {
    const full = mountCard({ auto_tags: ['HIGH', 'LOW', 'STYLE'] }).wrapper
    expect(full.get('[data-testid="card-hl-high"]').text()).toBe('HIGH')
    expect(full.get('[data-testid="card-hl-low"]').text()).toBe('LOW')
    full.unmount()

    const compact = mountCard({ auto_tags: ['LOW'] }, makeSettings({ display_density: 'compact' })).wrapper
    expect(compact.find('[data-testid="card-hl-high"]').exists()).toBe(false)
    const low = compact.get('[data-testid="card-hl-low"]')
    expect(low.text()).toBe('L')
    expect(low.attributes('title')).toBe('LOW')
    compact.unmount()
  })

  it('shows usage_count only when usageSort is active', () => {
    const on = mountCard({ usage_count: 12 }, makeSettings(), { usageSort: true }).wrapper
    expect(on.get('[data-testid="card-usage-count"]').text()).toBe('12×')
    on.unmount()

    const off = mountCard({ usage_count: 12 }).wrapper
    expect(off.find('[data-testid="card-usage-count"]').exists()).toBe(false)
    off.unmount()
  })
})
