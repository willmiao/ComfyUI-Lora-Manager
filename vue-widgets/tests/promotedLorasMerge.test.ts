import { describe, expect, it } from 'vitest'
import {
  findVisibleLorasWidget,
  mergeTextIntoVisibleLoras,
} from '../src/promoted-loras-merge'

function loraWidget(value: unknown) {
  return { name: 'loras', value }
}

describe('findVisibleLorasWidget', () => {
  it('prefers the promoted widget on the host node', () => {
    const hostWidget = loraWidget([{ name: 'host' }])
    const innerWidget = loraWidget([{ name: 'inner' }])
    const node = { widgets: [hostWidget] }
    const sourceNode = { lorasWidget: innerWidget, widgets: [innerWidget] }

    expect(findVisibleLorasWidget(node, sourceNode)).toBe(hostWidget)
  })

  it('falls back to the interior node when the list is not promoted', () => {
    const innerWidget = loraWidget([{ name: 'inner' }])
    const node = { widgets: [{ name: 'text', value: '' }] }
    const sourceNode = { lorasWidget: innerWidget, widgets: [innerWidget] }

    expect(findVisibleLorasWidget(node, sourceNode)).toBe(innerWidget)
  })

  it('returns undefined when neither node has a LoRA list', () => {
    expect(findVisibleLorasWidget({ widgets: [] }, { widgets: [] })).toBeUndefined()
  })
})

describe('mergeTextIntoVisibleLoras', () => {
  it('adds the LoRA typed into a promoted text widget to the host list', () => {
    const hostWidget = loraWidget([{ name: 'old', strength: 1 }])
    const node = { widgets: [hostWidget] }
    const sourceNode = {
      lorasWidget: loraWidget([{ name: 'stale', strength: 1 }]),
      widgets: [],
    }

    const merged = mergeTextIntoVisibleLoras(node, sourceNode, '<lora:new_lora:0.7>')

    expect(merged).toBe(true)
    expect(hostWidget.value).toEqual([
      {
        name: 'new_lora',
        strength: 0.7,
        active: true,
        clipStrength: 0.7,
        selected: false,
      },
    ])
  })

  it('keeps rows the text still mentions and updates their strengths', () => {
    const hostWidget = loraWidget([
      { name: 'a', strength: 1, active: true },
      { name: 'gone', strength: 1 },
    ])
    const node = { widgets: [hostWidget] }

    mergeTextIntoVisibleLoras(node, null, '<lora:a:0.5>')

    expect((hostWidget.value as any[]).map((lora) => lora.name)).toEqual(['a'])
    expect((hostWidget.value as any[])[0].strength).toBe(1)
    expect((hostWidget.value as any[])[0].clipStrength).toBe(0.5)
  })

  it('updates the interior list when only the text widget is promoted', () => {
    const innerWidget = loraWidget([])
    const sourceNode = { lorasWidget: innerWidget, widgets: [] }

    expect(mergeTextIntoVisibleLoras({ widgets: [] }, sourceNode, '<lora:b:1>')).toBe(true)
    expect((innerWidget.value as any[])[0].name).toBe('b')
  })

  it('reports when there is no LoRA list to update', () => {
    expect(mergeTextIntoVisibleLoras({ widgets: [] }, null, '<lora:c:1>')).toBe(false)
  })
})
