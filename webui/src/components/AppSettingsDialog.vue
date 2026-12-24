<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ExternalLink, LifeBuoy, RefreshCw, Settings as SettingsIcon, Stethoscope, X } from '@lucide/vue'
import { t } from '@/i18n'
import { saveAppSettings } from '@/api/lora'
import { runtime } from '@/runtime/adapter'
import { assignLocation } from '@/lib/navigation'
import { useUiStore } from '@/stores/ui'

type UiMode = 'next' | 'legacy'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const ui = useUiStore()
const dialogEl = ref<HTMLElement | null>(null)
const closeBtnEl = ref<HTMLButtonElement | null>(null)
const draftMode = ref<UiMode>('next')
const saving = ref(false)
const saveError = ref('')

// This dialog only renders inside the Studio SPA shell, so the active UI is next.
const activeMode: UiMode = 'next'
const canApply = computed(() => !saving.value && draftMode.value !== activeMode)

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function syncDraft(): void {
  draftMode.value = activeMode
  saveError.value = ''
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    if (saving.value) return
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

async function onApply(): Promise<void> {
  if (!canApply.value) return
  saving.value = true
  saveError.value = ''
  try {
    await saveAppSettings({ webui_ui_mode: draftMode.value })
    ui.settings.webui_ui_mode = draftMode.value
    // Backend sets/clears HttpOnly lm_ui_next cookie in the settings response;
    // reload clean /loras so the shell middleware serves the chosen UI.
    assignLocation(runtime.url('/loras'))
  } catch (error) {
    saveError.value = (error as Error)?.message || t('webui.settings.saveFailed', {}, 'Could not save setting')
    saving.value = false
  }
}

function classicModalHref(open: string): string {
  const base = runtime.legacyUrl('/loras')
  return `${base}${base.includes('?') ? '&' : '?'}open=${encodeURIComponent(open)}`
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open && !wasOpen) {
      syncDraft()
      void nextTick(() => closeBtnEl.value?.focus())
    }
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[150] grid place-items-center bg-[var(--lm-overlay)] p-4"
      data-testid="app-settings-backdrop"
      @pointerdown.self="!saving && emit('close')"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('common.actions.settings', {}, 'Settings')"
        class="flex max-h-[calc(100vh-32px)] w-full max-w-[480px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-ink shadow-[var(--lm-menu-shadow)]"
        data-testid="app-settings-dialog"
      >
        <div class="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div class="flex items-center gap-2.5">
            <span class="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
              <SettingsIcon :size="16" :stroke-width="1.8" />
            </span>
            <h2 class="lm-t-h2 font-semibold text-ink-strong">{{ t('common.actions.settings', {}, 'Settings') }}</h2>
          </div>
          <button
            ref="closeBtnEl"
            type="button"
            class="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
            :aria-label="t('common.actions.close', {}, 'Close')"
            :disabled="saving"
            data-testid="app-settings-close"
            @click="emit('close')"
          >
            <X :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <section aria-labelledby="ui-mode-section-title">
            <h3 id="ui-mode-section-title" class="lm-t-sm font-semibold text-ink">
              {{ t('webui.settings.uiModeLabel', {}, 'Web UI version') }}
            </h3>
            <p class="mt-1 lm-t-xs leading-relaxed text-muted">
              {{ t('webui.settings.uiModeHint', {}, 'Choose which interface opens when visiting the LoRA page. Switching reloads the page.') }}
            </p>
            <div class="mt-3 grid gap-2.5" role="radiogroup" :aria-label="t('webui.settings.uiModeLabel', {}, 'Web UI version')">
              <button
                type="button"
                role="radio"
                :aria-checked="draftMode === 'next'"
                class="flex flex-col items-start gap-1 rounded-xl border px-3.5 py-3 text-left transition-colors"
                :class="draftMode === 'next' ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2 hover:bg-hover'"
                data-testid="ui-mode-next"
                @click="draftMode = 'next'"
              >
                <span class="lm-t-base font-semibold text-ink-strong">
                  {{ t('webui.settings.uiModeNext', {}, 'Studio Console (new UI)') }}
                </span>
                <span class="lm-t-xs text-muted">
                  {{ t('webui.settings.uiModeNextDesc', {}, 'Modern single-page library interface') }}
                </span>
              </button>
              <button
                type="button"
                role="radio"
                :aria-checked="draftMode === 'legacy'"
                class="flex flex-col items-start gap-1 rounded-xl border px-3.5 py-3 text-left transition-colors"
                :class="draftMode === 'legacy' ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2 hover:bg-hover'"
                data-testid="ui-mode-legacy"
                @click="draftMode = 'legacy'"
              >
                <span class="lm-t-base font-semibold text-ink-strong">
                  {{ t('webui.settings.uiModeLegacy', {}, 'Classic interface') }}
                </span>
                <span class="lm-t-xs text-muted">
                  {{ t('webui.settings.uiModeLegacyDesc', {}, 'Original page-based LoRA Manager UI') }}
                </span>
              </button>
            </div>
          </section>

          <section class="border-t border-line pt-4" aria-labelledby="full-settings-title">
            <h3 id="full-settings-title" class="lm-t-sm font-semibold text-ink">
              {{ t('webui.settings.fullSettingsLabel', {}, 'Full settings & maintenance') }}
            </h3>
            <p class="mt-1 lm-t-xs leading-relaxed text-muted">
              {{ t('webui.settings.fullSettingsHint', {}, 'Open advanced settings and maintenance tools in a classic page tab.') }}
            </p>
            <div class="mt-2.5 flex flex-col gap-1.5">
              <a
                :href="classicModalHref('settings')"
                target="_blank"
                rel="noopener noreferrer"
                class="flex min-h-10 items-center justify-between gap-2 rounded-lg border border-line-strong bg-surface-2 px-3 py-2 lm-t-sm text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                data-testid="settings-open-full"
              >
                <span class="flex items-center gap-2.5">
                  <SettingsIcon :size="15" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
                  {{ t('webui.settings.fullSettingsLink', {}, 'Open full settings (paths, accounts, organization)') }}
                </span>
                <ExternalLink :size="13" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
              </a>
              <div class="grid grid-cols-3 gap-1.5">
                <a
                  :href="classicModalHref('help')"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2 py-2 lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  data-testid="settings-open-help"
                >
                  <LifeBuoy :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
                  {{ t('webui.settings.openHelp', {}, 'Help') }}
                </a>
                <a
                  :href="classicModalHref('doctor')"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2 py-2 lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  data-testid="settings-open-doctor"
                >
                  <Stethoscope :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
                  {{ t('webui.settings.openDoctor', {}, 'Doctor') }}
                </a>
                <a
                  :href="classicModalHref('update')"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2 py-2 lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  data-testid="settings-open-update"
                >
                  <RefreshCw :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
                  {{ t('webui.settings.openUpdate', {}, 'Updates') }}
                </a>
              </div>
            </div>
          </section>

          <p v-if="saveError" class="rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 lm-t-xs text-danger" role="alert" data-testid="app-settings-error">
            {{ saveError }}
          </p>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
          <button
            type="button"
            class="h-[34px] rounded-lg border border-line-strong px-3.5 lm-t-sm text-ink-soft transition-colors hover:bg-hover disabled:opacity-50"
            :disabled="saving"
            data-testid="app-settings-cancel"
            @click="emit('close')"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>
          <button
            type="button"
            class="h-[34px] rounded-lg bg-accent px-4 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
            :disabled="!canApply"
            data-testid="app-settings-apply"
            @click="onApply"
          >
            {{ saving ? t('webui.settings.saving', {}, 'Saving…') : t('common.actions.save', {}, 'Save') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
