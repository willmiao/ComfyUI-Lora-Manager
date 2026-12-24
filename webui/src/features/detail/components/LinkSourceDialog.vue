<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { TriangleAlert, X } from '@lucide/vue'
import { t } from '@/i18n'
import { fetchModelSources, type ModelSourceInfo } from '@/api/lora'
import {
  FALLBACK_MODEL_SOURCES,
  detectLinkPreview,
  parseLinkInput,
  type LinkInputResult,
} from '../linkSource'

/**
 * Link / relink dialog (canvas board 21).
 *
 * Pure client-side URL parsing via `parseLinkInput`. Valid submissions are
 * handed to the parent (`relinkModelCivitai` or `setModelSourceUrl`); the dialog
 * stays open until the parent closes it on API success.
 */

const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const props = withDefaults(
  defineProps<{
    open: boolean
    mode?: 'civitai' | 'source'
    busy?: boolean
    serverError?: string
    modelName?: string
  }>(),
  {
    mode: 'civitai',
    busy: false,
    serverError: '',
    modelName: '',
  },
)

const emit = defineEmits<{
  submit: [result: LinkInputResult]
  close: []
}>()

const dialogEl = ref<HTMLElement | null>(null)
const urlInputEl = ref<HTMLInputElement | null>(null)
const urlDraft = ref('')
const errorMsg = ref('')
const sources = ref<ModelSourceInfo[]>(FALLBACK_MODEL_SOURCES)
let sourcesRequestId = 0
let previousFocus: HTMLElement | null = null
let previousFocusVisible = false

const titleText = computed(() =>
  props.mode === 'civitai'
    ? t('webui.detail.linkCivitaiTitle', {}, 'Link to CivitAI / CivArchive')
    : t('loras.contextMenu.linkModelSource', {}, 'Link to Model Source'),
)

const placeholderText = computed(() =>
  props.mode === 'civitai' ? 'https://civitai.com/models/12345' : 'https://huggingface.co/owner/repo',
)

const submitText = computed(() => {
  if (props.busy) return t('webui.library.confirmWorking', {}, 'Working…')
  return props.mode === 'civitai'
    ? t('webui.detail.relinkModelSubmit', {}, 'Re-link model')
    : t('webui.detail.linkSourceSubmit', {}, 'Link source')
})

const preview = computed(() => detectLinkPreview(props.mode, urlDraft.value, sources.value))

const displayError = computed(() => {
  if (props.serverError) return props.serverError
  if (errorMsg.value) return errorMsg.value
  if (urlDraft.value.trim() && !preview.value.valid) {
    return t(preview.value.errorKey || '', preview.value.errorParams, preview.value.errorFallback || 'Enter a valid URL')
  }
  return ''
})

const parsedPreviewText = computed(() => {
  if (!urlDraft.value.trim() || !preview.value.valid) return ''
  if (preview.value.kind === 'relink') {
    const base = `✓ Parsed · model_id ${preview.value.modelId ?? ''}`
    return preview.value.versionId ? `${base} · version ${preview.value.versionId}` : base
  }
  return `✓ Parsed · ${preview.value.label || ''}`
})

const detectedProvider = computed(() => {
  if (props.mode !== 'source' || !preview.value.platform) return null
  return (
    sources.value.find((s) => s.platform === preview.value.platform) ||
    FALLBACK_MODEL_SOURCES.find((s) => s.platform === preview.value.platform) ||
    null
  )
})

const showEnrichmentNote = computed(
  () => detectedProvider.value !== null && detectedProvider.value.supports_enrichment === false,
)

async function loadModelSources(): Promise<void> {
  const requestId = ++sourcesRequestId
  try {
    const list = await fetchModelSources()
    if (requestId !== sourcesRequestId) return
    if (Array.isArray(list) && list.length) sources.value = list
  } catch {
    // Keep FALLBACK_MODEL_SOURCES so chips and client validation stay usable offline.
  }
}

function onSubmit(): void {
  if (props.busy) return
  const parsed = parseLinkInput(props.mode, urlDraft.value, sources.value)
  if (!parsed.ok) {
    errorMsg.value = parsed.error
    return
  }
  errorMsg.value = ''
  emit('submit', parsed)
}

function requestClose(): void {
  if (props.busy) return
  emit('close')
}

function onUrlInput(): void {
  errorMsg.value = ''
}

function onOverlayClick(): void {
  requestClose()
}

function restoreFocus(): void {
  const target = previousFocus
  const visible = previousFocusVisible
  previousFocus = null
  previousFocusVisible = false
  if (target && target.isConnected) target.focus({ preventScroll: true, focusVisible: visible })
}

function trapFocus(event: KeyboardEvent): void {
  const root = dialogEl.value
  if (!root) return
  const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => !element.hasAttribute('disabled') && element.getAttribute('aria-hidden') !== 'true',
  )
  if (!items.length) {
    event.preventDefault()
    root.focus({ preventScroll: true })
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  if (!first || !last) return
  const active = document.activeElement
  if (event.shiftKey) {
    if (active === first || !root.contains(active)) {
      event.preventDefault()
      last.focus({ preventScroll: true })
    }
  } else if (active === last || !root.contains(active)) {
    event.preventDefault()
    first.focus({ preventScroll: true })
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    requestClose()
    return
  }
  if (event.key === 'Tab') trapFocus(event)
}

watch(
  () => [props.open, props.mode] as const,
  (current, previous) => {
    const isOpen = current[0]
    const wasOpen = previous ? previous[0] : false
    if (isOpen) {
      if (!wasOpen && typeof document !== 'undefined') {
        previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
        previousFocusVisible = Boolean(previousFocus?.matches(':focus-visible'))
      }
      urlDraft.value = ''
      errorMsg.value = ''
      if (current[1] === 'source') void loadModelSources()
      void nextTick(() => {
        if (props.open) urlInputEl.value?.focus({ preventScroll: true })
      })
    } else if (wasOpen) {
      restoreFocus()
    }
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  restoreFocus()
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      data-testid="link-source-overlay"
      class="fixed inset-0 z-[110] flex items-center justify-center bg-[rgba(4,6,9,0.68)] p-4 backdrop-blur-[3px]"
      @click.self="onOverlayClick"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-source-dialog-title"
        data-testid="link-source-dialog"
        tabindex="-1"
        class="w-full max-w-[480px] rounded-2xl border border-line-strong bg-surface text-ink shadow-[0_32px_90px_rgba(0,0,0,0.55)]"
        @click.stop
        @pointerdown.stop
      >
        <div class="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
          <div class="min-w-0">
            <p class="font-mono lm-t-micro uppercase tracking-[0.12em] text-accent">
              {{ mode === 'civitai' ? 'CIVITAI / CIVARCHIVE' : 'MODEL SOURCE' }}
            </p>
            <h2 id="link-source-dialog-title" class="mt-1 lm-t-h2 font-semibold text-ink">
              {{ titleText }}
            </h2>
            <p v-if="modelName" class="mt-0.5 truncate lm-t-meta text-subtle">{{ modelName }}</p>
          </div>
          <button
            type="button"
            data-testid="link-source-close"
            :disabled="busy"
            :aria-label="t('webui.detail.linkSourceClose', {}, 'Close link dialog')"
            class="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-soft hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            @click="requestClose"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>

        <div class="space-y-3 px-5 py-4">
          <div
            v-if="mode === 'civitai'"
            data-testid="link-relink-warning"
            class="flex items-start gap-2.5 rounded-[10px] border border-amber/40 bg-amber/10 px-3 py-2.5 text-xs leading-relaxed text-ink"
          >
            <TriangleAlert class="mt-0.5 size-4 shrink-0 text-amber" aria-hidden="true" />
            <div class="min-w-0">
              <p class="font-semibold text-amber">
                {{
                  t(
                    'webui.detail.relinkWarning',
                    {},
                    'Overwrites CivitAI metadata and may change hash',
                  )
                }}
              </p>
              <p class="mt-1 text-ink-soft">
                {{ t('modals.relinkCivitai.warningText', {}, 'This is a potentially destructive operation. Re-linking will:') }}
              </p>
              <ul class="mt-1 list-disc space-y-0.5 pl-4 text-ink-soft">
                <li>{{ t('modals.relinkCivitai.warningList.overrideMetadata', {}, 'Override existing metadata') }}</li>
                <li>{{ t('modals.relinkCivitai.warningList.modifyHash', {}, 'Potentially modify the model hash') }}</li>
                <li>
                  {{
                    t(
                      'webui.detail.relinkWarningTriggersTags',
                      {},
                      'Overwrite trigger words and tags with values from the new source',
                    )
                  }}
                </li>
                <li>
                  {{
                    t(
                      'modals.relinkCivitai.warningList.unintendedConsequences',
                      {},
                      'May have other unintended consequences',
                    )
                  }}
                </li>
              </ul>
            </div>
          </div>

          <div v-if="mode === 'source'">
            <p class="lm-t-meta text-muted">
              {{ t('webui.detail.linkSupportedProviders', {}, 'Supported providers') }}
            </p>
            <div class="mt-1.5 flex flex-wrap gap-1.5" data-testid="link-source-chips">
              <span
                v-for="s in sources"
                :key="s.platform"
                class="rounded-[6px] border px-2 py-0.5 text-xs font-medium transition-colors"
                :class="
                  preview.platform === s.platform
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-surface-2 text-ink-soft'
                "
                data-testid="link-source-chip"
                :data-platform="s.platform"
              >{{ s.label }}</span>
            </div>
          </div>

          <div>
            <label for="link-source-url-input" class="block lm-t-xs font-medium text-ink-soft">
              {{ mode === 'civitai' ? t('webui.detail.linkUrlCivitaiLabel', {}, 'Model page URL') : t('webui.detail.linkUrlSourceLabel', {}, 'Source URL') }}
            </label>
            <input
              id="link-source-url-input"
              ref="urlInputEl"
              v-model="urlDraft"
              type="url"
              data-testid="link-source-url-input"
              :placeholder="placeholderText"
              class="mt-1.5 w-full rounded-[8px] border border-line-strong bg-ground px-3 py-2 font-mono lm-t-xs text-ink placeholder:font-sans placeholder:text-subtle/70 focus:border-accent focus:outline-none"
              @input="onUrlInput"
              @keydown.enter.prevent="onSubmit"
            />
          </div>

          <p
            v-if="parsedPreviewText"
            data-testid="link-source-parsed"
            class="font-mono text-xs text-success"
          >
            {{ parsedPreviewText }}
          </p>

          <p
            v-if="displayError"
            data-testid="link-source-error"
            role="alert"
            class="rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {{ displayError }}
          </p>

          <p
            v-if="showEnrichmentNote"
            data-testid="link-source-enrich-note"
            class="lm-t-meta text-muted"
          >
            {{
              t(
                'webui.detail.linkNoAiEnrichment',
                { label: detectedProvider?.label || '' },
                `${detectedProvider?.label || 'This provider'} links are saved without AI metadata enrichment.`,
              )
            }}
          </p>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
          <button
            type="button"
            data-testid="link-source-cancel"
            :disabled="busy"
            class="h-9 rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            @click="requestClose"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>
          <button
            type="button"
            data-testid="link-source-submit"
            :disabled="busy || !urlDraft.trim() || !preview.valid"
            class="h-9 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            @click="onSubmit"
          >
            {{ submitText }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
