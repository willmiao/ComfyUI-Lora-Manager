import { describe, expect, it } from 'vitest'
import { buildCardMenuItems, cardMenuContext } from '@/features/library/modelActions'
import type { LoraModel } from '@/api/types'

const model: LoraModel = {
  model_name: 'Friendly Model',
  file_name: 'friendly_model',
  file_path: '/models/loras/anime/friendly_model.safetensors',
  sha256: 'abc123',
  civitai: { id: 1, modelId: 2, name: 'V1' },
}

describe('card context menu model', () => {
  it('builds grouped items and submenu children for a favorite model with hash', () => {
    const items = buildCardMenuItems(cardMenuContext(model, true))
    const ids = items.map((item) => item.id)
    expect(ids).not.toContain('open-details')
    expect(ids).not.toContain('edit-metadata')
    // Classic top block order: metadata & links first.
    expect(ids.slice(0, 4)).toEqual(['refresh-metadata', 'check-updates', 'edit-precision', 'link-model'])
    expect(ids).toContain('open-example-images')
    const downloadExamples = items.find((item) => item.id === 'download-examples')!
    expect(downloadExamples.children?.map((child) => child.id)).toEqual([
      'download-examples-missing',
      'download-examples-force',
    ])
    expect(ids).toContain('replace-preview')
    expect(ids).toContain('set-rating')
    expect(ids).not.toContain('copy-info')
    expect(ids).not.toContain('copy-path')
    expect(ids).not.toContain('copy-filename')
    expect(ids).not.toContain('copy-hash')
    expect(ids).toContain('check-updates')

    const group2Ids = items.filter((item) => item.group === 2).map((item) => item.id)
    expect(group2Ids).toEqual(['open-example-images', 'download-examples', 'replace-preview'])

    const link = items.find((item) => item.id === 'link-model')!
    expect(link.children?.map((child) => child.id)).toEqual(['link-civitai', 'link-source', 'open-source'])
    const sendFlyout = items.find((i) => i.id === 'send-workflow')!
    expect(sendFlyout.children?.map((c) => c.id)).toEqual(['send-append', 'send-replace'])
    expect(items.findIndex((i) => i.id === 'send-workflow')).toBe(items.findIndex((i) => i.id === 'copy-syntax') + 1)
    expect(sendFlyout.children?.find((c) => c.id === 'send-append')?.disabled).toBe(false)

    expect(items.find((item) => item.id === 'move-model')).toBeDefined()
  })

  it('adapts favorite label and hides source when absent without offering copy file info', () => {
    const items = buildCardMenuItems(cardMenuContext({ ...model, civitai: {}, sha256: undefined }, false))
    expect(items.find((item) => item.id === 'toggle-favorite')!.fallback).toBe('Add to favorites')
    const link = items.find((item) => item.id === 'link-model')!
    expect(link.children?.some((child) => child.id === 'open-source')).toBe(false)
    expect(items.some((item) => item.id === 'open-example-images')).toBe(false)
    expect(items.some((item) => item.id === 'copy-info')).toBe(false)
  })

  it('disables Send flyout Append/Replace in standalone mode with reason', () => {
    const items = buildCardMenuItems(cardMenuContext(model, false, true))
    const sendFlyout = items.find((i) => i.id === 'send-workflow')!
    for (const id of ['send-append', 'send-replace']) {
      const send = sendFlyout.children!.find((item) => item.id === id)!
      expect(send.disabled).toBe(true)
      expect(send.disabledReason).toContain('standalone')
    }
  })

  it('swaps Exclude Model for accent Restore Model in place in Excluded view', () => {
    const normal = buildCardMenuItems(cardMenuContext(model, false, false, false))
    const excluded = buildCardMenuItems(cardMenuContext(model, false, false, true))
    expect(normal.findIndex((i) => i.id === 'exclude')).toBe(excluded.findIndex((i) => i.id === 'restore'))
    expect(excluded.some((i) => i.id === 'exclude')).toBe(false)
    const restore = excluded.find((i) => i.id === 'restore')!
    expect(restore.accent).toBe(true)
    expect(restore.testid).toBe('card-menu-restore')
    // Full menu actions still available on excluded cards.
    expect(excluded.some((i) => i.id === 'copy-syntax')).toBe(true)
    expect(excluded.some((i) => i.id === 'open-example-images')).toBe(true)
    expect(excluded[excluded.length - 1]?.id).toBe('delete')
  })

  it('groups items for separators and keeps stable group indices', () => {
    const items = buildCardMenuItems(cardMenuContext(model, false))
    const groups = items.map((item) => item.group)
    for (let index = 1; index < groups.length; index += 1) {
      expect(groups[index]!).toBeGreaterThanOrEqual(groups[index - 1]!)
    }
  })

  it('falls back to Hugging Face / source labels', () => {
    expect(cardMenuContext({ ...model, civitai: {}, hf_url: 'https://hf.co/x' }, false).sourceLabel).toBe('Hugging Face')
    expect(
      cardMenuContext({ ...model, civitai: {}, source_url: 'https://hf.co/y', source_platform: 'huggingface' }, false).sourceLabel,
    ).toBe('huggingface')
    expect(cardMenuContext({ ...model, civitai: {} }, false).sourceLabel).toBeNull()
  })

  it('reuses translated context menu label keys with matching English fallbacks', () => {
    const items = buildCardMenuItems(cardMenuContext(model, false))
    const flat = new Map<string, { labelKey: string; fallback: string }>()
    for (const item of items) {
      flat.set(item.id, { labelKey: item.labelKey, fallback: item.fallback })
      for (const child of item.children || []) {
        flat.set(child.id, { labelKey: child.labelKey, fallback: child.fallback })
      }
    }

    expect(flat.get('open-example-images')).toEqual({
      labelKey: 'loras.contextMenu.openExamples',
      fallback: 'Open examples folder',
    })
    expect(flat.get('refresh-metadata')).toEqual({
      labelKey: 'loras.contextMenu.refreshMetadata',
      fallback: 'Refresh CivitAI data',
    })
    expect(flat.get('replace-preview')).toEqual({
      labelKey: 'loras.contextMenu.replacePreview',
      fallback: 'Replace preview',
    })
    expect(flat.get('send-append')).toEqual({
      labelKey: 'uiHelpers.nodeSelector.append',
      fallback: 'Append',
    })
    expect(flat.get('send-replace')).toEqual({
      labelKey: 'uiHelpers.nodeSelector.replace',
      fallback: 'Replace',
    })
    expect(flat.get('set-rating')).toEqual({
      labelKey: 'loras.contextMenu.setContentRating',
      fallback: 'Set content rating',
    })
    expect(flat.get('link-model')).toEqual({ labelKey: 'loras.contextMenu.linkModel', fallback: 'Link model' })
    expect(flat.get('link-civitai')).toEqual({
      labelKey: 'loras.contextMenu.linkCivitai',
      fallback: 'Link to CivitAI',
    })
    expect(flat.get('link-source')).toEqual({
      labelKey: 'loras.contextMenu.linkModelSource',
      fallback: 'Link to model source',
    })
    expect(flat.get('move-model')).toEqual({
      labelKey: 'loras.contextMenu.moveToFolder',
      fallback: 'Move to folder',
    })
    expect(flat.get('exclude')).toEqual({ labelKey: 'loras.contextMenu.excludeModel', fallback: 'Exclude model' })
    expect(flat.get('delete')).toEqual({ labelKey: 'loras.contextMenu.deleteModel', fallback: 'Delete model' })
    expect(flat.get('copy-syntax')).toEqual({
      labelKey: 'loras.contextMenu.copySyntax',
      fallback: 'Copy LoRA syntax',
    })
    expect(flat.get('edit-precision')).toEqual({
      labelKey: 'loras.contextMenu.editPrecision',
      fallback: 'Edit precision',
    })
    expect(flat.get('check-updates')).toEqual({
      labelKey: 'loras.contextMenu.checkUpdates',
      fallback: 'Check updates',
    })

    expect(flat.has('copy-info')).toBe(false)
  })
})
