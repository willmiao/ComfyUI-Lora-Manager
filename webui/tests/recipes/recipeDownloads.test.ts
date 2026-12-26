import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/http'
import {
  buildRecipeMissingLoraJobs,
  isUnresolvableDownloadError,
  isUnresolvableHashLookupError,
  normalizeReconnectTargetName,
  resolveResourceDownloadTarget,
} from '@/features/recipes/recipeDownloads'
import { isRecipeResourceDownloadable } from '@/features/recipes/recipeFormat'

const hashMock = vi.hoisted(() => vi.fn())

vi.mock('@/features/recipes/recipeApi', () => ({
  fetchCivitaiModelByHash: (...args: unknown[]) => hashMock(...args),
}))

describe('recipeDownloads', () => {
  beforeEach(() => {
    hashMock.mockReset()
  })

  it('normalizes reconnect input from <lora:...> syntax and weight extensions', () => {
    expect(normalizeReconnectTargetName('<lora:StyleV2:0.8>')).toBe('StyleV2')
    expect(normalizeReconnectTargetName('<lora:dir/MyLora.safetensors:1:foo>')).toBe('dir/MyLora')
    expect(normalizeReconnectTargetName('  plain.name.safetensors  ')).toBe('plain.name')
    expect(normalizeReconnectTargetName('ckpt.v2.ckpt')).toBe('ckpt.v2')
    expect(normalizeReconnectTargetName('   ')).toBe('')
  })

  it('classifies unresolvable download and hash lookup errors without catching transient failures', () => {
    expect(isUnresolvableDownloadError('Model not found on CivitAI')).toBe(true)
    expect(isUnresolvableDownloadError('Request failed with 410 Gone')).toBe(true)
    expect(isUnresolvableDownloadError('socket timeout')).toBe(false)
    expect(isUnresolvableDownloadError('Early Access: purchase or unlock')).toBe(false)

    expect(isUnresolvableHashLookupError(new ApiError('Not found', 404))).toBe(true)
    expect(isUnresolvableHashLookupError(new ApiError('Network down', 0))).toBe(false)
    expect(isUnresolvableHashLookupError(new ApiError('Internal Server Error', 500))).toBe(false)
    expect(isUnresolvableHashLookupError(new ApiError('Bad Request', 400))).toBe(false)
  })

  it('resolves version-only entries without network and hash-only entries via by-hash endpoint', async () => {
    const vOnly = await resolveResourceDownloadTarget({ modelVersionId: 3210873 })
    expect(vOnly).toEqual({ modelId: null, versionId: 3210873 })
    expect(hashMock).not.toHaveBeenCalled()

    hashMock.mockResolvedValueOnce({ id: 777, modelId: 1234, name: 'V1' })
    const byHash = await resolveResourceDownloadTarget({ hash: 'ABCD1234' })
    expect(hashMock).toHaveBeenCalledWith('ABCD1234')
    expect(byHash).toEqual({ modelId: 1234, versionId: 777 })
  })

  it('throws 404 ApiError when by-hash lookup returns no version id', async () => {
    hashMock.mockResolvedValueOnce({ error: 'No hash found' })
    await expect(resolveResourceDownloadTarget({ hash: 'nope' })).rejects.toMatchObject({ status: 404 })
  })

  it('gates downloadable entries and filters bulk jobs consistently (no excluded/hashInvalid/exclude leakage)', async () => {
    expect(isRecipeResourceDownloadable({ modelVersionId: 1, inLibrary: false })).toBe(true)
    expect(isRecipeResourceDownloadable({ hash: 'abc', inLibrary: false })).toBe(true)
    expect(isRecipeResourceDownloadable({ hash: 'abc', hashInvalid: true, inLibrary: false })).toBe(false)
    expect(isRecipeResourceDownloadable({ modelVersionId: 1, inLibrary: true })).toBe(false)

    const loras = [
      { name: 'VerOnly', modelVersionId: 101, inLibrary: false },
      { name: 'DupVer', modelVersionId: 101, inLibrary: false },
      { name: 'HashOnly', hash: 'hash-a', inLibrary: false },
      { name: 'BadHash', hash: 'hash-bad', hashInvalid: true, inLibrary: false },
      { name: 'Excluded', modelVersionId: 102, exclude: true, inLibrary: false },
      { name: 'Deleted', modelVersionId: 103, isDeleted: true, inLibrary: false },
      { name: 'NameOnly', inLibrary: false },
      { name: 'InLib', modelVersionId: 104, inLibrary: true },
    ]
    const onUnresolvableHash = vi.fn(async () => {})
    hashMock.mockResolvedValueOnce({ id: 9001, modelId: 555 })

    const { jobs, loraIndexByJobKey } = await buildRecipeMissingLoraJobs(loras as never, {
      host: 'civitai.green',
      onUnresolvableHash,
    })

    expect(jobs.length).toBe(2)
    expect(jobs[0]!.body).toMatchObject({
      model_version_id: 101,
      use_default_paths: true,
    })
    expect(jobs[0]!.body.file_params).toBeUndefined()
    expect(jobs[0]!.body.model_root).toBeUndefined()
    expect(jobs[0]!.earlyAccessUrl).toBe('https://civitai.green/model-versions/101')

    expect(jobs[1]!.body).toMatchObject({
      model_id: 555,
      model_version_id: 9001,
      use_default_paths: true,
    })
    expect(loraIndexByJobKey.get(jobs[0]!.key)).toBe(0)
    expect(loraIndexByJobKey.get(jobs[1]!.key)).toBe(2)
  })

  it('resolves hash-only bulk jobs and calls onUnresolvableHash only for 404 lookups', async () => {
    hashMock
      .mockResolvedValueOnce({ id: 9001, modelId: 555 })
      .mockRejectedValueOnce(new ApiError('not found', 404))
      .mockRejectedValueOnce(new ApiError('timeout', 0))

    const loras = [
      { name: 'H1', hash: 'good-hash', inLibrary: false },
      { name: 'H2', hash: 'bad-hash', inLibrary: false },
      { name: 'H3', hash: 'offline-hash', inLibrary: false },
    ]
    const onUnresolvableHash = vi.fn(async () => {})
    const { jobs } = await buildRecipeMissingLoraJobs(loras as never, { onUnresolvableHash })

    expect(jobs.length).toBe(1)
    expect(jobs[0]!.body.model_version_id).toBe(9001)
    expect(onUnresolvableHash).toHaveBeenCalledTimes(1)
    expect(onUnresolvableHash).toHaveBeenCalledWith(1)
  })
})
