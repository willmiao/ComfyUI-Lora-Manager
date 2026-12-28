import { afterEach, describe, expect, it, vi } from 'vitest'
import { http } from '@/api/http'
import { sendRecipePreviewImage } from '@/features/recipes/recipeSend'
import type { LoraTargetNode } from '@/api/workflow'

const target: LoraTargetNode = {
  key: 'g1:5',
  ref: { node_id: 5, graph_id: 'g1' },
  id: 5,
  title: 'Load Image',
  graphName: 'Workflow',
  comfyClass: 'LoadImage',
  bgcolor: '#7EA5FF',
  graph_id: 'g1',
}

describe('sendRecipePreviewImage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('posts Windows recipe file_path as { path } and file_url as { url }', async () => {
    const post = vi.spyOn(http, 'post').mockResolvedValue({ success: true })
    const filePath = 'C:/workspace/ComfyUI/models/recipes/a.webp'
    const fileUrl = '/api/lm/previews?path=C%3A%2Fworkspace%2FComfyUI%2Fmodels%2Frecipes%2Fa.webp'

    // Mirrors useRecipeActions.sendImage: recipe.file_path || recipe.file_url
    await expect(sendRecipePreviewImage(filePath || fileUrl, [target])).resolves.toBe(true)
    expect(post).toHaveBeenLastCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { path: filePath }, node_ids: [{ node_id: 5, graph_id: 'g1' }] },
    })

    await expect(sendRecipePreviewImage(fileUrl, [target])).resolves.toBe(true)
    expect(post).toHaveBeenLastCalledWith('/api/lm/send-image-to-workflow', {
      body: { source: { url: fileUrl }, node_ids: [{ node_id: 5, graph_id: 'g1' }] },
    })
  })
})
