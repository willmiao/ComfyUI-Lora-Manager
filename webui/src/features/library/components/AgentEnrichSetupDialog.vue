<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ExternalLink, WandSparkles, X } from '@lucide/vue'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    open: boolean
    busy?: boolean
    recheckFailed?: boolean
  }>(),
  { busy: false, recheckFailed: false },
)

const emit = defineEmits<{
  close: []
  'open-settings': []
  recheck: []
}>()

const dialogEl = ref<HTMLElement | null>(null)
const primaryBtnEl = ref<HTMLButtonElement | null>(null)
let returnFocus: HTMLElement | null = null

const FOCUSABLE_SELECTOR = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled])'

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    if (props.busy) return
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const items = Array.from(dialogEl.value?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) || []).filter(
    (el) => el.getClientRects().length > 0,
  )
  if (!items.length) return
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (active === first || !dialogEl.value?.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !dialogEl.value?.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open && !wasOpen) {
      returnFocus = document.activeElement as HTMLElement | null
      void nextTick(() => primaryBtnEl.value?.focus())
    } else if (!open && wasOpen && returnFocus) {
      returnFocus.focus?.()
      returnFocus = null
    }
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[170] grid place-items-center bg-[var(--lm-overlay)] p-4"
      data-testid="agent-setup-backdrop"
      @pointerdown.self="!busy && emit('close')"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.agentEnrich.setupTitle', {}, 'Set up AI Provider for AI enrichment')"
        class="w-full max-w-[520px] overflow-hidden rounded-[14px] border border-line-strong bg-surface text-ink shadow-[var(--lm-shadow)]"
        data-testid="agent-setup-dialog"
        @click.stop
      >
        <header class="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div class="flex items-center gap-3">
            <span class="grid size-9 place-items-center rounded-lg bg-accent-soft text-accent">
              <WandSparkles :size="18" :stroke-width="1.8" aria-hidden="true" />
            </span>
            <h2 class="m-0 lm-t-h2 font-semibold text-ink-strong">
              {{ t('webui.agentEnrich.setupTitle', {}, 'Set up AI Provider for AI enrichment') }}
            </h2>
          </div>
          <button
            type="button"
            class="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {}, 'Close')"
            data-testid="agent-setup-close"
            @click="emit('close')"
          >
            <X :size="16" />
          </button>
        </header>

        <div class="space-y-3 px-5 py-4">
          <p class="m-0 lm-t-base text-ink">
            {{ t('toast.agent.llmNotConfigured', {}, 'AI provider not configured. Enable it in Settings → AI Provider.') }}
          </p>
          <p class="m-0 lm-t-sm leading-relaxed text-ink-soft">
            {{ t('webui.agentEnrich.setupHelp', {}, 'Configure your LLM provider, model and API key. After saving, return to this tab and click Check again & run.') }}
          </p>
          <p
            v-if="recheckFailed"
            class="m-0 rounded-lg border border-line bg-surface-3 px-3 py-2 lm-t-xs text-ink"
            data-testid="agent-setup-recheck-failed"
          >
            {{ t('toast.agent.llmNotConfigured', {}, 'AI provider not configured. Enable it in Settings → AI Provider.') }}
          </p>
        </div>

        <footer class="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3.5">
          <button
            type="button"
            class="h-[34px] rounded-lg border border-line-strong px-3 lm-t-sm text-ink-soft transition-colors hover:bg-hover disabled:opacity-50"
            :disabled="busy"
            data-testid="agent-setup-cancel"
            @click="emit('close')"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>
          <button
            type="button"
            class="h-[34px] rounded-lg border border-line-strong px-3 lm-t-sm font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50"
            :disabled="busy"
            data-testid="agent-setup-recheck"
            @click="emit('recheck')"
          >
            {{ busy ? t('webui.settings.saving', {}, 'Checking…') : t('webui.agentEnrich.checkAgain', {}, 'Check again & run') }}
          </button>
          <button
            ref="primaryBtnEl"
            type="button"
            class="inline-flex h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90"
            data-testid="agent-setup-open-settings"
            @click="emit('open-settings')"
          >
            <span>{{ t('webui.agentEnrich.openSettings', {}, 'Open AI Provider settings') }}</span>
            <ExternalLink :size="13" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
