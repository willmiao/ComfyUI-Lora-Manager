import { describe, expect, it } from 'vitest'
import {
  buildCivitaiModelUrl,
  buildCivitaiUrl,
  civitaiHostFromSettings,
  normalizeCivitaiPageHost,
} from '@/lib/civitaiUrl'

describe('civitaiUrl helpers', () => {
  it('normalizes supported mirror hosts and falls back to civitai.com', () => {
    expect(normalizeCivitaiPageHost('civitai.red')).toBe('civitai.red')
    expect(normalizeCivitaiPageHost('https://civitai.green/models')).toBe('civitai.green')
    expect(normalizeCivitaiPageHost('evil.example')).toBe('civitai.com')
    expect(civitaiHostFromSettings({ civitai_host: 'civitai.red' })).toBe('civitai.red')
  })

  it('builds model, version-only and search URLs while filtering zero ids', () => {
    expect(buildCivitaiModelUrl(123, 456, 'civitai.red')).toBe('https://civitai.red/models/123?modelVersionId=456')
    expect(buildCivitaiModelUrl('0', 456)).toBe('https://civitai.com/model-versions/456')
    expect(buildCivitaiModelUrl('0', '0')).toBeNull()
    expect(buildCivitaiUrl({ modelId: '0', versionId: '0', modelName: 'Elden' })).toBe(
      'https://civitai.com/models?query=Elden',
    )
  })
})
