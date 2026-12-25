import { describe, expect, it } from 'vitest'
import { appendQuery, createRuntimeAdapter, detectBasePath } from '@/runtime/adapter'

describe('detectBasePath', () => {
  it('returns an empty prefix for root mounts', () => {
    expect(detectBasePath('/loras')).toBe('')
    expect(detectBasePath('/loras/')).toBe('')
    expect(detectBasePath('/checkpoints')).toBe('')
    expect(detectBasePath('/loras/recipes')).toBe('')
  })

  it('preserves reverse-proxy prefixes', () => {
    expect(detectBasePath('/comfyui/loras')).toBe('/comfyui')
    expect(detectBasePath('/comfyui/loras/')).toBe('/comfyui')
    expect(detectBasePath('/comfyui/loras/recipes')).toBe('/comfyui')
    expect(detectBasePath('/swarm/ComfyBackendDirect/checkpoints')).toBe('/swarm/ComfyBackendDirect')
    expect(detectBasePath('/comfyui/loras/models/abc')).toBe('/comfyui')
  })
})

describe('appendQuery', () => {
  it('skips empty values and appends repeated arrays', () => {
    expect(appendQuery('/x', { a: 1, b: '', c: null, d: ['x', 'y'] })).toBe('/x?a=1&d=x&d=y')
    expect(appendQuery('/x?z=1', { a: 'hello world' })).toBe('/x?z=1&a=hello+world')
    expect(appendQuery('/x', {})).toBe('/x')
  })
})

describe('createRuntimeAdapter', () => {
  const adapter = createRuntimeAdapter({
    pathname: '/comfyui/loras',
    search: '?ui=next',
    href: 'https://example.test/comfyui/loras?ui=next',
    isDev: false,
  })

  it('prefixes API, locale and static URLs with the mount point', () => {
    expect(adapter.basePath).toBe('/comfyui')
    expect(adapter.url('/api/lm/loras/list', { page: 2, folder: 'Flux.1 D' })).toBe(
      '/comfyui/api/lm/loras/list?page=2&folder=Flux.1+D',
    )
    expect(adapter.localeUrl('zh-CN')).toBe('/comfyui/locales/zh-CN.json')
    expect(adapter.assetUrl('loras_static/images/no-preview.png')).toBe(
      '/comfyui/loras_static/images/no-preview.png',
    )
    expect(adapter.assetUrl('/loras_static/images/x.png')).toBe('/comfyui/loras_static/images/x.png')
  })

  it('resolves server media URLs without double-prefixing or touching absolute URLs', () => {
    expect(adapter.mediaUrl('/api/lm/previews?path=%2Ftmp%2Fa.jpg')).toBe(
      '/comfyui/api/lm/previews?path=%2Ftmp%2Fa.jpg',
    )
    expect(adapter.mediaUrl('/comfyui/api/lm/previews?path=x')).toBe('/comfyui/api/lm/previews?path=x')
    expect(adapter.mediaUrl('https://cdn.example/x.jpg')).toBe('https://cdn.example/x.jpg')
    expect(adapter.mediaUrl('')).toBe('')
    expect(adapter.mediaUrl(null)).toBe('')
  })

  it('builds websocket URLs from the page origin and base path', () => {
    expect(adapter.wsUrl('/ws/fetch-progress')).toBe('wss://example.test/comfyui/ws/fetch-progress')
    const httpAdapter = createRuntimeAdapter({
      pathname: '/loras',
      href: 'http://127.0.0.1:8188/loras',
      isDev: false,
    })
    expect(httpAdapter.wsUrl('/ws/fetch-progress')).toBe('ws://127.0.0.1:8188/ws/fetch-progress')
  })

  it('builds safe legacy bridge URLs and router base', () => {
    expect(adapter.legacyUrl('/loras')).toBe('/comfyui/loras?ui=legacy')
    expect(adapter.legacyUrl('/checkpoints')).toBe('/comfyui/checkpoints?ui=legacy')
    expect(adapter.legacyUrl('/embeddings')).toBe('/comfyui/embeddings?ui=legacy')
    expect(adapter.routerBase()).toBe('/comfyui')
  })

  it('leaves query-less URLs untouched and uses roots for root mounts', () => {
    const rootAdapter = createRuntimeAdapter({ pathname: '/loras', href: 'http://localhost/loras', isDev: true })
    expect(rootAdapter.basePath).toBe('')
    expect(rootAdapter.url('/api/lm/settings')).toBe('/api/lm/settings')
    expect(rootAdapter.routerBase()).toBe('/')
    expect(rootAdapter.path).toBe('/loras')
  })
})
