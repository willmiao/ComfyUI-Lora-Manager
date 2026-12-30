import { beforeEach, describe, expect, it, vi } from 'vitest'

const wfMocks = vi.hoisted(() => ({
  fetchWorkflowRegistry: vi.fn(),
  sendWidgetValueToNodes: vi.fn(),
  injectPromptTextToNodes: vi.fn(),
  updateLoraCode: vi.fn(),
}))

vi.mock('@/api/workflow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workflow')>()
  return {
    ...actual,
    fetchWorkflowRegistry: wfMocks.fetchWorkflowRegistry,
    sendWidgetValueToNodes: wfMocks.sendWidgetValueToNodes,
    injectPromptTextToNodes: wfMocks.injectPromptTextToNodes,
    updateLoraCode: wfMocks.updateLoraCode,
  }
})

import { getCardSubtypeBadge, getSubtypeBadge } from '@/lib/model'
import { createInitialLibraryQuery, readLibraryFilters } from '@/features/library/libraryQuery'
import { getModelLibraryProfile, libraryDisplayTitle, profileForRoutePath, rootLabelText } from '@/features/library/modelLibraryProfile'
import {
  buildEmbeddingCode,
  buildModelCopyPayload,
  checkpointWidgetName,
  executePreparedModelSend,
  filterWidgetTargetNodes,
  prepareModelSend,
  resolveComfyRelativeModelPath,
} from '@/features/library/modelCopySend'
import { buildCardMenuItems, cardMenuContext } from '@/features/library/modelActions'
import { overviewCapabilityFlags } from '@/features/detail/overviewCapabilities'
import type { LoraModel } from '@/api/types'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

function model(partial: Partial<LoraModel>): LoraModel {
  return {
    file_path: '/roots/ckpt/alpha.safetensors',
    file_name: 'alpha',
    folder: '',
    sub_type: 'checkpoint',
    model_name: 'Alpha',
    ...partial,
  } as unknown as LoraModel
}

describe('model library profiles, badges and card actions', () => {
  beforeEach(() => {
    localStorage.clear()
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    for (const fn of Object.values(wfMocks)) fn.mockReset()
  })

  it('maps profiles for Loras, Checkpoints, Embeddings and generic future pages', () => {
    const lora = getModelLibraryProfile('loras')
    const ckpt = getModelLibraryProfile('checkpoints')
    const emb = getModelLibraryProfile('embeddings')
    expect(lora).toMatchObject({ subtypeBadgeMode: 'non-dominant', sendKind: 'lora', supportsUsageTips: true })
    expect(ckpt).toMatchObject({
      subtypeBadgeMode: 'all',
      sendKind: 'model-widget',
      supportsSamplingPresets: true,
      supportsMoveOtherSubtype: true,
    })
    expect(emb).toMatchObject({
      subtypeBadgeMode: 'none',
      sendKind: 'prompt-append',
      supportsTriggerWords: false,
      supportsUsageTips: false,
    })
    const future = getModelLibraryProfile('other')
    expect(future.apiPrefix).toBe('other')
    expect(future.pageType).toBe('other')
  })

  it('renders compact card subtype badges per mode', () => {
    expect(getCardSubtypeBadge('checkpoint', 'all')).toBe('CKPT')
    expect(getCardSubtypeBadge('diffusion_model', 'all')).toBe('DM')
    expect(getCardSubtypeBadge('lora', 'non-dominant')).toBeNull()
    expect(getCardSubtypeBadge('embedding', 'none')).toBeNull()
    expect(getCardSubtypeBadge('checkpoint', 'none')).toBeNull()
  })

  it('scopes Overview slots per resource kind (Embedding has no trigger words; Checkpoint has Sampling Presets)', () => {
    expect(overviewCapabilityFlags('embeddings', 5)).toEqual({ usageTips: false, triggerMode: 'hidden', samplingPresets: false })
    expect(overviewCapabilityFlags('checkpoints', 0)).toEqual({ usageTips: false, triggerMode: 'hidden', samplingPresets: true })
    expect(overviewCapabilityFlags('loras', 0)).toEqual({ usageTips: true, triggerMode: 'full', samplingPresets: false })
  })

  it('uses per-library root labels in sidebar and breadcrumbs', () => {
    expect(rootLabelText('loras')).toBe('LoRA root')
    expect(rootLabelText('checkpoints')).toBe('Checkpoint root')
    expect(rootLabelText('embeddings')).toBe('Embedding root')
    expect(rootLabelText('other')).toBe('Other root')
    expect(rootLabelText('workflows')).toBe('Workflow root')
    expect(rootLabelText('wildcards')).toBe('Wildcard root')
    expect(rootLabelText('unknown')).toBe('Root')
  })

  it('uses one Title Case display title per module for H1 and document titles', () => {
    expect(libraryDisplayTitle('loras')).toBe('LoRA Library')
    expect(libraryDisplayTitle('checkpoints')).toBe('Checkpoints')
    expect(libraryDisplayTitle('embeddings')).toBe('Embeddings')
    expect(libraryDisplayTitle('other')).toBe('Other Models')
    expect(libraryDisplayTitle('workflows')).toBe('Workflows')
    expect(libraryDisplayTitle('wildcards')).toBe('Wildcards')
    expect(libraryDisplayTitle('recipes')).toBe('Recipes')
    expect(libraryDisplayTitle('future')).toBe('Future')
  })

  it('scopes stored sort/folder state per pageType without cross-page bleed', () => {
    localStorage.setItem('loras_activeFolder', 'lora-folder')
    localStorage.setItem('checkpoints_activeFolder', 'ckpt-folder')
    localStorage.setItem('embeddings_sort', 'date:desc')
    const qLora = createInitialLibraryQuery({}, 'loras')!
    const qCkpt = createInitialLibraryQuery({}, 'checkpoints')!
    expect(qLora.folder).toBe('lora-folder')
    expect(qCkpt.folder).toBe('ckpt-folder')
    expect(readLibraryFilters(qCkpt).sort).not.toBe('date:desc')
    const qEmb = createInitialLibraryQuery({}, 'embeddings')!
    expect(readLibraryFilters(qEmb).sort).toBe('date:desc')
  })

  it('builds type-specific Copy payloads and embedding prompt syntax', () => {
    const profileCkpt = getModelLibraryProfile('checkpoints')
    const profileEmb = getModelLibraryProfile('embeddings')
    expect(buildModelCopyPayload(model({ file_name: 'my-sdxl' }), profileCkpt)).toEqual({
      text: 'my-sdxl',
      messageKey: 'modelCard.actions.checkpointNameCopied',
      fallbackMessage: 'Checkpoint name copied',
    })
    const embModel = model({ file_name: 'line.art.v2', folder: '/styles/line', sub_type: 'embedding' })
    expect(buildEmbeddingCode(embModel)).toBe('embedding:styles/line/line.art.v2')
    expect(buildModelCopyPayload(embModel, profileEmb).messageKey).toBe('modelCard.actions.embeddingNameCopied')
    expect(checkpointWidgetName({ sub_type: 'diffusion_model' })).toBe('unet_name')
    expect(checkpointWidgetName({ sub_type: 'checkpoint' })).toBe('ckpt_name')
  })

  it('offers a single Send item and Move-to-other-type action for checkpoints in card menu', () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    const items = buildCardMenuItems({
      favorite: false,
      sourceLabel: null,
      hasHash: true,
      standalone: false,
      excluded: false,
      sendKind: 'model-widget',
      moveOtherLabel: 'Diffusion Model',
    })
    const ids = items.map((i) => i.id)
    expect(ids).toContain('send-append')
    expect(ids).not.toContain('send-workflow')
    expect(ids).not.toContain('send-replace')
    expect(ids).toContain('move-other')
    expect(items.find((i) => i.id === 'move-other')?.params).toEqual({ otherType: 'Diffusion Model' })
    expect(items.find((i) => i.id === 'copy-syntax')?.labelKey).toBe('modelCard.actions.copyCheckpointName')

    const loraIds = buildCardMenuItems({ favorite: false, sourceLabel: null, hasHash: true, standalone: false, excluded: false }).map((i) => i.id)
    expect(loraIds).toContain('send-workflow')
    expect(loraIds).not.toContain('move-other')
  })

  it('filters widget target nodes to enabled nodes with ckpt_name/unet_name and sends relative path via replace', async () => {
    const nodesMap = {
      '10': { id: 10, mode: 0, widget_names: ['ckpt_name'], title: 'Load Checkpoint', comfy_class: 'CheckpointLoaderSimple' },
      '11': { id: 11, mode: 0, widget_names: ['unet_name'], title: 'Load Diffusion', comfy_class: 'UNETLoader' },
      '12': { id: 12, mode: 4, widget_names: ['ckpt_name'], title: 'Bypassed' },
    }
    const filtered = filterWidgetTargetNodes(nodesMap, 'ckpt_name')
    expect(filtered.map((n) => n.key)).toEqual(['10'])

    const profile = getModelLibraryProfile('checkpoints')
    const modelApi = { relativePaths: vi.fn().mockResolvedValue(['sdxl/alpha.safetensors']) }
    wfMocks.fetchWorkflowRegistry.mockResolvedValue(nodesMap)
    wfMocks.sendWidgetValueToNodes.mockResolvedValue({ success: true, updatedCount: 1, succeededCount: 1 })

    const prepared = await prepareModelSend(
      [model({ sub_type: 'diffusion_model', file_path: '/models/unet/alpha.safetensors' })],
      profile,
      {},
      modelApi as never,
    )
    // Primary model is diffusion_model -> unet_name node '11'
    expect(prepared).not.toBeNull()
    expect(modelApi.relativePaths).toHaveBeenCalledWith('alpha', 10)

    // Re-run with checkpoint model -> matches node '10' directly (1 target)
    const preparedCkpt = await prepareModelSend([model({})], profile, {}, modelApi as never)
    expect(preparedCkpt!.targets.map((t) => t.key)).toEqual(['10'])
    await executePreparedModelSend(preparedCkpt!)
    expect(wfMocks.sendWidgetValueToNodes).toHaveBeenCalledWith(
      'ckpt_name',
      'sdxl/alpha.safetensors',
      [{ node_id: 10, graph_id: null }],
    )
  })

  it('resolves Windows drive and UNC model paths to ComfyUI relative paths before sending', async () => {
    const modelApi = {
      relativePaths: vi.fn().mockResolvedValue(['sub/v1-5.safetensors']),
    }

    await expect(
      resolveComfyRelativeModelPath(
        modelApi as never,
        'C:/workspace/ComfyUI/models/checkpoints/sub/v1-5.safetensors',
      ),
    ).resolves.toBe('sub/v1-5.safetensors')
    expect(modelApi.relativePaths).toHaveBeenNthCalledWith(1, 'v1-5', 10)

    await expect(
      resolveComfyRelativeModelPath(modelApi as never, 'C:\\workspace\\models\\checkpoints\\sub\\v1-5.safetensors'),
    ).resolves.toBe('sub/v1-5.safetensors')
    expect(modelApi.relativePaths).toHaveBeenNthCalledWith(2, 'v1-5', 10)

    await expect(
      resolveComfyRelativeModelPath(modelApi as never, '\\\\nas\\models\\checkpoints\\sub\\v1-5.safetensors'),
    ).resolves.toBe('sub/v1-5.safetensors')
    expect(modelApi.relativePaths).toHaveBeenNthCalledWith(3, 'v1-5', 10)

    // Relative path strings are left untouched without hitting the API.
    modelApi.relativePaths.mockClear()
    await expect(
      resolveComfyRelativeModelPath(modelApi as never, 'sub/v1-5.safetensors'),
    ).resolves.toBe('sub/v1-5.safetensors')
    expect(modelApi.relativePaths).not.toHaveBeenCalled()
  })

  it('prepareModelSend sends relative widget value for Windows checkpoint file_path', async () => {
    wfMocks.fetchWorkflowRegistry.mockResolvedValue({
      '10': { id: 10, mode: 0, widget_names: ['ckpt_name'], title: 'Load Checkpoint', comfy_class: 'CheckpointLoaderSimple' },
    })
    wfMocks.sendWidgetValueToNodes.mockResolvedValue({ success: true })
    const modelApi = { relativePaths: vi.fn().mockResolvedValue(['v1-5-pruned-emaonly-fp16.safetensors']) }

    const prepared = await prepareModelSend(
      [
        model({
          file_path: 'C:/workspace/ComfyUI/models/checkpoints/v1-5-pruned-emaonly-fp16.safetensors',
        }),
      ],
      getModelLibraryProfile('checkpoints'),
      {},
      modelApi as never,
    )
    expect(prepared).not.toBeNull()
    expect(prepared!.actions[0]!.widgetValue).toBe('v1-5-pruned-emaonly-fp16.safetensors')

    await executePreparedModelSend(prepared!)
    expect(wfMocks.sendWidgetValueToNodes).toHaveBeenCalledWith(
      'ckpt_name',
      'v1-5-pruned-emaonly-fp16.safetensors',
      [{ node_id: 10, graph_id: null }],
    )
  })

  it('appends embedding:... codes to eligible prompt target widgets', async () => {
    const promptNodes = {
      p1: { id: 'p1', mode: 0, marker_role: 'send_prompt_target', capabilities: { has_text_widget: true, text_widget_connected: false } },
      p2: { id: 'p2', mode: 0, capabilities: { has_text_widget: true, text_widget_connected: true } },
      p3: { id: 'p3', mode: 0, capabilities: { has_text_widget: false } },
    }
    wfMocks.fetchWorkflowRegistry.mockResolvedValue(promptNodes)
    wfMocks.injectPromptTextToNodes.mockResolvedValue({ success: true, updatedCount: 1 })

    const prepared = await prepareModelSend(
      [model({ sub_type: 'embedding', file_name: 'detail', folder: 'char' })],
      getModelLibraryProfile('embeddings'),
      {},
      { relativePaths: vi.fn() } as never,
    )
    expect(prepared).not.toBeNull()
    expect(prepared!.targets.map((t) => t.key)).toEqual(['p1'])
    expect(prepared!.mode).toBe('append')

    const result = await executePreparedModelSend(prepared!)
    expect(result.ok).toBe(true)
    expect(wfMocks.injectPromptTextToNodes).toHaveBeenCalledWith('embedding:char/detail', [{ node_id: 'p1', graph_id: null }], 'append')
  })
})


describe('Other, Workflows and Wildcards profiles and card menus', () => {
  it('exposes expected profiles and compact badges', () => {
    expect(getModelLibraryProfile('other')).toMatchObject({ sendKind: 'none', copyKind: 'filename', subtypeBadgeMode: 'all', enableSettingKey: 'enable_other_models' })
    expect(getModelLibraryProfile('workflows')).toMatchObject({ sendKind: 'workflow-open', copyKind: 'workflow-json', subtypeBadgeMode: 'none', enableSettingKey: 'enable_workflows' })
    expect(getModelLibraryProfile('wildcards')).toMatchObject({ sendKind: 'none', copyKind: 'none', wildcardActivation: true, enableSettingKey: 'enable_wildcards' })
    expect(profileForRoutePath('/workflows')?.apiPrefix).toBe('workflows')
    expect(getCardSubtypeBadge('upscaler', 'all')).toBe('UPS')
    expect(getSubtypeBadge('upscaler').full).toBe('Upscaler')
    expect(getCardSubtypeBadge('text_encoder', 'all')).toBe('TE')
    expect(getCardSubtypeBadge('clip_vision', 'all')).toBe('CV')
    expect(getCardSubtypeBadge('controlnet', 'all')).toBe('CN')
    expect(getCardSubtypeBadge('workflow', 'none')).toBeNull()
  })

  it('tailors card context menus for workflows, wildcards and other', () => {
    const wf = buildCardMenuItems({
      ...cardMenuContext(model({}), false),
      libraryKind: 'workflows',
      standalone: true,
    })
    const wfIds = wf.map((i) => i.id)
    expect(wfIds).toEqual(expect.arrayContaining(['workflow-open-comfy', 'workflow-copy', 'workflow-update-from-comfy', 'workflow-restore']))
    expect(wfIds).not.toContain('copy-syntax')
    expect(wfIds).not.toContain('send-workflow')
    expect(wfIds).not.toContain('edit-precision')
    expect(wf.find((i) => i.id === 'workflow-open-comfy')?.disabled).toBe(true)

    const wcInactive = buildCardMenuItems({ ...cardMenuContext(model({}), false), libraryKind: 'wildcards', wildcardActive: false })
    expect(wcInactive.map((i) => i.id)).toEqual(expect.arrayContaining(['wildcard-details', 'wildcard-toggle-active']))
    expect(wcInactive.find((i) => i.id === 'wildcard-toggle-active')?.labelKey).toBe('wildcards.actions.activateWithOptions')
    expect(wcInactive.map((i) => i.id)).not.toContain('copy-syntax')
    const wcActive = buildCardMenuItems({ ...cardMenuContext(model({}), false), libraryKind: 'wildcards', wildcardActive: true })
    expect(wcActive.find((i) => i.id === 'wildcard-toggle-active')?.labelKey).toBe('wildcards.actions.deactivate')

    const otherItems = buildCardMenuItems({ ...cardMenuContext(model({}), false), libraryKind: 'other' })
    expect(otherItems.map((i) => i.id)).not.toContain('send-append')
    expect(otherItems.find((i) => i.id === 'copy-syntax')?.labelKey).toBe('loras.contextMenu.copyFilename')
  })
})
