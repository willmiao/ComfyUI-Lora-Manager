import { describe, expect, it } from 'vitest'
import {
  computeMetadataDiff,
  editorStateFromDetail,
  stripModelExtension,
  usageTipsFromState,
  validateFileStem,
  validateMetadataDraft,
  type MetadataEditorState,
} from '@/features/detail/editMetadata'
import { parseLinkInput } from '@/features/detail/linkSource'
import { resolveImageSendTargetKeys } from '@/api/workflow'

const base: MetadataEditorState = {
  modelName: 'Name A', versionName: 'V1', baseModel: 'FLUX.1 D', fileName: 'model',
  tags: ['anime', 'style'], notes: 'old note', triggerWords: ['elden ring'],
  usageStrength: '0.8', usageClipStrength: '', usageRange: '', usageClipSkip: '2',
  creator: 'alice', creatorImage: 'https://img/a.png', quant: '', rating: 1,
}

describe('editMetadata pure helpers', () => {
  it('produces empty patch and dirtyCount 0 when nothing changed', () => {
    const diff = computeMetadataDiff(base, { ...base, tags: ['anime', 'style'] })
    expect(diff.hasChanges).toBe(false)
    expect(diff.dirtyCount).toBe(0)
    expect(diff.patch).toEqual({})
  })

  it('merges version name, trigger words and creator into ONE civitai patch object and stringifies usage_tips', () => {
    const current: MetadataEditorState = {
      ...base,
      versionName: 'V2',
      triggerWords: ['elden ring', 'yoshitaka amano'],
      creator: '@New Creator',
      usageStrength: '0.7',
      usageRange: '0.5-1.1',
      quant: 'FP8',
      rating: 4,
    }
    const diff = computeMetadataDiff(base, current)
    const civ = diff.patch.civitai as Record<string, unknown>
    expect(civ.name).toBe('V2')
    expect(civ.trainedWords).toEqual(['elden ring', 'yoshitaka amano'])
    expect(civ.creator).toMatchObject({ username: 'New Creator', source: 'manual' })
    expect(typeof diff.patch.usage_tips).toBe('string')
    expect(JSON.parse(String(diff.patch.usage_tips))).toEqual({ strength: 0.7, clip_skip: 2, strength_min: 0.5, strength_max: 1.1 })
    expect(diff.patch.quantization).toBe('FP8')
    expect(diff.patch.preview_nsfw_level).toBe(4)
    expect(diff.dirtyCount).toBe(6)
  })

  it('sends null for cleared quant and creator to reset them, and lowercases/dedupes tags', () => {
    const diff = computeMetadataDiff({ ...base, quant: 'FP8' }, { ...base, quant: '', creator: ' ', tags: [' Style ', 'ANIME', 'fantasy'] })
    expect(diff.patch.quantization).toBeNull()
    expect((diff.patch.civitai as Record<string, unknown>).creator).toBeNull()
    expect(diff.patch.tags).toEqual(['style', 'anime', 'fantasy'])
    // Tags equal ignoring case/dup order -> tags unchanged when already normalized equivalent.
    const sameTags = computeMetadataDiff(base, { ...base, tags: ['Anime', 'style'] })
    expect(sameTags.patch.tags).toBeUndefined()
  })

  it('validates draft and file stems (strip extension because backend appends old ext)', () => {
    expect(stripModelExtension('foo.safetensors')).toBe('foo')
    expect(stripModelExtension('foo.SAFETENSORS')).toBe('foo')
    expect(validateFileStem('foo')).toBe('')
    expect(validateFileStem('a/b')).not.toBe('')
    expect(validateFileStem('')).not.toBe('')
    expect(validateMetadataDraft({ ...base, modelName: '' }).modelName).toBeTruthy()
    expect(validateMetadataDraft({ ...base, usageRange: 'abc' }).usageRange).toBeTruthy()
    expect(validateMetadataDraft({ ...base, usageStrength: 'xyz' }).usageNumbers).toBeTruthy()
    expect(usageTipsFromState(base)).toEqual({ strength: 0.8, clip_skip: 2 })
  })
})

describe('linkSource & image target helpers', () => {
  it('parses CivitAI, red mirror, and CivArchive model URLs and rejects invalid ones', () => {
    const a = parseLinkInput('civitai', 'https://civitai.com/models/667004?modelVersionId=746484')
    expect(a).toEqual({ ok: true, kind: 'civitai', modelId: 667004, modelVersionId: 746484 })
    const b = parseLinkInput('civitai', 'https://civitai.red/models/100/slug')
    expect(b).toMatchObject({ ok: true, modelId: 100, modelVersionId: null })
    const c = parseLinkInput('civitai', 'https://www.civarchive.com/models/200')
    expect(c).toMatchObject({ ok: true, modelId: 200, source: 'civarchive' })
    expect(parseLinkInput('civitai', 'https://civitai.com/user/foo').ok).toBe(false)
    expect(parseLinkInput('civitai', 'not-a-url').ok).toBe(false)
  })

  it('validates external source URLs and leaves host validation to backend', () => {
    expect(parseLinkInput('source', 'https://huggingface.co/owner/model')).toEqual({
      ok: true, kind: 'source', sourceUrl: 'https://huggingface.co/owner/model',
    })
    expect(parseLinkInput('source', 'javascript:alert(1)').ok).toBe(false)
    expect(parseLinkInput('source', 'ftp://x/y').ok).toBe(false)
  })

  it('resolves image send target keys with marked-node precedence and connectivity rules', () => {
    const nodes = {
      '1': { id: 1, capabilities: { has_image_widget: true } },
      '2': { id: 2, capabilities: { has_image_widget: true, image_widget_connected: true } },
      '3': { id: 3, capabilities: { has_image_widget: true, image_folder: 'output' } },
      '4': { id: 4, capabilities: { supports_lora: true } },
    }
    expect(resolveImageSendTargetKeys(nodes)).toEqual({ keys: ['1'] })

    // Marked node that is unusable blocks fallback to auto targets.
    const markedBad = { ...nodes, '3': { ...nodes['3']!, marker_role: 'send_image_target' } }
    const resBad = resolveImageSendTargetKeys(markedBad)
    expect(resBad.keys).toEqual([])
    expect(resBad.error).toBeTruthy()

    const markedGood = { ...nodes, '1': { ...nodes['1']!, marker_role: 'send_image_target' } }
    expect(resolveImageSendTargetKeys(markedGood).keys).toEqual(['1'])
    expect(resolveImageSendTargetKeys({}).error).toBeTruthy()
  })
})
