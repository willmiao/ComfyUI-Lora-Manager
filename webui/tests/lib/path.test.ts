import { describe, expect, it } from 'vitest'
import { isAbsoluteFsPath } from '@/lib/path'

describe('isAbsoluteFsPath', () => {
  it('accepts POSIX, Windows drive, and UNC/backslash absolute paths', () => {
    expect(isAbsoluteFsPath('/models/checkpoints/a.safetensors')).toBe(true)
    expect(isAbsoluteFsPath('C:/models/checkpoints/a.safetensors')).toBe(true)
    expect(isAbsoluteFsPath('C:\\models\\checkpoints\\a.safetensors')).toBe(true)
    expect(isAbsoluteFsPath('z:/models/a.safetensors')).toBe(true)
    expect(isAbsoluteFsPath('\\\\server\\share\\models\\a.safetensors')).toBe(true)
    expect(isAbsoluteFsPath('\\rooted\\models\\a.safetensors')).toBe(true)
  })

  it('rejects relative paths, URLs, and empty values', () => {
    expect(isAbsoluteFsPath('sub/a.safetensors')).toBe(false)
    expect(isAbsoluteFsPath('a.safetensors')).toBe(false)
    expect(isAbsoluteFsPath('https://example.com/a.png')).toBe(false)
    expect(isAbsoluteFsPath('http://127.0.0.1:8188/api/lm/previews?path=x')).toBe(false)
    expect(isAbsoluteFsPath('')).toBe(false)
  })
})
