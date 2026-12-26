import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ModelCard from '@/features/library/components/ModelCard.vue'
import { makeSettings } from './fixtures'
import type { LoraModel } from '@/api/types'
import { setI18nMessagesForTests } from '@/i18n'

const apiMock = vi.hoisted(() => ({ fetchExampleImageFiles: vi.fn(), fetchLoraMetadata: vi.fn() }))
vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  fetchExampleImageFiles: apiMock.fetchExampleImageFiles,
  fetchLoraMetadata: apiMock.fetchLoraMetadata,
}))

function makeCardModel(overrides: Partial<LoraModel> = {}): LoraModel {
  return {
    model_name: 'Cycler', file_name: 'cycler', file_path: `/m/cycler-${Math.random()}.safetensors`,
    preview_url: '/loras_static/images/cover.jpg', preview_nsfw_level: 1,
    sha256: 'c'.repeat(64), version_count: 3,
    civitai: { images: [
      { url: 'https://image.civitai.com/0.jpg', type: 'image', nsfwLevel: 1 },
      { url: 'https://image.civitai.com/1.jpg', type: 'image', nsfwLevel: 1 },
      { url: 'https://image.civitai.com/2.jpg', type: 'image', nsfwLevel: 1 },
    ] },
    ...overrides,
  } as LoraModel
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  vi.useFakeTimers()
  apiMock.fetchExampleImageFiles.mockReset()
  apiMock.fetchLoraMetadata.mockReset().mockResolvedValue({ success: true, metadata: { images: [{ url: 'https://image.civitai.com/0.jpg', type: 'image', nsfwLevel: 1 }, { url: 'https://image.civitai.com/1.jpg', type: 'image', nsfwLevel: 1 }] } })
  apiMock.fetchExampleImageFiles.mockResolvedValue([
    { name: 'image_0.jpg', path: '/example_images_static/h/image_0.jpg', is_video: false },
    { name: 'image_1.jpg', path: '/example_images_static/h/image_1.jpg', is_video: false },
  ])
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('ModelCard hover cycling & group versions link', () => {
  it('crossfades through local examples after 800ms continuous bare-cover hover and stops on leave', async () => {
    const w = mount(ModelCard, {
      props: { model: makeCardModel(), settings: makeSettings({ card_preview_cycle: true, card_preview_cycle_interval: 1 }) },
    })
    const cover = w.get('[data-testid="card-cover"]')
    await cover.trigger('mouseenter')
    expect(apiMock.fetchExampleImageFiles).not.toHaveBeenCalled()
    vi.advanceTimersByTime(210)
    await flushPromises()
    expect(apiMock.fetchExampleImageFiles).toHaveBeenCalledWith('c'.repeat(64))
    vi.advanceTimersByTime(600)
    await flushPromises()
    const overlay = w.get('[data-testid="card-cycle-image"]')
    expect(overlay.classes()).not.toContain('opacity-0')
    expect(cover.classes()).toContain('is-cycling')
    const firstSrc = overlay.attributes('src')
    expect(firstSrc).toContain('/example_images_static/')
    vi.advanceTimersByTime(1050)
    await flushPromises()
    expect(w.get('[data-testid="card-cycle-image"]').attributes('src')).not.toBe(firstSrc)

    await cover.trigger('mouseleave')
    expect(w.get('[data-testid="card-cycle-image"]').classes()).toContain('opacity-0')
    expect(cover.classes()).not.toContain('is-cycling')
    w.unmount()
  })

  it('never starts cycling, timers, or frame fetches on recipe cards', async () => {
    const recipeModel = makeCardModel({
      recipe_data: { title: 'Recipe', base_model: 'SDXL', loras: [] },
    } as Partial<LoraModel>)
    const w = mount(ModelCard, {
      props: { model: recipeModel, settings: makeSettings({ card_preview_cycle: true, card_preview_cycle_interval: 0.5 }) },
    })
    const cover = w.get('[data-testid="card-cover"]')
    await cover.trigger('mouseenter')
    vi.advanceTimersByTime(5000)
    await flushPromises()
    expect(apiMock.fetchExampleImageFiles).not.toHaveBeenCalled()
    expect(apiMock.fetchLoraMetadata).not.toHaveBeenCalled()
    expect(w.find('[data-testid="card-cycle-image"]').exists()).toBe(false)
    expect(cover.classes()).not.toContain('is-cycling')
    w.unmount()
  })

  it('merges partial local files with remaining remote images so cycling still has frames', async () => {
    apiMock.fetchExampleImageFiles.mockResolvedValueOnce([
      { name: 'image_0.jpg', path: '/example_images_static/h/image_0.jpg', is_video: false },
    ])
    const w = mount(ModelCard, {
      props: { model: makeCardModel(), settings: makeSettings({ card_preview_cycle: true, card_preview_cycle_interval: 0.5 }) },
    })
    await w.get('[data-testid="card-cover"]').trigger('mouseenter')
    vi.advanceTimersByTime(210)
    await flushPromises()
    vi.advanceTimersByTime(610)
    await flushPromises()
    const overlay = w.get('[data-testid="card-cycle-image"]')
    expect(overlay.classes()).not.toContain('opacity-0')
    expect(overlay.attributes('src')).toBeTruthy()
    w.unmount()
  })

  it('fetches full metadata on hover when lightweight list item lacks civitai.images', async () => {
    apiMock.fetchExampleImageFiles.mockResolvedValueOnce([])
    const model = makeCardModel({ civitai: { modelId: 99, name: 'V1' } as never })
    const w = mount(ModelCard, { props: { model, settings: makeSettings({ card_preview_cycle: true }) } })
    await w.get('[data-testid="card-cover"]').trigger('mouseenter')
    vi.advanceTimersByTime(210)
    await flushPromises()
    expect(apiMock.fetchLoraMetadata).toHaveBeenCalledWith(model.file_path, undefined, undefined, 'loras')
    vi.advanceTimersByTime(610)
    await flushPromises()
    expect(w.get('[data-testid="card-cycle-image"]').classes()).not.toContain('opacity-0')
    w.unmount()
  })

  it('requests hover metadata through the card library apiPrefix instead of loras', async () => {
    for (const prefix of ['checkpoints', 'embeddings', 'other', 'workflows', 'wildcards']) {
      apiMock.fetchExampleImageFiles.mockResolvedValueOnce([])
      apiMock.fetchLoraMetadata.mockClear()
      const model = makeCardModel({ civitai: { modelId: 99, name: 'V1' } as never })
      const w = mount(ModelCard, {
        props: { model, settings: makeSettings({ card_preview_cycle: true }), apiPrefix: prefix },
      })
      await w.get('[data-testid="card-cover"]').trigger('mouseenter')
      vi.advanceTimersByTime(210)
      await flushPromises()
      expect(apiMock.fetchLoraMetadata).toHaveBeenCalledWith(model.file_path, undefined, undefined, prefix)
      w.unmount()
    }
  })

  it('does not cycle when setting off, NSFW blurred, or over hover controls', async () => {
    const w1 = mount(ModelCard, { props: { model: makeCardModel(), settings: makeSettings({ card_preview_cycle: false }) } })
    await w1.get('[data-testid="card-cover"]').trigger('mouseenter')
    vi.advanceTimersByTime(2000)
    expect(w1.find('[data-testid="card-cycle-image"]').exists()).toBe(false)
    w1.unmount()

    const w2 = mount(ModelCard, { props: { model: makeCardModel({ preview_nsfw_level: 8 }), settings: makeSettings({ blur_mature_content: true, mature_blur_level: 'R', card_preview_cycle: true }) } })
    await w2.get('[data-testid="card-cover"]').trigger('mouseenter')
    vi.advanceTimersByTime(2000)
    expect(w2.find('[data-testid="card-cycle-image"]').exists()).toBe(false)
    w2.unmount()
  })

  it('renders "N versions" link in group_by_model mode and emits open-versions on click', async () => {
    const w = mount(ModelCard, {
      props: { model: makeCardModel({ version_count: 4 }), settings: makeSettings({ group_by_model: true }), groupByModel: true },
    })
    const link = w.get('[data-testid="card-versions-link"]')
    expect(link.text()).toBe('4 versions')
    await link.trigger('click')
    expect(w.emitted('open-versions')).toHaveLength(1)
    // Quant badge hidden while versions link shown (classic behavior).
    expect(w.find('[data-testid="card-quant-badge"]').exists()).toBe(false)
    w.unmount()
  })
})
