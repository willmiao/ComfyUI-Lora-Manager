import { describe, expect, it, vi } from 'vitest'
import {
  WorkflowBridgeError,
  addNodeClassExclusion,
  fetchWorkflowRegistry,
  filterLoraTargetNodes,
  injectPromptTextToNodes,
  isNodeEnabled,
  isNodeExcludedFromSendTargets,
  resolveImageSendTargetKeys,
  resolveNodeReference,
  resolvePromptSendTargetKeys,
  sendImageToWorkflow,
  sendLoraToNodes,
  sendWidgetValueToNodes,
  stripLoraTags,
  updateLoraCode,
} from '@/api/workflow'
import type { WorkflowNode } from '@/api/workflow'
import { ApiError } from '@/api/http'
import type { HttpClient } from '@/api/http'
import type { AppSettings } from '@/api/types'

function mockClient(overrides: Partial<HttpClient> = {}): HttpClient {
  return {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    postForm: vi.fn(),
    ...overrides,
  } as unknown as HttpClient
}

describe('fetchWorkflowRegistry', () => {
  it('reads data.nodes from registry response', async () => {
    const nodes: Record<string, WorkflowNode> = {
      '10': { id: 10, type: 'LoraLoader', title: 'LoraLoader' },
    }
    const get = vi.fn().mockResolvedValue({ success: true, data: { nodes } })
    const result = await fetchWorkflowRegistry(mockClient({ get }))
    expect(result).toEqual(nodes)
    expect(get).toHaveBeenCalledWith('/api/lm/get-registry')
  })

  it('reads a bare data node map directly', async () => {
    const nodes: Record<string, WorkflowNode> = {
      'sub:12': { id: 12, graph_id: 'sub', type: 33 },
    }
    const get = vi.fn().mockResolvedValue({ success: true, data: nodes })
    await expect(fetchWorkflowRegistry(mockClient({ get }))).resolves.toEqual(nodes)
  })

  it('returns an empty map when data is missing or has no node map', async () => {
    await expect(
      fetchWorkflowRegistry(mockClient({ get: vi.fn().mockResolvedValue({ success: true }) })),
    ).resolves.toEqual({})
    await expect(
      fetchWorkflowRegistry(
        mockClient({ get: vi.fn().mockResolvedValue({ success: true, data: { nodes: null } }) }),
      ),
    ).resolves.toEqual({})
  })

  it('maps 503 ApiError with Standalone Mode Active to standalone WorkflowBridgeError', async () => {
    const get = vi
      .fn()
      .mockRejectedValue(
        new ApiError('Standalone Mode Active', 503, {
          success: false,
          error: 'Standalone Mode Active',
        }),
      )
    const error = await fetchWorkflowRegistry(mockClient({ get })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WorkflowBridgeError)
    expect((error as WorkflowBridgeError).name).toBe('WorkflowBridgeError')
    expect((error as WorkflowBridgeError).kind).toBe('standalone')
    expect((error as WorkflowBridgeError).message).toBe('Standalone Mode Active')
  })

  it('maps success:false Empty Registry body to empty kind', async () => {
    const get = vi.fn().mockResolvedValue({ success: false, error: 'Empty Registry' })
    const error = await fetchWorkflowRegistry(mockClient({ get })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WorkflowBridgeError)
    expect((error as WorkflowBridgeError).kind).toBe('empty')
  })

  it('maps 503 ApiError Empty Registry and generic failures to the right kinds', async () => {
    const emptyGet = vi
      .fn()
      .mockRejectedValue(new ApiError('Empty Registry', 503, { success: false, error: 'Empty Registry' }))
    await expect(fetchWorkflowRegistry(mockClient({ get: emptyGet }))).rejects.toMatchObject({
      kind: 'empty',
    })

    const failGet = vi.fn().mockRejectedValue(new Error('socket hang up'))
    await expect(fetchWorkflowRegistry(mockClient({ get: failGet }))).rejects.toThrow('socket hang up')

    const bodyFailGet = vi.fn().mockResolvedValue({ success: false, error: 'ComfyUI unreachable' })
    const genericError = await fetchWorkflowRegistry(mockClient({ get: bodyFailGet })).catch(
      (e: unknown) => e,
    )
    expect(genericError).toBeInstanceOf(WorkflowBridgeError)
    expect((genericError as WorkflowBridgeError).kind).toBe('failed')
    expect((genericError as WorkflowBridgeError).message).toBe('ComfyUI unreachable')
  })

  it('does not swallow abort errors', async () => {
    const abort = new DOMException('Aborted', 'AbortError')
    const get = vi.fn().mockRejectedValue(abort)
    await expect(fetchWorkflowRegistry(mockClient({ get }))).rejects.toBe(abort)
  })
})

describe('node eligibility helpers', () => {
  it('isNodeEnabled accepts undefined/0 mode and rejects 2 or 4', () => {
    expect(isNodeEnabled({})).toBe(true)
    expect(isNodeEnabled({ mode: 0 })).toBe(true)
    expect(isNodeEnabled({ mode: 2 })).toBe(false)
    expect(isNodeEnabled({ mode: 4 })).toBe(false)
  })

  it('isNodeExcludedFromSendTargets follows exclude_send > marker_role > settings precedence', () => {
    const settings = {
      send_to_workflow_exclusions: {
        node_classes: ['LoraLoader'],
        title_patterns: ['My Blocked Title'],
      },
    } as unknown as AppSettings

    expect(
      isNodeExcludedFromSendTargets(
        { comfy_class: 'LoraLoader', exclude_send: true, marker_role: 'lora_target' },
        settings,
      ),
    ).toBe(true)
    expect(
      isNodeExcludedFromSendTargets(
        { comfy_class: 'LoraLoader', title: 'My Blocked Title', marker_role: 'lora_target' },
        settings,
      ),
    ).toBe(false)
    expect(isNodeExcludedFromSendTargets({ comfy_class: 'LoraLoader' }, settings)).toBe(true)
    expect(isNodeExcludedFromSendTargets({ type_name: 'LoraLoader' }, settings)).toBe(true)
    expect(
      isNodeExcludedFromSendTargets({ title: 'has my blocked title inside' }, settings),
    ).toBe(true)
    expect(isNodeExcludedFromSendTargets({ comfy_class: 'Other', title: 'Clean' }, settings)).toBe(
      false,
    )
    expect(
      isNodeExcludedFromSendTargets(
        { comfy_class: 'Other' },
        { send_to_workflow_exclusions: { title_patterns: ['   '] } } as unknown as AppSettings,
      ),
    ).toBe(false)
  })
})

describe('resolveNodeReference', () => {
  it('resolves direct map matches preserving graph_id and id fallback', () => {
    const nodes: Record<string, WorkflowNode> = {
      keyA: { id: 42, graph_id: 'g1' },
      '77': { graph_id: 'g2' },
    }
    expect(resolveNodeReference('keyA', nodes)).toEqual({ node_id: 42, graph_id: 'g1' })
    expect(resolveNodeReference('77', nodes)).toEqual({ node_id: 77, graph_id: 'g2' })
    expect(resolveNodeReference('', nodes)).toBeNull()
  })

  it('parses graph:node keys on first colon and plain numeric/string keys', () => {
    expect(resolveNodeReference('sub:12', {})).toEqual({ node_id: 12, graph_id: 'sub' })
    expect(resolveNodeReference('sub:inner:node', {})).toEqual({
      node_id: 'inner:node',
      graph_id: 'sub',
    })
    expect(resolveNodeReference(':5', {})).toEqual({ node_id: 5, graph_id: null })
    expect(resolveNodeReference('123')).toEqual({ node_id: 123, graph_id: null })
    expect(resolveNodeReference('abc')).toEqual({ node_id: 'abc', graph_id: null })
  })
})

describe('filterLoraTargetNodes', () => {
  const settings = {
    send_to_workflow_exclusions: { node_classes: ['ExcludedClass'], title_patterns: ['skipme'] },
  } as unknown as AppSettings

  it('filters disabled, excluded, and non-LoRA nodes and maps fields with defaults', () => {
    const nodes: Record<string, WorkflowNode> = {
      '5': { id: 5, type: 'LoraLoader', title: 'Capable', capabilities: { supports_lora: true } },
      '2': { id: 2, type: 31, title: 'Numeric', bgcolor: '#111111', graph_name: 'Main' },
      '3': { id: 3, type: 31, title: 'Disabled', mode: 2 },
      '4': { id: 4, type: 31, title: 'Bypassed', mode: 4 },
      '6': { id: 6, type: 31, title: 'ExcludedSelf', exclude_send: true },
      '7': { id: 7, type: 31, comfy_class: 'ExcludedClass', title: 'ExcludedByClass' },
      '8': { id: 8, type: 31, title: 'Please SkipMe' },
      '9': { id: 9, type: 0, title: 'ZeroType' },
      '10': { id: 10, type: 'LoraLoader', title: 'NoCapability' },
      '11': {
        id: 11,
        type: 'CustomLora',
        title: 'MarkedBypassesExclusion',
        comfy_class: 'ExcludedClass',
        marker_role: 'lora_target',
        capabilities: { supports_lora: true },
      },
    }

    const result = filterLoraTargetNodes(nodes, settings)
    // Mixed string/number types compare by title; numeric types sort ahead when compared together.
    expect(result.map((item) => item.id)).toEqual([5, 11, 2])
    expect(result.find((item) => item.key === '5')).toMatchObject({
      key: '5',
      ref: { node_id: 5, graph_id: null },
      id: 5,
      title: 'Capable',
      graphName: '',
      comfyClass: '',
      bgcolor: '#7EA5FF',
      graph_id: null,
    })
  })

  it('handles undefined map and sorts deterministically by type then title then numeric id', () => {
    expect(filterLoraTargetNodes(undefined)).toEqual([])
    const nodes: Record<string, WorkflowNode> = {
      b: { type: 40, title: 'Beta', id: 20 },
      a: { type: 20, title: 'Zeta', id: 10 },
      c: { type: 20, title: 'Alpha', id: 12 },
      d: { type: 'LoraLoader', title: 'Alpha', id: 3, capabilities: { supports_lora: true } },
      e: { type: 40, title: 'Alpha', id: 2 },
    }
    const result = filterLoraTargetNodes(nodes)
    expect(result.map((item) => item.key)).toEqual(['e', 'd', 'c', 'a', 'b'])
  })

  it('resolves graph-qualified keys into ref with graph_id preserved', () => {
    const nodes: Record<string, WorkflowNode> = {
      'g1:9': { id: 9, graph_id: 'g1', type: 'LoraLoader', title: 'InSubgraph', capabilities: { supports_lora: true } },
    }
    const result = filterLoraTargetNodes(nodes)
    expect(result).toHaveLength(1)
    expect(result[0].ref).toEqual({ node_id: 9, graph_id: 'g1' })
    expect(result[0].graph_id).toBe('g1')
  })
})

describe('LoRA workflow mutations', () => {
  it('updateLoraCode posts body and returns response', async () => {
    const post = vi.fn().mockResolvedValue({ success: true, updated: 2 })
    const body = {
      lora_code: '<lora:foo:1>',
      mode: 'replace' as const,
      node_ids: [{ node_id: 12, graph_id: 'g1' }],
    }
    const result = await updateLoraCode(body, mockClient({ post }))
    expect(result).toEqual({ success: true, updated: 2 })
    expect(post).toHaveBeenCalledWith('/api/lm/update-lora-code', { body })
  })

  it('updateLoraCode throws backend error or default message on failure', async () => {
    const postFail = vi.fn().mockResolvedValue({ success: false, error: 'Bad node id' })
    await expect(updateLoraCode({ lora_code: 'x', mode: 'append' }, mockClient({ post: postFail }))).rejects.toThrow(
      'Bad node id',
    )
    const postEmpty = vi.fn().mockResolvedValue({ success: false })
    await expect(
      updateLoraCode({ lora_code: 'x', mode: 'append' }, mockClient({ post: postEmpty })),
    ).rejects.toThrow('Could not update LoRA in workflow')
    const postNull = vi.fn().mockResolvedValue(null)
    await expect(
      updateLoraCode({ lora_code: 'x', mode: 'append' }, mockClient({ post: postNull })),
    ).rejects.toThrow('Could not update LoRA in workflow')
  })

  it('sendLoraToNodes builds references and append/replace modes', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const client = mockClient({ post })
    const nodes: Record<string, WorkflowNode> = {
      'sub:4': { id: 4, graph_id: 'sub' },
      '10': { id: 10 },
    }

    await sendLoraToNodes(['sub:4', '10'], nodes, '<lora:a:1>', false, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/update-lora-code', {
      body: {
        lora_code: '<lora:a:1>',
        mode: 'append',
        node_ids: [
          { node_id: 4, graph_id: 'sub' },
          { node_id: 10, graph_id: null },
        ],
      },
    })

    await sendLoraToNodes(['sub:4'], nodes, '<lora:a:1>', true, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/update-lora-code', {
      body: { lora_code: '<lora:a:1>', mode: 'replace', node_ids: [{ node_id: 4, graph_id: 'sub' }] },
    })
  })

  it('sendLoraToNodes omits node_ids when no references resolve and passes all when given all keys', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const client = mockClient({ post })
    await sendLoraToNodes([''], {}, '<lora:a:1>', false, client)
    expect(post).toHaveBeenCalledWith('/api/lm/update-lora-code', {
      body: { lora_code: '<lora:a:1>', mode: 'append' },
    })

    const nodes: Record<string, WorkflowNode> = {
      a: { id: 1, type: 1 },
      b: { id: 2, type: 2 },
    }
    const candidates = filterLoraTargetNodes(nodes).map((n) => n.key)
    await sendLoraToNodes(candidates, nodes, '<lora:a:1>', false, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/update-lora-code', {
      body: {
        lora_code: '<lora:a:1>',
        mode: 'append',
        node_ids: [
          { node_id: 1, graph_id: null },
          { node_id: 2, graph_id: null },
        ],
      },
    })
  })

  it('addNodeClassExclusion preserves title_patterns, dedups class, and posts settings', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const settings = {
      send_to_workflow_exclusions: {
        node_classes: ['ExistingClass'],
        title_patterns: ['My Pattern'],
      },
    } as unknown as AppSettings

    const updated = await addNodeClassExclusion('LoraLoader', settings, mockClient({ post }))
    expect(updated).toEqual({
      node_classes: ['ExistingClass', 'LoraLoader'],
      title_patterns: ['My Pattern'],
    })
    expect(post).toHaveBeenCalledWith('/api/lm/settings', {
      body: { send_to_workflow_exclusions: updated },
    })
    // Input settings must not be mutated
    expect(
      (settings.send_to_workflow_exclusions as { node_classes: string[] }).node_classes,
    ).toEqual(['ExistingClass'])

    await addNodeClassExclusion('ExistingClass', settings, mockClient({ post }))
    expect(post).toHaveBeenLastCalledWith('/api/lm/settings', {
      body: {
        send_to_workflow_exclusions: {
          node_classes: ['ExistingClass'],
          title_patterns: ['My Pattern'],
        },
      },
    })
  })

  it('addNodeClassExclusion throws when backend rejects', async () => {
    const post = vi.fn().mockResolvedValue({ success: false, error: 'Denied' })
    await expect(addNodeClassExclusion('Foo', undefined, mockClient({ post }))).rejects.toThrow(
      'Denied',
    )
  })

  it('sendImageToWorkflow posts source and node_ids and throws on failure', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const nodeIds = [{ node_id: 7, graph_id: 'g2' }]
    await sendImageToWorkflow('https://img.example.com/x.png', nodeIds, mockClient({ post }))
    expect(post).toHaveBeenCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { url: 'https://img.example.com/x.png' }, node_ids: nodeIds },
    })

    await sendImageToWorkflow('/tmp/img.png', nodeIds, mockClient({ post }))
    expect(post).toHaveBeenLastCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { path: '/tmp/img.png' }, node_ids: nodeIds },
    })

    const postFail = vi.fn().mockResolvedValue({ success: false, error: 'No target' })
    await expect(
      sendImageToWorkflow('/tmp/img.png', nodeIds, mockClient({ post: postFail })),
    ).rejects.toThrow('No target')
  })

  it('sendImageToWorkflow sends Windows absolute path strings as { path } and LM URLs as { url }', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const client = mockClient({ post })
    const nodeIds = [{ node_id: 7, graph_id: 'g2' }]

    await sendImageToWorkflow('C:/workspace/ComfyUI/models/recipes/a.webp', nodeIds, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { path: 'C:/workspace/ComfyUI/models/recipes/a.webp' }, node_ids: nodeIds },
    })

    await sendImageToWorkflow('C:\\workspace\\ComfyUI\\models\\recipes\\a.webp', nodeIds, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { path: 'C:\\workspace\\ComfyUI\\models\\recipes\\a.webp' }, node_ids: nodeIds },
    })

    await sendImageToWorkflow('\\\\nas\\share\\a.webp', nodeIds, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { path: '\\\\nas\\share\\a.webp' }, node_ids: nodeIds },
    })

    const lmUrl = '/api/lm/previews?path=C%3A%2Fworkspace%2Fa.webp'
    await sendImageToWorkflow(lmUrl, nodeIds, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { url: lmUrl }, node_ids: nodeIds },
    })
  })
})

describe('stripLoraTags', () => {
  it('strips raw and HTML-escaped lora tags and cleans punctuation/whitespace', () => {
    expect(stripLoraTags('masterpiece, <lora:foo:1>, bar')).toBe('masterpiece, bar')
    expect(stripLoraTags('<lora:foo:0.8>girl &lt;lora:bar:1.2&gt; in rain')).toBe('girl in rain')
    expect(stripLoraTags('a, <lora:x:1>, <lora:y:1>, b')).toBe('a, b')
    expect(stripLoraTags('<lora:x:1>, a, <lora:y:1>')).toBe('a')
    expect(stripLoraTags('Keep <LORA:UPPER:1>  this')).toBe('Keep this')
    expect(stripLoraTags('plain prompt')).toBe('plain prompt')
    expect(stripLoraTags('')).toBe('')
  })
})

describe('resolvePromptSendTargetKeys', () => {
  it('filters enabled unconnected text nodes plus marked prompt targets and applies exclusions', () => {
    const nodes: Record<string, WorkflowNode> = {
      a: { id: 1, capabilities: { has_text_widget: true } },
      connected: { id: 2, capabilities: { has_text_widget: true, text_widget_connected: true } },
      marked: { id: 3, marker_role: 'send_prompt_target', capabilities: { has_text_widget: false } },
      disabledMarked: { id: 4, mode: 2, marker_role: 'send_prompt_target' },
      noText: { id: 5, capabilities: { has_text_widget: false } },
      excluded: { id: 6, exclude_send: true, capabilities: { has_text_widget: true } },
    }
    const res = resolvePromptSendTargetKeys(nodes)
    expect(res.allKeys).toEqual(['a', 'marked'])
    expect(res.markerCount).toBe(1)
    expect(res.keys).toEqual(['marked'])
    expect(res.error).toBeUndefined()
    expect(res.negativeTargetMatched).toBeUndefined()
  })

  it('uses all text node keys when no marked target exists and supports negative option', () => {
    const nodes: Record<string, WorkflowNode> = {
      a: { id: 1, capabilities: { has_text_widget: true } },
      b: { id: 2, capabilities: { has_text_widget: true } },
      // meta_negative_prompt is a metadata hint mark, not a prompt-send marker role.
      metaNeg: { id: 3, marker_role: 'meta_negative_prompt' },
    }
    expect(resolvePromptSendTargetKeys(nodes)).toEqual({
      keys: ['a', 'b'],
      allKeys: ['a', 'b'],
      markerCount: 0,
    })
    const neg = resolvePromptSendTargetKeys(nodes, { negative: true })
    expect(neg.keys).toEqual(['a', 'b'])
    expect(neg.markerCount).toBe(0)
    expect(neg.negativeTargetMatched).toBe(false)
  })

  it('returns error when no eligible text targets exist', () => {
    const res = resolvePromptSendTargetKeys({
      x: { mode: 4, capabilities: { has_text_widget: true } },
    })
    expect(res.keys).toEqual([])
    expect(res.allKeys).toEqual([])
    expect(res.markerCount).toBe(0)
    expect(res.error).toContain('No compatible prompt targets')
    expect(resolvePromptSendTargetKeys(undefined).error).toBeTruthy()
  })
})

describe('widget/text update endpoints', () => {
  it('injectPromptTextToNodes posts inject_text body with default replace and custom append modes', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const client = mockClient({ post })
    const refs = [{ node_id: 12, graph_id: 'g1' }, { node_id: 5, graph_id: null }]

    await injectPromptTextToNodes('a cat', refs, 'replace', client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/update-node-widget', {
      body: { action: 'inject_text', value: 'a cat', mode: 'replace', node_ids: refs },
    })

    await injectPromptTextToNodes('<lora:a:1>', refs, 'append', client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/update-node-widget', {
      body: { action: 'inject_text', value: '<lora:a:1>', mode: 'append', node_ids: refs },
    })

    await injectPromptTextToNodes('default mode', refs, undefined, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/update-node-widget', {
      body: { action: 'inject_text', value: 'default mode', mode: 'replace', node_ids: refs },
    })
  })

  it('sendWidgetValueToNodes posts widget_name/value body and both throw on failure', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const refs = [{ node_id: 9, graph_id: null }]
    await sendWidgetValueToNodes('steps', 28, refs, mockClient({ post }))
    expect(post).toHaveBeenCalledWith('/api/lm/update-node-widget', {
      body: { widget_name: 'steps', value: 28, node_ids: refs },
    })

    const failPost = vi.fn().mockResolvedValue({ success: false, error: 'Bad widget' })
    await expect(
      sendWidgetValueToNodes('cfg', 7, refs, mockClient({ post: failPost })),
    ).rejects.toThrow('Bad widget')
    await expect(
      injectPromptTextToNodes('hi', refs, 'replace', mockClient({ post: failPost })),
    ).rejects.toThrow('Bad widget')

    const nullPost = vi.fn().mockResolvedValue(null)
    await expect(
      sendWidgetValueToNodes('cfg', 7, refs, mockClient({ post: nullPost })),
    ).rejects.toThrow('Failed to update workflow node')
    await expect(
      injectPromptTextToNodes('hi', refs, 'replace', mockClient({ post: nullPost })),
    ).rejects.toThrow('Failed to send text to workflow')
  })
})

describe('resolveImageSendTargetKeys markerIgnored', () => {
  it('flags markerIgnored and warning when marked node lacks image capability and fallback succeeds', () => {
    const nodes: Record<string, WorkflowNode> = {
      badMarked: { id: 1, title: 'My Text Box', marker_role: 'send_image_target', capabilities: { has_text_widget: true } },
      autoLoad: { id: 2, capabilities: { has_image_widget: true, image_folder: 'input' } },
    }
    const res = resolveImageSendTargetKeys(nodes)
    expect(res.keys).toEqual(['autoLoad'])
    expect(res.error).toBeUndefined()
    expect(res.markerIgnored).toBe(true)
    expect(res.warningTitle).toBe('My Text Box')
    expect(res.warning).toContain('My Text Box')

    const nonStringTitle = resolveImageSendTargetKeys({
      badMarked: { id: 9, comfy_class: 'CLIPTextEncode', marker_role: 'send_image_target' },
      autoLoad: { id: 2, capabilities: { has_image_widget: true } },
    })
    expect(nonStringTitle.markerIgnored).toBe(true)
    expect(nonStringTitle.warningTitle).toBe('CLIPTextEncode')
  })

  it('omits markerIgnored when fallback fails or marked image nodes exist', () => {
    const noAuto = resolveImageSendTargetKeys({
      badMarked: { id: 1, marker_role: 'send_image_target' },
    })
    expect(noAuto.keys).toEqual([])
    expect(noAuto.error).toBeTruthy()
    expect(noAuto.markerIgnored).toBeUndefined()

    const goodMarked = resolveImageSendTargetKeys({
      badMarked: { id: 1, marker_role: 'send_image_target' },
      goodMarked: { id: 3, marker_role: 'send_image_target', capabilities: { has_image_widget: true } },
      autoLoad: { id: 2, capabilities: { has_image_widget: true } },
    })
    expect(goodMarked).toEqual({ keys: ['goodMarked'] })
  })
})

describe('update-node-widget and send-image results[] aggregation', () => {
  function fakeClient(body: unknown) {
    return { post: vi.fn().mockResolvedValue(body) } as unknown as Parameters<typeof injectPromptTextToNodes>[3]
  }

  it('resolves cleanly when every per-node result succeeds', async () => {
    const client = fakeClient({ success: true, results: [{ node_id: 1, success: true }, { node_id: 2, success: true }] })
    const out = await injectPromptTextToNodes('hello', [{ node_id: 1, graph_id: null }, { node_id: 2, graph_id: null }], 'replace', client)
    expect(out.partialFailure).toBeUndefined()
    expect(out.succeededCount).toBe(2)
    expect(out.failedCount).toBe(0)
  })

  it('flags partialFailure with counts when only some per-node results fail', async () => {
    const client = fakeClient({
      success: true,
      results: [
        { node_id: 1, success: true },
        { node_id: 2, success: false, error: 'node missing' },
      ],
    })
    const out = await sendWidgetValueToNodes('steps', 20, [{ node_id: 1, graph_id: null }, { node_id: 2, graph_id: null }], client)
    expect(out.partialFailure).toBe(true)
    expect(out.succeededCount).toBe(1)
    expect(out.failedCount).toBe(1)
    expect(out.firstError).toBe('node missing')
  })

  it('throws even with top-level success true when every per-node result failed', async () => {
    const client = fakeClient({ success: true, results: [{ node_id: 9, success: false, error: 'socket closed' }] })
    await expect(injectPromptTextToNodes('hi', [{ node_id: 9, graph_id: null }], 'replace', client)).rejects.toThrow('socket closed')
  })

  it('aggregates partial results for send-image-to-workflow too', async () => {
    const client = fakeClient({ success: true, results: [{ node_id: 1, success: true }, { node_id: 3, success: false, error: 'load image rejected' }] })
    const out = await sendImageToWorkflow('https://example.com/a.png', [{ node_id: 1, graph_id: null }, { node_id: 3, graph_id: null }], client)
    expect(out.partialFailure).toBe(true)
    expect(out.failedCount).toBe(1)
  })
})
