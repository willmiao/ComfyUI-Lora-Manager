import { describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { runSequentialDownloadBatch } from '@/features/download/downloadRunner'
import type { DownloadJobSpec } from '@/features/download/downloadUiState'
import { useTaskStore } from '@/stores/tasks'

function job(key: string): DownloadJobSpec {
  return {
    key,
    label: `Job ${key}`,
    endpoint: 'civitai',
    body: { model_version_id: Number(key) || 1, use_default_paths: true },
  }
}

describe('runSequentialDownloadBatch progress callbacks', () => {
  it('emits onJobStart with taskId and onItemSettled in item order for successful jobs', async () => {
    setActivePinia(createPinia())
    const taskStore = useTaskStore()
    const starts: string[] = []
    const settled: string[] = []

    const summary = await runSequentialDownloadBatch([job('101'), job('102')], {
      taskStore,
      executeCivitai: vi.fn().mockResolvedValue({ success: true }),
      executeExternal: vi.fn(),
      cancelDownload: vi.fn().mockResolvedValue({ success: true }),
      openProgress: vi.fn().mockReturnValue(vi.fn()),
      wsUrlFor: (id) => `ws://test/${id}`,
      onJobStart: ({ taskId, job: j }) => {
        starts.push(`${taskId}:${j.key}`)
      },
      onItemSettled: (r, index, total) => {
        settled.push(`${index + 1}/${total}:${r.key}:${r.ok}`)
      },
    })

    expect(summary.succeeded).toBe(2)
    expect(starts).toHaveLength(2)
    expect(starts[0]).toMatch(/^task-dl-.*:101$/)
    expect(settled).toEqual(['1/2:101:true', '2/2:102:true'])
  })

  it('emits onItemSettled for queued items skipped after a batch cancellation so callbacks match results 1:1', async () => {
    setActivePinia(createPinia())
    const taskStore = useTaskStore()
    const settledKeys: string[] = []
    let cancelCurrent: (() => void) | null = null

    const summary = await runSequentialDownloadBatch([job('1'), job('2'), job('3')], {
      taskStore,
      executeCivitai: vi.fn(async () => {
        // Cancel current batch item while its HTTP request is in flight.
        if (cancelCurrent) cancelCurrent()
        throw new Error('cancelled by user')
      }),
      executeExternal: vi.fn(),
      cancelDownload: vi.fn().mockResolvedValue({ success: true }),
      openProgress: vi.fn().mockReturnValue(vi.fn()),
      wsUrlFor: (id) => `ws://test/${id}`,
      onJobStart: ({ taskId }) => {
        cancelCurrent = () => {
          void taskStore.cancelTask(taskId)
        }
      },
      onItemSettled: (r) => {
        settledKeys.push(`${r.key}:${r.cancelled}`)
      },
    })

    expect(summary.cancelled).toBe(3)
    expect(summary.results).toHaveLength(3)
    expect(settledKeys).toEqual(['1:true', '2:true', '3:true'])
  })
})
