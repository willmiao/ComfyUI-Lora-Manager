import { describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import { useEverTrue } from '@/lib/useEverTrue'

describe('useEverTrue', () => {
  it('flips true on first open and stays true after close', async () => {
    const source = ref(false)
    const ever = useEverTrue(source)
    expect(ever.value).toBe(false)
    source.value = true
    await nextTick()
    expect(ever.value).toBe(true)
    source.value = false
    await nextTick()
    expect(ever.value).toBe(true)
  })

  it('starts true when source is initially true', () => {
    const ever = useEverTrue(ref(true))
    expect(ever.value).toBe(true)
  })
})
