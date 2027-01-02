import { describe, expect, it } from 'vitest'
import {
  activeRoutingGroupForSelection,
  defaultSelectedFileIdsForVersion,
  filterWeightFiles,
  isFileCheckboxDisabled,
  isVersionSelectableForBatch,
  remainingWeightFiles,
  selectedVersionsForItem,
  toggleFileSelectionIds,
  toggleVersionSelectionIds,
  type VersionFile,
  type WizardVersion,
} from '@/features/download/downloadWizard'

const f = (id: number, name: string, type = 'Model', primary = false): VersionFile => ({ id, name, type, primary, sizeKB: 1024 * 50 })
const ver = (id: number, files: VersionFile[], extra: Partial<WizardVersion> = {}): WizardVersion => ({
  id, name: `v${id}`, baseModel: 'Flux.1 D', files, ...extra,
} as WizardVersion)

describe('classic multi-file checkbox rules (#1058)', () => {
  const version = ver(10, [
    f(1, 'model_fp16.safetensors', 'Model', true),
    f(2, 'model_pruned.safetensors', 'Model'),
    f(3, 'diffusion_bf16.safetensors', 'Diffusion Model'),
    { id: 99, name: 'vae.safetensors', type: 'VAE' },
  ], { downloadedFiles: [{ fileId: 2 }] })

  it('filters weight types and excludes downloaded files from remaining', () => {
    expect(filterWeightFiles(version).map((x) => x.id)).toEqual([1, 2, 3])
    expect(remainingWeightFiles(version).map((x) => x.id)).toEqual([1, 3])
    expect(defaultSelectedFileIdsForVersion(version)).toEqual([1])
  })

  it('disables in-library files and locks routing group once one group is checked (checked boxes stay enabled)', () => {
    expect(isFileCheckboxDisabled(version, version.files![1]!, [])).toBe(true) // in library file 2
    expect(isFileCheckboxDisabled(version, version.files![0]!, [])).toBe(false)

    const afterPick1 = toggleFileSelectionIds(version, [], version.files![0]!)
    expect(afterPick1).toEqual([1])
    expect(activeRoutingGroupForSelection(version, afterPick1)).toBe('model')
    // diffusion group blocked now
    expect(isFileCheckboxDisabled(version, version.files![2]!, afterPick1)).toBe(true)
    expect(toggleFileSelectionIds(version, afterPick1, version.files![2]!)).toEqual([1]) // no-op on blocked
    // in-library file 2 cannot be toggled in
    expect(toggleFileSelectionIds(version, afterPick1, version.files![1]!)).toEqual([1])
    // unchecking 1 unlocks other group
    const cleared = toggleFileSelectionIds(version, afterPick1, version.files![0]!)
    expect(cleared).toEqual([])
    expect(isFileCheckboxDisabled(version, version.files![2]!, cleared)).toBe(false)
  })

  it('orders selected file IDs by version file order regardless of click order', () => {
    const v2 = ver(11, [f(10, 'a'), f(11, 'b'), f(12, 'c')])
    let ids = toggleFileSelectionIds(v2, [], v2.files![2]!)
    ids = toggleFileSelectionIds(v2, ids, v2.files![0]!)
    expect(ids).toEqual([10, 12])
  })
})

describe('multi-version selection helpers', () => {
  it('selectability excludes in-library single and On-site Only, allows remaining-file multi', () => {
    const inLibSingle = ver(1, [f(1, 'a')], { existsLocally: true, downloadedFiles: [{ fileId: 1 }] })
    expect(isVersionSelectableForBatch(inLibSingle)).toBe(false)
    const partial = ver(2, [f(1, 'a'), f(2, 'b')], { existsLocally: true, downloadedFiles: [{ fileId: 1 }] })
    expect(isVersionSelectableForBatch(partial)).toBe(true)
    const onsite = ver(3, [f(1, 'a')], { usageControl: 'DownloadOnSiteOnly' })
    expect(isVersionSelectableForBatch(onsite)).toBe(false)
  })

  it('toggles version IDs in list order and allows zero selected', () => {
    const versions = [ver(1, [f(1, 'a')]), ver(2, [f(2, 'a')]), ver(3, [f(3, 'a')])]
    expect(toggleVersionSelectionIds(versions, [1], versions[2]!)).toEqual([1, 3])
    expect(toggleVersionSelectionIds(versions, [3], versions[0]!)).toEqual([1, 3])
    expect(toggleVersionSelectionIds(versions, [3], versions[2]!)).toEqual([]) // zero allowed; Next blocks with hint

    const item = { versions, selectedVersionIds: [3, 1], selectedVersionId: 3 }
    expect(selectedVersionsForItem(item).map((v) => v.id)).toEqual([1, 3]) // version list order
  })
})
