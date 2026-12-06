// @ts-ignore - shared vanilla helper (bundle external)
import { mergeLoras } from '../../web/comfyui/utils.js'

interface WidgetLike {
  name?: string
  value?: unknown
}

interface NodeLike {
  widgets?: WidgetLike[]
  lorasWidget?: WidgetLike
}

/**
 * The LoRA list shown for a node: the promoted copy on a subgraph host, or the
 * interior node's own widget when the list is not promoted.
 *
 * A promoted list is link-fed on the interior node, so its value there is
 * dead; only the host widget owns what the node runs with.
 */
export function findVisibleLorasWidget(
  node: NodeLike | null | undefined,
  sourceNode: NodeLike | null | undefined
): WidgetLike | undefined {
  return (
    node?.widgets?.find((widget) => widget.name === 'loras') ??
    sourceNode?.lorasWidget ??
    sourceNode?.widgets?.find((widget) => widget.name === 'loras')
  )
}

/**
 * Merge the LoRA syntax typed into a promoted text widget into the LoRA list
 * the node actually shows. Mirrors the loader's own text callback, but targets
 * the host widget instead of the interior one.
 *
 * @returns whether a LoRA list was found and updated.
 */
export function mergeTextIntoVisibleLoras(
  node: NodeLike | null | undefined,
  sourceNode: NodeLike | null | undefined,
  text: string
): boolean {
  const lorasWidget = findVisibleLorasWidget(node, sourceNode)
  if (!lorasWidget) return false

  const current = Array.isArray(lorasWidget.value) ? lorasWidget.value : []
  lorasWidget.value = mergeLoras(text ?? '', current)
  return true
}
