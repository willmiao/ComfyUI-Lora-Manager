import { createApp, type App as VueApp } from 'vue'
import PrimeVue from 'primevue/config'
import LoraPoolWidget from '@/components/LoraPoolWidget.vue'
import LoraRandomizerWidget from '@/components/LoraRandomizerWidget.vue'
import LoraCyclerWidget from '@/components/LoraCyclerWidget.vue'
import JsonDisplayWidget from '@/components/JsonDisplayWidget.vue'
import AutocompleteTextWidget from '@/components/AutocompleteTextWidget.vue'
import LoraInfoWidget from '@/components/LoraInfoWidget.vue'
import { createVueWidgetCleanup } from './vue-widget-cleanup'
import { findVisibleLorasWidget, mergeTextIntoVisibleLoras } from './promoted-loras-merge'
import type { LoraPoolConfig, RandomizerConfig, CyclerConfig } from './composables/types'
import {
  setupModeChangeHandler,
  createModeChangeCallback,
  LORA_CHAIN_NODE_TYPES
} from './mode-change-handler'

const LORA_POOL_WIDGET_MIN_WIDTH = 500
const LORA_POOL_WIDGET_MIN_HEIGHT = 520
const LORA_RANDOMIZER_WIDGET_MIN_WIDTH = 500
const LORA_RANDOMIZER_WIDGET_MIN_HEIGHT = 448
const LORA_RANDOMIZER_WIDGET_MAX_HEIGHT = LORA_RANDOMIZER_WIDGET_MIN_HEIGHT
const LORA_CYCLER_WIDGET_MIN_WIDTH = 380
const LORA_CYCLER_WIDGET_MIN_HEIGHT = 408
const LORA_CYCLER_WIDGET_MAX_HEIGHT = LORA_CYCLER_WIDGET_MIN_HEIGHT
const JSON_DISPLAY_WIDGET_MIN_WIDTH = 300
const JSON_DISPLAY_WIDGET_MIN_HEIGHT = 200
const LORA_INFO_WIDGET_MIN_WIDTH = 300
const LORA_INFO_WIDGET_MIN_HEIGHT = 200
const AUTOCOMPLETE_TEXT_WIDGET_MIN_HEIGHT = 60
const AUTOCOMPLETE_TEXT_WIDGET_MAX_HEIGHT = 100
// Canvas mode: visible gap between the search box and the LoRA list. ComfyUI's
// DOM widget overlay normally leaves 2 * margin (20px) between adjacent DOM
// widgets, which is too loose for this composite pair.
const AUTOCOMPLETE_TEXT_WIDGET_CANVAS_GAP = 8
// Per-modelType min size hints for node initial sizing.
// These are returned from the factory so ComfyUI's _initialMinSize mechanism
// gives the node a sensible default width (and height for prompt/embeddings).
const AUTOCOMPLETE_TEXT_MIN_WIDTH_DEFAULT = 400
const AUTOCOMPLETE_TEXT_MIN_HEIGHT_DEFAULT = 300
const AUTOCOMPLETE_METADATA_VERSION = 1
const LORA_MANAGER_WIDGET_IDS_PROPERTY = '__lm_widget_ids'

/** Bridge to the value the frontend stores for a promoted subgraph input. */
export interface PromotedHostBridge {
  read: () => unknown
  write: (next: unknown) => void
}

interface PromotedHostContextLike {
  subgraphNode: any
  value: { get: () => unknown; set: (next: unknown) => void }
  source?: { node?: any }
}

/**
 * Register a builder for this widget's promoted copy: when the input is wired
 * to a subgraph input, `build` mounts a second editor on the subgraph node,
 * bound to the promoted value instead of the node's own widget state.
 */
function registerPromotedHostBuilder(
  widget: any,
  build: (
    node: any,
    bridge: PromotedHostBridge,
    sourceNode: any
  ) => { widget: any }
) {
  const element = widget?.element
  if (!element) return
  registerPromotedHost(element, (context: PromotedHostContextLike) => {
    const bridge: PromotedHostBridge = {
      read: () => context.value.get(),
      write: (next) => context.value.set(next)
    }
    const hostWidget = build(
      context.subgraphNode,
      bridge,
      context.source?.node ?? null
    ).widget
    if (hostWidget) {
      // Saved promoted values are applied by the frontend after the host was
      // built; let the load-time sweep point the editor at the store.
      hostWidget.__lmSyncFromStore = () => {
        hostWidget.options?.setValue?.(bridge.read())
      }
    }
    return hostWidget
  })
}

// Access LiteGraph global for Vue DOM mode detection (matches AutocompleteTextWidget.vue)
declare const LiteGraph: { vueNodesMode?: boolean } | undefined

// @ts-ignore - ComfyUI external module
import { app } from '../../../scripts/app.js'
// @ts-ignore - ComfyUI external module
import { api } from '../../../scripts/api.js'
// @ts-ignore
import { getPoolConfigFromConnectedNode, getActiveLorasFromNode, updateConnectedTriggerWords, updateDownstreamLoaders, syncTriggerWordsForChain, installTriggerWordConnectionSync } from '../../web/comfyui/utils.js'
// @ts-ignore
import { stripAutocompleteMetadataFromPromptResult } from '../../web/comfyui/autocomplete.js'
// @ts-ignore
import { ensureLmStyles } from '../../web/comfyui/lm_styles_loader.js'
// @ts-ignore
import { registerPromotedHost } from '../../web/comfyui/subgraph_host_promotion.js'

// Strip the autocomplete lastAccepted boundary from exported workflows.
// lastAccepted carries old prompt text (insertedText/textSnapshot) and is
// session-only state; it must not leak into exported JSON (#1093).
// graphToPrompt is shared by workflow export, Export API and queueing.
// Local saves go through the change-tracker snapshot (no graphToPrompt) and
// are intentionally left untouched so cross-session caret continuity is kept.
// Post-processing the resolved result avoids any window/race with
// change-tracker or copy/paste serialization of live state.
// Vue widgets consume the shared --lm-* theme tokens, so the token layer and
// widget stylesheet must be present before the first widget mounts.
ensureLmStyles()

const originalGraphToPrompt = app.graphToPrompt.bind(app)
app.graphToPrompt = async (...args: unknown[]) => {
  const result = await originalGraphToPrompt(...args)
  stripAutocompleteMetadataFromPromptResult(result)
  return result
}

function forwardMiddleMouseToCanvas(container: HTMLElement) {
  if (!container) return

  container.addEventListener('pointerdown', (event) => {
    if (event.button === 1) {
      const canvas = app.canvas
      if (canvas && typeof canvas.processMouseDown === 'function') {
        canvas.processMouseDown(event)
      }
    }
  })

  container.addEventListener('pointermove', (event) => {
    if ((event.buttons & 4) === 4) {
      const canvas = app.canvas
      if (canvas && typeof canvas.processMouseMove === 'function') {
        canvas.processMouseMove(event)
      }
    }
  })

  container.addEventListener('pointerup', (event) => {
    if (event.button === 1) {
      const canvas = app.canvas
      if (canvas && typeof canvas.processMouseUp === 'function') {
        canvas.processMouseUp(event)
      }
    }
  })
}

const vueApps = new Map<number | string, VueApp>()
let autocompleteTextWidgetInstanceId = 0

/** Whether ComfyUI currently renders nodes with the Vue node renderer. */
function isVueNodesMode(): boolean {
  const enabled = app.ui?.settings?.getSettingValue?.('Comfy.VueNodes.Enabled')
  if (typeof enabled === 'boolean') return enabled
  return typeof LiteGraph !== 'undefined' && LiteGraph.vueNodesMode === true
}

/**
 * Tag an LM widget container with the classes that resolve the LM theme
 * tokens (web/comfyui/lm_theme.css).
 *
 * `lm-vue-node` selects the token family the built-in widgets use in that
 * renderer, so an LM widget always matches its neighbours: the canvas
 * widget palette (--comfy-input-bg) in canvas mode, the component node
 * palette (--component-node-widget-background) in Vue node mode.
 */
function applyWidgetThemeClasses(container: HTMLElement): void {
  container.classList.add('lm-widget-root')
  container.classList.toggle('lm-vue-node', isVueNodesMode())
}

// Keep every mounted LM widget in sync when the renderer is switched at
// runtime. One document-level listener for all widgets avoids per-node
// listener bookkeeping (containers are removed together with their node).
document.addEventListener('lora-manager:vue-mode-change', (event) => {
  const isVueNodes = Boolean((event as CustomEvent).detail?.isVueDomMode)
  for (const el of document.querySelectorAll<HTMLElement>('.lm-widget-root')) {
    el.classList.toggle('lm-vue-node', isVueNodes)
  }
})

export function createAutocompleteTextWidgetInstanceId() {
  autocompleteTextWidgetInstanceId += 1
  return autocompleteTextWidgetInstanceId
}

function createLoraPoolWidget(
  node: any,
  hostBridge: PromotedHostBridge | null = null
) {
  const container = document.createElement('div')
  container.id = `lora-pool-widget-${node.id}`
  container.style.width = '100%'
  container.style.height = '100%'
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.overflow = 'hidden'

  applyWidgetThemeClasses(container)
  forwardMiddleMouseToCanvas(container)

  let internalValue: LoraPoolConfig | undefined
  // A promoted host owns no state of its own: its value is the frontend's
  // stored value for the subgraph input.
  const readValue = (): LoraPoolConfig | undefined =>
    hostBridge ? (hostBridge.read() as LoraPoolConfig | undefined) : internalValue
  const writeValue = (v: LoraPoolConfig) => {
    if (hostBridge) {
      hostBridge.write(v)
    } else {
      internalValue = v
    }
  }

  const widget = node.addDOMWidget(
    'pool_config',
    'LORA_POOL_CONFIG',
    container,
    {
      getValue() {
        return readValue()
      },
      setValue(v: LoraPoolConfig) {
        writeValue(v)
      },
      serialize: true,
      // Keep LM DOM widgets out of the right-side Properties Panel: the panel
      // falls back to WidgetLegacy for unknown widget types and writes
      // widget.width onto the real widget, squashing the canvas overlay
      // (ComfyUI_frontend #11574).
      hideInPanel: true,
      // Per dev guide: providing getMinHeight via options allows the system to
      // skip expensive DOM measurements during rendering loop, improving performance
      getMinHeight() {
        return LORA_POOL_WIDGET_MIN_HEIGHT
      }
    }
  )

  const vueApp = createApp(LoraPoolWidget, {
    widget,
    node
  })

  vueApp.use(PrimeVue, {
    unstyled: true,
    ripple: false
  })

  vueApp.mount(container)
  vueApps.set(node.id, vueApp)

  widget.computeLayoutSize = () => {
    const minWidth = LORA_POOL_WIDGET_MIN_WIDTH
    const minHeight = LORA_POOL_WIDGET_MIN_HEIGHT

    return { minHeight, minWidth }
  }

  widget.onRemove = () => {
    const vueApp = vueApps.get(node.id)
    if (vueApp) {
      vueApp.unmount()
      vueApps.delete(node.id)
    }
  }

  return { widget }
}

function createLoraRandomizerWidget(
  node: any,
  hostBridge: PromotedHostBridge | null = null,
  sourceNode: any = null
) {
  const container = document.createElement('div')
  container.id = `lora-randomizer-widget-${node.id}`
  container.style.width = '100%'
  container.style.height = '100%'
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.overflow = 'hidden'

  applyWidgetThemeClasses(container)
  forwardMiddleMouseToCanvas(container)

  // Initialize with default config to avoid sending undefined/empty string to backend
  const defaultConfig: RandomizerConfig = {
    count_mode: 'range',
    count_fixed: 3,
    count_min: 2,
    count_max: 5,
    model_strength_min: 0.0,
    model_strength_max: 1.0,
    use_same_clip_strength: true,
    clip_strength_min: 0.0,
    clip_strength_max: 1.0,
    roll_mode: 'fixed',
    use_recommended_strength: false,
    recommended_strength_scale_min: 0.5,
    recommended_strength_scale_max: 1.0,
  }
  let internalValue: RandomizerConfig = defaultConfig
  // A promoted host owns no state of its own: its value is the frontend's
  // stored value for the subgraph input.
  const readValue = (): RandomizerConfig =>
    hostBridge
      ? ((hostBridge.read() as RandomizerConfig | undefined) ?? defaultConfig)
      : internalValue
  const writeValue = (v: RandomizerConfig) => {
    if (hostBridge) {
      hostBridge.write(v)
    } else {
      internalValue = v
    }
  }

  const widget = node.addDOMWidget(
    'randomizer_config',
    'RANDOMIZER_CONFIG',
    container,
    {
      getValue() {
        return readValue()
      },
      setValue(v: RandomizerConfig) {
        writeValue(v)
      },
      serialize: true,
      hideInPanel: true,
      getMinHeight() {
        return LORA_RANDOMIZER_WIDGET_MIN_HEIGHT
      }
    }
  )

  // Pool config: a promoted pool_config widget on this node wins, then the
  // node's own pool link, then the interior node's link (host mode).
  node.getPoolConfig = () => {
    const connected = getPoolConfigFromConnectedNode(node)
    if (connected) return connected
    const own = node.widgets?.find((w: any) => w.name === 'pool_config')?.value
    if (own) return own
    return sourceNode ? getPoolConfigFromConnectedNode(sourceNode) : null
  }

  // Handle roll event from Vue component
  widget.onRoll = (randomLoras: any[]) => {
    // Find the loras widget shown for this node (the promoted one on a host)
    const lorasWidget =
      node.widgets?.find((w: any) => w.name === 'loras') ??
      sourceNode?.widgets?.find((w: any) => w.name === 'loras')
    if (lorasWidget) {
      lorasWidget.value = randomLoras
    }
  }

  const vueApp = createApp(LoraRandomizerWidget, {
    widget,
    node,
    sourceNode,
    api,
    syncTriggerWords: syncTriggerWordsForChain
  })

  vueApp.use(PrimeVue, {
    unstyled: true,
    ripple: false
  })

  vueApp.mount(container)
  vueApps.set(node.id + 10000, vueApp) // Offset to avoid collision with pool widget

  widget.computeLayoutSize = () => {
    const minWidth = LORA_RANDOMIZER_WIDGET_MIN_WIDTH
    const minHeight = LORA_RANDOMIZER_WIDGET_MIN_HEIGHT
    const maxHeight = LORA_RANDOMIZER_WIDGET_MAX_HEIGHT

    return { minHeight, minWidth, maxHeight }
  }

  widget.onRemove = () => {
    const vueApp = vueApps.get(node.id + 10000)
    if (vueApp) {
      vueApp.unmount()
      vueApps.delete(node.id + 10000)
    }
  }

  return { widget }
}

function createLoraCyclerWidget(
  node: any,
  hostBridge: PromotedHostBridge | null = null,
  sourceNode: any = null
) {
  const container = document.createElement('div')
  container.id = `lora-cycler-widget-${node.id}`
  container.style.width = '100%'
  container.style.height = '100%'
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.overflow = 'hidden'

  applyWidgetThemeClasses(container)
  forwardMiddleMouseToCanvas(container)

  const defaultConfig: CyclerConfig = {
    current_index: 1,
    total_count: 0,
    pool_config_hash: '',
    model_strength: 1.0,
    clip_strength: 1.0,
    use_same_clip_strength: true,
    use_preset_strength: false,
    preset_strength_scale: 1.0,
    sort_by: 'filename',
    current_lora_name: '',
    current_lora_filename: '',
    repeat_count: 1,
    repeat_used: 0,
    is_paused: false,
    include_no_lora: false,
  }
  let internalValue: CyclerConfig | undefined = defaultConfig
  // The node the runtime side effects belong to: the interior node owns the
  // chain links, the host only owns the value.
  const execNode = sourceNode ?? node
  // A promoted host owns no state of its own: its value is the frontend's
  // stored value for the subgraph input.
  const readValue = (): CyclerConfig | undefined =>
    hostBridge
      ? ((hostBridge.read() as CyclerConfig | undefined) ?? defaultConfig)
      : internalValue
  const writeValue = (v: CyclerConfig) => {
    if (hostBridge) {
      hostBridge.write(v)
    } else {
      internalValue = v
    }
  }

  const widget = node.addDOMWidget(
    'cycler_config',
    'CYCLER_CONFIG',
    container,
    {
      getValue() {
        return readValue()
      },
      setValue(v: CyclerConfig) {
        const oldFilename = readValue()?.current_lora_filename
        writeValue(v)
        // Update downstream loaders when the active LoRA filename changes
        if (oldFilename !== v?.current_lora_filename) {
          updateDownstreamLoaders(execNode)
        }
      },
      serialize: true,
      hideInPanel: true,
      getMinHeight() {
        return LORA_CYCLER_WIDGET_MIN_HEIGHT
      }
    }
  )

  // Pool config: a promoted pool_config widget on this node wins, then the
  // node's own pool link, then the interior node's link (host mode).
  node.getPoolConfig = () => {
    const connected = getPoolConfigFromConnectedNode(node)
    if (connected) return connected
    const own = node.widgets?.find((w: any) => w.name === 'pool_config')?.value
    if (own) return own
    return sourceNode ? getPoolConfigFromConnectedNode(sourceNode) : null
  }

  const vueApp = createApp(LoraCyclerWidget, {
    widget,
    node,
    sourceNode,
    api,
    // The widget caches the next LoRA after an execution; push that pick to the
    // downstream TriggerWord Toggle nodes once the display has moved.
    syncTriggerWords: syncTriggerWordsForChain
  })

  vueApp.use(PrimeVue, {
    unstyled: true,
    ripple: false
  })

  vueApp.mount(container)
  vueApps.set(node.id + 30000, vueApp) // Offset to avoid collision with other widgets

  widget.computeLayoutSize = () => {
    const minWidth = LORA_CYCLER_WIDGET_MIN_WIDTH
    const minHeight = LORA_CYCLER_WIDGET_MIN_HEIGHT
    const maxHeight = LORA_CYCLER_WIDGET_MAX_HEIGHT

    return { minHeight, minWidth, maxHeight }
  }

  widget.onRemove = () => {
    const vueApp = vueApps.get(node.id + 30000)
    if (vueApp) {
      vueApp.unmount()
      vueApps.delete(node.id + 30000)
    }
  }

  return { widget }
}

// @ts-ignore
function createJsonDisplayWidget(node) {
  const container = document.createElement('div')
  container.id = `json-display-widget-${node.id}`
  container.style.width = '100%'
  container.style.height = '100%'
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.overflow = 'hidden'

  applyWidgetThemeClasses(container)
  forwardMiddleMouseToCanvas(container)

  let internalValue: Record<string, unknown> | undefined

  let domWidget: any = null

  const widget = node.addDOMWidget(
    'metadata',
    'JSON_DISPLAY',
    container,
    {
      getValue() {
        return internalValue
      },
      setValue(v: Record<string, unknown>) {
        internalValue = v
        if (typeof domWidget?.onSetValue === 'function') {
          domWidget.onSetValue(v)
        }
      },
      serialize: false, // Display-only widget - don't save metadata in workflows
      hideInPanel: true,
      getMinHeight() {
        return JSON_DISPLAY_WIDGET_MIN_HEIGHT
      }
    }
  )

  domWidget = widget

  const vueApp = createApp(JsonDisplayWidget, {
    widget,
    node
  })

  vueApp.use(PrimeVue, {
    unstyled: true,
    ripple: false
  })

  vueApp.mount(container)
  vueApps.set(node.id + 20000, vueApp) // Offset to avoid collision with other widgets

  widget.computeLayoutSize = () => {
    const minWidth = JSON_DISPLAY_WIDGET_MIN_WIDTH
    const minHeight = JSON_DISPLAY_WIDGET_MIN_HEIGHT

    return { minHeight, minWidth }
  }

  widget.onRemove = () => {
    const vueApp = vueApps.get(node.id + 20000)
    if (vueApp) {
      vueApp.unmount()
      vueApps.delete(node.id + 20000)
    }
  }

  return { widget }
}

const widgetInputOptions: Map<string, { placeholder?: string }> = new Map()

function getSerializableWidgetNames(node: any): string[] {
  return (node.widgets || [])
    .filter((widget: any) => widget && widget.serialize !== false)
    .map((widget: any) => widget.name)
}

function createAutocompleteMetadataValue(textWidgetName = 'text') {
  return {
    version: AUTOCOMPLETE_METADATA_VERSION,
    textWidgetName
  }
}

function shouldBypassAutocompleteWidgetMigration(
  node: any,
  widgetValues: unknown[]
): boolean {
  const inputDefs = node?.constructor?.nodeData?.inputs
  if (!inputDefs || !Array.isArray(widgetValues)) {
    return false
  }

  const widgetNames = new Set((node.widgets || []).map((widget: any) => widget?.name))
  const hasAutocompleteMetadataWidget = Array.from(widgetNames).some((name) =>
    typeof name === 'string' && name.startsWith('__lm_autocomplete_meta_')
  )

  if (!hasAutocompleteMetadataWidget) {
    return false
  }

  const originalWidgetsInputs = Object.values(inputDefs).filter((input: any) =>
    widgetNames.has(input.name) || input.forceInput
  )

  const widgetIndexHasForceInput = originalWidgetsInputs.flatMap((input: any) =>
    input.control_after_generate
      ? [!!input.forceInput, false]
      : [!!input.forceInput]
  )

  const result = (
    widgetIndexHasForceInput.some(Boolean) &&
    widgetIndexHasForceInput.length === widgetValues.length
  )

  return result
}

function remapWidgetValuesByName(
  widgetValues: unknown[],
  savedWidgetNames: string[],
  currentWidgetNames: string[]
): unknown[] {
  const valueByName = new Map<string, unknown>()
  savedWidgetNames.forEach((name, index) => {
    if (index < widgetValues.length) {
      valueByName.set(name, widgetValues[index])
    }
  })

  const currentWidgetNameSet = new Set(currentWidgetNames)
  const remappedValues: unknown[] = []
  for (const name of currentWidgetNames) {
    if (valueByName.has(name)) {
      remappedValues.push(valueByName.get(name))
    }
  }

  // Append values for saved widget names that are NOT in the current widget
  // list (e.g. forceInput widgets like "seed" that haven't been converted
  // back to DOM widgets yet at configure time).  Without these, the
  // resulting array may accidentally match the length of ComfyUI's
  // widgetIndexHasForceInput array, causing migrateWidgetsValues to
  // incorrectly filter out the wrong values and drop real widget content.
  for (const name of savedWidgetNames) {
    if (!currentWidgetNameSet.has(name) && valueByName.has(name)) {
      remappedValues.push(valueByName.get(name))
    }
  }

  return remappedValues
}

function injectDefaultAutocompleteMetadataValues(
  widgetValues: unknown[],
  currentWidgetNames: string[]
): unknown[] {
  const repairedValues: unknown[] = []
  let legacyValueIndex = 0

  for (const widgetName of currentWidgetNames) {
    if (widgetName.startsWith('__lm_autocomplete_meta_')) {
      const textWidgetName = widgetName.replace('__lm_autocomplete_meta_', '') || 'text'
      repairedValues.push(createAutocompleteMetadataValue(textWidgetName))
      continue
    }

    if (legacyValueIndex < widgetValues.length) {
      repairedValues.push(widgetValues[legacyValueIndex])
      legacyValueIndex++
    }
  }

  return repairedValues
}

function normalizeAutocompleteWidgetValues(node: any, info: any) {
  if (!info || !Array.isArray(info.widgets_values)) {
    return
  }

  const currentWidgetNames = getSerializableWidgetNames(node)

  if (currentWidgetNames.length === 0) {
    return
  }

  const savedWidgetNames = info.properties?.[LORA_MANAGER_WIDGET_IDS_PROPERTY]

  if (Array.isArray(savedWidgetNames) && savedWidgetNames.length > 0) {
    const remappedValues = remapWidgetValuesByName(
      info.widgets_values,
      savedWidgetNames,
      currentWidgetNames
    )
    info.widgets_values = remappedValues
    return
  }

  const metadataWidgetCount = currentWidgetNames.filter((name) =>
    name.startsWith('__lm_autocomplete_meta_')
  ).length

  if (
    metadataWidgetCount > 0 &&
    info.widgets_values.length === currentWidgetNames.length - metadataWidgetCount
  ) {
    const repairedValues = injectDefaultAutocompleteMetadataValues(
      info.widgets_values,
      currentWidgetNames
    )
    info.widgets_values = repairedValues
  }
}

function applyAutocompleteTextLayoutFix(
  widget: any,
  _container: HTMLElement | undefined,
  isVueMode: boolean
): void {
  // In Vue rendering mode the WidgetDOM wrapper handles sizing, so we only
  // provide a fixed computeSize hint and leave the container unconstrained.
  // In canvas mode LiteGraph lays DOM widgets out from
  // computeLayoutSize()/computeSize(), and the DOM overlay renders the
  // element at (computedHeight - 2 * margin).  Adjacent widgets therefore
  // normally get a 2 * margin (20px) gap; the search box and the LoRA list
  // are one composite, so reserve only the tighter canvas gap instead:
  // allocate elementHeight + gap (68px).  The element keeps its 60px
  // min-height, so it overflows the 48px wrapper into its bottom margin and
  // leaves exactly the requested, constant gap to the LoRA list.  Neither
  // path sets a hard max-height, so the textarea can still grow freely in
  // app mode where [&_textarea]:resize-y applies.
  if (isVueMode) {
    ;(widget as any).computeLayoutSize = undefined
    widget.computeSize = (width?: number) =>
      [width ?? 200, AUTOCOMPLETE_TEXT_WIDGET_MAX_HEIGHT - 4]
  } else {
    // computeLayoutSize() lives on DOMWidgetImpl.prototype, so `delete`
    // cannot remove it: shadow it with an own property instead.
    const layoutHeight =
      AUTOCOMPLETE_TEXT_WIDGET_MIN_HEIGHT + AUTOCOMPLETE_TEXT_WIDGET_CANVAS_GAP
    ;(widget as any).computeLayoutSize = undefined
    // _arrangeWidgets() adds 4px to each computeSize() height.
    widget.computeSize = (width?: number) => [width ?? 200, layoutHeight - 4]
  }
}

// Listen for Vue DOM mode setting changes and dispatch custom event
const initVueDomModeListener = () => {
  if (app.ui?.settings?.addEventListener) {
    app.ui.settings.addEventListener('Comfy.VueNodes.Enabled.change', () => {
      // Use requestAnimationFrame to ensure the setting value has been updated
      // before we read it (the event may fire before internal state updates)
      requestAnimationFrame(() => {
        const isVueDomMode = app.ui?.settings?.getSettingValue?.('Comfy.VueNodes.Enabled') ?? false

        if (app.graph?.nodes) {
          for (const node of app.graph.nodes) {
            const textWidget = node.widgets?.find(
              (w: any) => w.type === 'AUTOCOMPLETE_TEXT_LORAS'
            )
            if (!textWidget) continue
            const container = (textWidget as any).element as HTMLElement | undefined
            applyAutocompleteTextLayoutFix(textWidget, container, isVueDomMode)
          }
        }

        requestAnimationFrame(() => {
          for (const nodeEl of document.querySelectorAll('[data-node-id]')) {
            const grid = nodeEl.querySelector('[data-testid="node-widgets"]') as HTMLElement | null
            if (!grid) continue
            const nodeId = nodeEl.getAttribute('data-node-id')
            const node = app.graph?.getNodeById(nodeId as any)
            if (!node) continue
            const rows: string[] = []
            let needsFix = false
            for (const w of node.widgets ?? []) {
              if (w.type === 'LORA_MANAGER_AUTOCOMPLETE_METADATA') {
                rows.push('min-content')
              } else if (w.name === 'loras') {
                rows.push('auto')
              } else if (w.name === 'text' && w.type === 'AUTOCOMPLETE_TEXT_LORAS') {
                rows.push(isVueDomMode ? 'min-content' : 'auto')
                needsFix = true
              } else {
                rows.push('auto')
              }
            }
            if (needsFix) {
              grid.style.gridTemplateRows = rows.join(' ')
            }
          }
        })

        app.canvas?.setDirty(true, true)

        document.dispatchEvent(new CustomEvent('lora-manager:vue-mode-change', {
          detail: { isVueDomMode }
        }))
      })
    })
  }
}

// Initialize listener when app is ready
if (app.ui?.settings) {
  initVueDomModeListener()
} else {
  // Defer until app is ready
  const checkAppReady = setInterval(() => {
    if (app.ui?.settings) {
      initVueDomModeListener()
      clearInterval(checkAppReady)
    }
  }, 100)
}

// @ts-ignore
function createLoraInfoWidget(node: any) {
  const container = document.createElement('div')
  container.id = `lora-info-widget-${node.id}`
  container.style.width = '100%'
  container.style.height = '100%'
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.overflow = 'hidden'

  applyWidgetThemeClasses(container)
  forwardMiddleMouseToCanvas(container)

  let internalValue: { name?: string; notes?: string; filePath?: string; activeTab?: string } | undefined

  let domWidget: any = null

  const widget = node.addDOMWidget(
    'lora_info_display',
    'LORA_INFO_DISPLAY',
    container,
    {
      getValue() {
        return internalValue
      },
      setValue(v: { name?: string; notes?: string; filePath?: string; activeTab?: string }) {
        internalValue = v
        if (typeof domWidget?.onSetValue === 'function') {
          domWidget.onSetValue(v)
        }
      },
      serialize: true,
      hideInPanel: true,
      getMinHeight() {
        return LORA_INFO_WIDGET_MIN_HEIGHT
      }
    }
  )

  domWidget = widget

  const vueApp = createApp(LoraInfoWidget, {
    widget,
    node,
    api,
    app,
    isVueMode: typeof LiteGraph !== 'undefined' && LiteGraph.vueNodesMode,
  })

  vueApp.use(PrimeVue, {
    unstyled: true,
    ripple: false
  })

  vueApp.mount(container)
  vueApps.set(node.id + 40000, vueApp) // Offset to avoid collision

  widget.computeLayoutSize = () => {
    const minWidth = LORA_INFO_WIDGET_MIN_WIDTH
    const minHeight = LORA_INFO_WIDGET_MIN_HEIGHT

    return { minHeight, minWidth }
  }

  widget.onRemove = () => {
    const vueApp = vueApps.get(node.id + 40000)
    if (vueApp) {
      vueApp.unmount()
      vueApps.delete(node.id + 40000)
    }
  }

  return { widget }
}

// Factory function for creating autocomplete text widgets
function createAutocompleteTextWidgetFactory(
  node: any,
  widgetName: string,
  modelType: 'loras' | 'prompt',
  inputOptions: { placeholder?: string } = {},
  hostBridge: PromotedHostBridge | null = null,
  sourceNode: any = null
) {
  const metadataWidgetName = `__lm_autocomplete_meta_${widgetName}`

  let container: HTMLElement | null = null

  // A promoted host builds a second, independent editor on a subgraph node, so
  // it must never adopt a container left over from another mount.
  if (!hostBridge) {
    const existingContainers = document.querySelectorAll<HTMLElement>(
      '[id^="autocomplete-text-widget-"]'
    )
    for (const el of existingContainers) {
      if (el.children.length === 0) {
        container = el
        break
      }
    }
  }

  if (!container) {
    const instanceId = String(createAutocompleteTextWidgetInstanceId())
    container = document.createElement('div')
    container.id = `autocomplete-text-widget-${instanceId}`
    container.style.width = '100%'
    container.style.height = '100%'
    container.style.display = 'flex'
    container.style.flexDirection = 'column'
    container.style.overflow = 'hidden'
    applyWidgetThemeClasses(container)
    forwardMiddleMouseToCanvas(container)
  }

  // Store textarea reference on the container element so cloned widgets can access it
  // This is necessary because when widgets are promoted to subgraph nodes,
  // the cloned widget shares the same element but needs access to inputEl
  const widgetElementRef = { inputEl: undefined as HTMLTextAreaElement | undefined }
  ;(container as any).__widgetInputEl = widgetElementRef

  // The hidden metadata widget only exists to carry serialization state for a
  // node's own text widget; a promoted host stores its value in the frontend's
  // widget store instead.
  let metadataWidget: any = null
  if (!hostBridge) {
    metadataWidget = node.addWidget('text', metadataWidgetName, {
      version: AUTOCOMPLETE_METADATA_VERSION,
      textWidgetName: widgetName
    })
    metadataWidget.value = createAutocompleteMetadataValue(widgetName)
    metadataWidget.type = 'LORA_MANAGER_AUTOCOMPLETE_METADATA'
    metadataWidget.hidden = true
    metadataWidget.computeSize = () => [0, -4]
    metadataWidget.serializeValue = () => metadataWidget.value
  }

  // The frontend can read the value while registering the widget, which
  // happens before `const widget` is initialized; keep a mutable reference so
  // the accessors never touch the binding during its temporal dead zone.
  let domWidget: any = null

  const widget = node.addDOMWidget(
    widgetName,
    `AUTOCOMPLETE_TEXT_${modelType.toUpperCase()}`,
    container,
    {
      getValue() {
        // A promoted host's value is the store's, not the textarea's: the
        // textarea is empty until the Vue component mounts, and reading it
        // first would hand the frontend "" while the input is being seeded
        // from the interior widget (and the component would then write that
        // empty value straight back).
        if (hostBridge) return String(hostBridge.read() ?? '')
        // Access inputEl from widget or from the shared element reference
        const inputEl = domWidget?.inputEl ?? (container as any).__widgetInputEl?.inputEl
        if (inputEl) return inputEl.value
        return ''
      },
      setValue(v: string) {
        // Access inputEl from widget or from the shared element reference
        const inputEl = domWidget?.inputEl ?? (container as any).__widgetInputEl?.inputEl
        if (inputEl) {
          inputEl.value = v ?? ''
          // Notify Vue component of value change via custom event
          inputEl.dispatchEvent(new CustomEvent('lora-manager:autocomplete-value-changed', {
            detail: { value: v ?? '' }
          }))
        } else if (domWidget) {
          ;(domWidget as any)._pendingValue = v ?? ''
        }
        // A promoted host owns no state of its own: its value is the value the
        // frontend stored for the subgraph input.
        hostBridge?.write(v ?? '')
        // Also call onSetValue if defined (for Vue component integration)
        if (typeof domWidget?.onSetValue === 'function') {
          domWidget.onSetValue(v ?? '')
        }
      },
      serialize: true,
      hideInPanel: true,
      getMinHeight() {
        return AUTOCOMPLETE_TEXT_WIDGET_MIN_HEIGHT
      },
      ...(modelType === 'loras' && {
        getMaxHeight() {
          return AUTOCOMPLETE_TEXT_WIDGET_MAX_HEIGHT
        }
      })
    }
  )
  domWidget = widget
  widget.metadataWidget = metadataWidget
  if (hostBridge) {
    // The node's own text callback (set by the loader) merges the typed LoRA
    // syntax into its loras widget. On a host the loader's callback still
    // points at the interior widgets, whose promoted value is link-fed, so the
    // merge has to target the widget shown for this host instead.
    widget.callback = (value: string) => {
      // The host LoRA list writes this text back when the list changes; stop
      // there so the text -> list merge cannot bounce.
      if (node.__lmPromotedWidgetSync) return
      // The Vue component reports every edit through the widget callback; on a
      // host that is what writes the promoted value.
      hostBridge.write(value)
      mergeTextIntoVisibleLoras(node, sourceNode, value)
    }
    widget.__lmSyncFromStore = () => {
      widget.options?.setValue?.(hostBridge.read())
    }
  }

  // Get spellcheck setting from ComfyUI settings (default: false)
  const spellcheck = app.ui?.settings?.getSettingValue?.('Comfy.TextareaWidget.Spellcheck') ?? false

  const maxHeight = modelType === 'loras' ? AUTOCOMPLETE_TEXT_WIDGET_MAX_HEIGHT : undefined

  // The vanilla autocomplete edits `options.node.lorasWidget`. On a host that
  // must be the promoted copy on the subgraph node, not the interior widget
  // whose value the link feeds; the getter resolves it lazily so a later
  // promotion is still picked up.
  const autocompleteNode = hostBridge
    ? {
        id: node.id,
        get lorasWidget() {
          return findVisibleLorasWidget(node, sourceNode)
        }
      }
    : node

  const vueApp = createApp(AutocompleteTextWidget, {
    widget,
    node: autocompleteNode,
    modelType,
    placeholder: inputOptions.placeholder || widgetName,
    showPreview: true,
    spellcheck,
    maxHeight
  })

  vueApp.use(PrimeVue, {
    unstyled: true,
    ripple: false
  })

  vueApp.mount(container)
  const appKey = container.id
  vueApps.set(appKey, vueApp)

  if (maxHeight) {
    container.style.minHeight = `${AUTOCOMPLETE_TEXT_WIDGET_MIN_HEIGHT}px`
  }

  if (modelType === 'loras') {
    applyAutocompleteTextLayoutFix(
      widget,
      container,
      typeof LiteGraph !== 'undefined' && LiteGraph.vueNodesMode === true
    )
  }

  const vueCleanup = createVueWidgetCleanup(vueApp, () => {
    vueApps.delete(appKey)
  })

  widget.onRemove = () => {
    vueCleanup()
  }

  // Return minWidth/minHeight hints so ComfyUI's _initialMinSize mechanism
  // sets a sensible initial node width (and height for prompt/embeddings).
  // loras modelType retains its existing height constraints (getMaxHeight: 100).
  const minWidth = AUTOCOMPLETE_TEXT_MIN_WIDTH_DEFAULT
  const minHeight = modelType === 'loras' ? undefined : AUTOCOMPLETE_TEXT_MIN_HEIGHT_DEFAULT

  return { widget, minWidth, minHeight }
}

app.registerExtension({
  name: 'LoraManager.VueWidgets',

    getCustomWidgets() {
    return {
      // @ts-ignore
      LORA_POOL_CONFIG(node) {
        const result = createLoraPoolWidget(node)
        registerPromotedHostBuilder(result.widget, (hostNode, bridge) =>
          createLoraPoolWidget(hostNode, bridge)
        )
        return result
      },
      // @ts-ignore
      RANDOMIZER_CONFIG(node) {
        const result = createLoraRandomizerWidget(node)
        registerPromotedHostBuilder(
          result.widget,
          (hostNode, bridge, sourceNode) =>
            createLoraRandomizerWidget(hostNode, bridge, sourceNode)
        )
        return result
      },
      // @ts-ignore
      CYCLER_CONFIG(node) {
        const result = createLoraCyclerWidget(node)
        registerPromotedHostBuilder(
          result.widget,
          (hostNode, bridge, sourceNode) =>
            createLoraCyclerWidget(hostNode, bridge, sourceNode)
        )
        return result
      },
      // Autocomplete text widget for LoRAs (used by Lora Loader, Lora Stacker, WanVideo Lora Select)
      // @ts-ignore
      AUTOCOMPLETE_TEXT_LORAS(node) {
        const options = widgetInputOptions.get(`${node.comfyClass}:text`) || {}
        const result = createAutocompleteTextWidgetFactory(node, 'text', 'loras', options)
        registerPromotedHostBuilder(result.widget, (hostNode, bridge, sourceNode) =>
          createAutocompleteTextWidgetFactory(hostNode, 'text', 'loras', options, bridge, sourceNode)
        )
        return result
      },
      // Autocomplete text widget for prompt (used by Prompt and Text nodes)
      // @ts-ignore
      AUTOCOMPLETE_TEXT_PROMPT(node) {
        const options = widgetInputOptions.get(`${node.comfyClass}:text`) || {}
        const result = createAutocompleteTextWidgetFactory(node, 'text', 'prompt', options)
        registerPromotedHostBuilder(result.widget, (hostNode, bridge, sourceNode) =>
          createAutocompleteTextWidgetFactory(hostNode, 'text', 'prompt', options, bridge, sourceNode)
        )
        return result
      },
    }
  },

  // Add display-only widget to Debug Metadata node
  // Register mode change handlers for LoRA provider nodes
  // Extract and store input options for autocomplete widgets
  // @ts-ignore
  async beforeRegisterNodeDef(nodeType, nodeData) {
    const comfyClass = nodeType.comfyClass
    const inputs = { ...nodeData.input?.required, ...nodeData.input?.optional }
    let hasAutocompleteWidget = false

    // Extract and store input options for autocomplete widgets
    for (const [inputName, inputDef] of Object.entries(inputs)) {
      // @ts-ignore
      if (Array.isArray(inputDef) && typeof inputDef[0] === 'string' && inputDef[0].startsWith('AUTOCOMPLETE_TEXT_')) {
        // @ts-ignore
        const options = inputDef[1] || {}
        widgetInputOptions.set(`${nodeData.name}:${inputName}`, options)
        hasAutocompleteWidget = true
      }
    }

    if (hasAutocompleteWidget) {
      const originalOnSerialize = nodeType.prototype.onSerialize
      const originalConfigure = nodeType.prototype.configure

      nodeType.prototype.onSerialize = function (serialized: any) {
        originalOnSerialize?.apply(this, arguments)

        serialized.properties = serialized.properties || {}
        const widgetIds = getSerializableWidgetNames(this)
        serialized.properties[LORA_MANAGER_WIDGET_IDS_PROPERTY] = widgetIds
      }

      nodeType.prototype.configure = function (info: any) {
        normalizeAutocompleteWidgetValues(this, info)

        const bypassResult = shouldBypassAutocompleteWidgetMigration(this, info?.widgets_values ?? [])

        if (bypassResult) {
          info.widgets_values = [...(info.widgets_values ?? []), null]
        }

        return originalConfigure?.apply(this, arguments)
      }
    }

    // Register mode change handlers for LORA_STACK chain nodes
    if (LORA_CHAIN_NODE_TYPES.includes(comfyClass)) {
      installTriggerWordConnectionSync(nodeType);

      const originalOnNodeCreated = nodeType.prototype.onNodeCreated

      nodeType.prototype.onNodeCreated = function () {
        originalOnNodeCreated?.apply(this, arguments)

        // Create node-specific callback for Lora Stacker (updates direct trigger toggles)
        const nodeSpecificCallback = comfyClass === "Lora Stacker (LoraManager)"
          ? (activeLoraNames: Set<string>) => updateConnectedTriggerWords(this, activeLoraNames)
          : undefined

        // Create and set up the mode change handler
        const onModeChange = createModeChangeCallback(this, updateDownstreamLoaders, nodeSpecificCallback)
        setupModeChangeHandler(this, onModeChange)
      }
    }

    // Add the JSON display widget to Debug Metadata node
    if (nodeData.name === 'Debug Metadata (LoraManager)') {
      const onNodeCreated = nodeType.prototype.onNodeCreated

      nodeType.prototype.onNodeCreated = function () {
        onNodeCreated?.apply(this, [])

        // Add the JSON display widget
        createJsonDisplayWidget(this)
      }
    }

    // Add the Lora Info display widget
    if (nodeData.name === 'Lora Info (LoraManager)') {
      const onNodeCreated = nodeType.prototype.onNodeCreated

      nodeType.prototype.onNodeCreated = function () {
        onNodeCreated?.apply(this, [])

        // Create the lora info display widget
        createLoraInfoWidget(this)
      }
    }
  }
})
