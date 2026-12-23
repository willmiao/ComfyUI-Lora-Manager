import { beforeEach, describe, expect, it } from 'vitest'
import { setI18nMessagesForTests } from '@/i18n'
import {
  FALLBACK_MODEL_SOURCES,
  classifyModelRelinkUrl,
  detectLinkPreview,
  parseLinkInput,
} from '@/features/detail/linkSource'

beforeEach(() => {
  setI18nMessagesForTests('en', {})
})

describe('detectLinkPreview', () => {
  it('parses CivitAI / CivArchive relink URLs with optional modelVersionId', () => {
    expect(detectLinkPreview('civitai', 'https://civitai.com/models/12345?modelVersionId=678')).toMatchObject({
      valid: true,
      kind: 'relink',
      modelId: 12345,
      versionId: 678,
    })
    expect(detectLinkPreview('civitai', 'https://civitai.red/models/777')).toMatchObject({
      valid: true,
      kind: 'relink',
      modelId: 777,
      versionId: null,
    })
    expect(detectLinkPreview('civitai', 'https://civarchive.com/models/55')).toMatchObject({
      valid: true,
      kind: 'relink',
      modelId: 55,
      label: 'CivArchive',
    })
    expect(detectLinkPreview('civitai', 'https://civitai.com/models/not-a-number')).toMatchObject({
      valid: false,
      kind: null,
    })
    expect(detectLinkPreview('civitai', 'https://huggingface.co/a/b')).toMatchObject({
      valid: false,
      kind: null,
      errorFallback: expect.stringContaining('civitai.com'),
    })
  })

  it('validates external source URLs against the backend strict URL patterns', () => {
    const cases: Array<[string, string, string]> = [
      ['https://huggingface.co/owner/repo', 'huggingface', 'owner/repo'],
      ['https://www.huggingface.co/owner/repo/', 'huggingface', 'owner/repo'],
      ['https://modelscope.cn/models/user/repo', 'modelscope', 'user/repo'],
      ['https://modelscope.com/models/user/repo/files', 'modelscope', 'user/repo'],
      ['https://www.modelscope.ai/models/user/repo', 'modelscope-ai', 'user/repo'],
      ['https://tensor.art/models/827823520299086029', 'tensorart', '827823520299086029'],
      ['https://tusi.cn/models/12345', 'tensorart', '12345'],
      ['https://openmodeldb.info/models/4x-UltraSharp', 'openmodeldb', '4x-UltraSharp'],
    ]
    for (const [url, platform, sourceId] of cases) {
      const preview = detectLinkPreview('source', url, FALLBACK_MODEL_SOURCES)
      expect(preview, url).toMatchObject({ valid: true, kind: 'platform', platform, sourceId })
    }
  })

  it('rejects unsupported hosts, non-canonical sub-paths and empty input', () => {
    const badUrls = [
      'https://example.com/owner/repo',
      'https://hf.co/owner/repo',
      'https://huggingface.co/owner',
      'https://huggingface.co/owner/repo/resolve/main/file.safetensors',
      'https://tensor.art/models/notnumeric',
      'https://modelscope.cn/models/user/repo/resolve/main/model.safetensors',
      'not-a-url',
      'ftp://huggingface.co/owner/repo',
      '',
    ]
    for (const url of badUrls) {
      const preview = detectLinkPreview('source', url, FALLBACK_MODEL_SOURCES)
      expect(preview.valid, url).toBe(false)
      expect(preview.errorFallback, url).toBeTruthy()
    }
  })

  it('only accepts providers present in the supplied /model-sources list and highlights their platform', () => {
    const onlyHf = FALLBACK_MODEL_SOURCES.filter((s) => s.platform === 'huggingface')
    expect(detectLinkPreview('source', 'https://huggingface.co/owner/repo', onlyHf).valid).toBe(true)
    const msPreview = detectLinkPreview('source', 'https://modelscope.cn/models/owner/repo', onlyHf)
    expect(msPreview.valid).toBe(false)
    expect(msPreview.platform).toBe('modelscope')
  })
})

describe('parseLinkInput', () => {
  it('keeps the exact submit payload shape for valid URLs and rejects unsupported source URLs', () => {
    expect(parseLinkInput('civitai', 'https://civitai.com/models/12?modelVersionId=34')).toEqual({
      ok: true,
      kind: 'civitai',
      modelId: 12,
      modelVersionId: 34,
    })
    expect(parseLinkInput('civitai', 'https://civitaiarchive.com/models/56')).toEqual({
      ok: true,
      kind: 'civitai',
      modelId: 56,
      modelVersionId: null,
      source: 'civarchive',
    })
    expect(parseLinkInput('source', 'https://huggingface.co/owner/repo')).toEqual({
      ok: true,
      kind: 'source',
      sourceUrl: 'https://huggingface.co/owner/repo',
    })
    const bad = parseLinkInput('source', 'https://example.com/owner/repo')
    expect(bad.ok).toBe(false)
    expect(classifyModelRelinkUrl('https://civitai.green/models/9').source).toBe('civitai')
  })
})
