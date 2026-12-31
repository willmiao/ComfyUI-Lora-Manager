import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MODEL_CARD_DRAG_MIME_TYPE,
  applyCardDragImage,
  beginCardDragSession,
  cardDragSession,
  combineRootAndRelativePath,
  endCardDragSession,
  groupPathsBySourceRoot,
  parentDirOfFile,
  partitionPathsForTargetDir,
  resolveCardDragPaths,
  resolveMoveRootFromPaths,
} from '@/features/library/cardDragMove'

afterEach(() => {
  endCardDragSession()
})

describe('cardDragMove pure helpers', () => {
  it('drags a single card outside bulk mode or when that card is not selected', () => {
    expect(resolveCardDragPaths('/m/a.safetensors', false, ['/m/b.safetensors'])).toEqual({
      paths: ['/m/a.safetensors'],
      fromBulk: false,
    })
    expect(resolveCardDragPaths('/m/c.safetensors', true, ['/m/a.safetensors', '/m/b.safetensors'])).toEqual({
      paths: ['/m/c.safetensors'],
      fromBulk: false,
    })
  })

  it('drags the whole selection when dragging a selected card in bulk mode (deduped)', () => {
    const selected = ['/m/a.safetensors', '/m/b.safetensors', '/m/a.safetensors']
    expect(resolveCardDragPaths('/m/a.safetensors', true, selected)).toEqual({
      paths: ['/m/a.safetensors', '/m/b.safetensors'],
      fromBulk: true,
    })
  })

  it('resolves the longest matching library root and joins relative paths', () => {
    const roots = ['/data/loras', '/data/loras/extra', 'D:\\LoRA']
    expect(resolveMoveRootFromPaths('/data/loras/extra/sub/a.safetensors', roots)).toBe('/data/loras/extra')
    expect(resolveMoveRootFromPaths('d:\\lora\\style\\b.safetensors', roots)).toBe('D:\\LoRA'.replace(/\\/g, '/'))
    expect(resolveMoveRootFromPaths('/outside/x.safetensors', roots)).toBe('')
    expect(combineRootAndRelativePath('/data/loras/', 'style/sub')).toBe('/data/loras/style/sub')
    expect(combineRootAndRelativePath('/data/loras', '')).toBe('/data/loras')
    expect(parentDirOfFile('C:\\loras\\sub\\a.safetensors')).toBe('C:/loras/sub')
  })

  it('groups mixed-root files under their own source roots', () => {
    const roots = ['/rootA/loras', '/rootB/loras']
    const { groups, unmatched } = groupPathsBySourceRoot(
      [
        '/rootA/loras/a.safetensors',
        '/rootB/loras/x/b.safetensors',
        '/rootA/loras/c.safetensors',
        '/outside/d.safetensors',
      ],
      roots,
    )
    expect(groups).toEqual([
      { root: '/rootA/loras', paths: ['/rootA/loras/a.safetensors', '/rootA/loras/c.safetensors'] },
      { root: '/rootB/loras', paths: ['/rootB/loras/x/b.safetensors'] },
    ])
    expect(unmatched).toEqual(['/outside/d.safetensors'])
    expect(groups.map((group) => combineRootAndRelativePath(group.root, 'Style'))).toEqual([
      '/rootA/loras/Style',
      '/rootB/loras/Style',
    ])
  })

  it('partitions out files already directly inside the target folder', () => {
    const { toMove, alreadyThere } = partitionPathsForTargetDir(
      ['/loras/sub/a.safetensors', '/loras/b.safetensors', '/loras/sub/deep/c.safetensors'],
      '/loras/sub/',
    )
    expect(toMove).toEqual(['/loras/b.safetensors', '/loras/sub/deep/c.safetensors'])
    expect(alreadyThere).toEqual(['/loras/sub/a.safetensors'])
  })
})

describe('cardDragSession lifecycle and drag image chip', () => {
  it('tracks session state, renders compact chip and clears on window dragend', () => {
    beginCardDragSession(['/m/a.safetensors', '/m/b.safetensors'], true)
    expect(cardDragSession.active).toBe(true)
    expect(cardDragSession.fromBulk).toBe(true)

    const setDragImage = vi.fn()
    const dt = { setDragImage } as unknown as DataTransfer
    applyCardDragImage(dt, { name: 'Model A', thumbUrl: '/thumb.png', count: 2 })
    expect(setDragImage).toHaveBeenCalledTimes(1)
    const chip = document.querySelector('[data-testid="card-drag-chip"]') as HTMLElement
    expect(chip).not.toBeNull()
    expect(chip.textContent).toContain('Model A')
    expect(chip.querySelector('.lm-card-drag-chip-count')?.textContent).toBe('×2')

    window.dispatchEvent(new Event('dragend'))
    expect(cardDragSession.active).toBe(false)
    expect(cardDragSession.paths).toEqual([])
    expect(document.querySelector('[data-testid="card-drag-chip"]')).toBeNull()
  })

  it('exports the classic internal card MIME constant', () => {
    expect(MODEL_CARD_DRAG_MIME_TYPE).toBe('application/x-lora-manager-model-card')
  })
})
