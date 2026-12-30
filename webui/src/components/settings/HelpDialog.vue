<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { ExternalLink, X } from '@lucide/vue'
import { t } from '@/i18n'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialogEl = ref<HTMLElement | null>(null)
const closeBtnEl = ref<HTMLButtonElement | null>(null)

// Shortcuts verified in LibraryView.vue, AppHeader.vue and ModelDetailSheet.vue.
const shortcuts = [
  { keys: ['Ctrl/⌘', 'F'], labelKey: 'webui.settings.shortcutSearch' },
  { keys: ['B'], labelKey: 'webui.settings.shortcutBulk' },
  { keys: ['R'], labelKey: 'webui.settings.shortcutRefresh' },
  { keys: ['D'], labelKey: 'webui.settings.shortcutDownload' },
  { keys: ['Ctrl/⌘', 'A'], labelKey: 'webui.settings.shortcutSelectAll' },
  { keys: ['←', '→'], labelKey: 'webui.settings.shortcutPrevNextModel' },
  { keys: ['[', ']'], labelKey: 'webui.settings.shortcutPrevNextMedia' },
  { keys: ['Esc'], labelKey: 'webui.settings.shortcutClose' },
]

// Official public documentation URLs (not local classic UI bridges).
const links = [
  { labelKey: 'webui.settings.docWiki', url: 'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki' },
  { labelKey: 'webui.settings.docRepo', url: 'https://github.com/willmiao/ComfyUI-Lora-Manager' },
  { labelKey: 'webui.settings.docReleases', url: 'https://github.com/willmiao/ComfyUI-Lora-Manager/releases' },
  { labelKey: 'webui.settings.docIssues', url: 'https://github.com/willmiao/ComfyUI-Lora-Manager/issues' },
]

function onKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    emit('close')
    return
  }
  if (e.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(dialogEl.value.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }
}

watch(() => props.open, (open) => {
  if (open) {
    window.addEventListener('keydown', onKeydown, true)
    void Promise.resolve().then(() => closeBtnEl.value?.focus())
  } else {
    window.removeEventListener('keydown', onKeydown, true)
  }
}, { immediate: true })

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="help-backdrop" @pointerdown.self="emit('close')">
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.settings.helpTitle', {})"
        data-testid="help-dialog"
        class="flex max-h-[min(720px,calc(100vh-48px))] w-[min(680px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-menu-bg)] shadow-[var(--lm-menu-shadow)]"
        @keydown.stop
      >
        <div class="flex items-center justify-between border-b border-[var(--lm-menu-sep)] px-5 py-3.5">
          <h3 class="lm-t-dialog font-semibold text-ink-strong">{{ t('webui.settings.helpTitle', {}) }}</h3>
          <button ref="closeBtnEl" type="button" class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink" :aria-label="t('common.actions.close', {})" data-testid="help-close" @click="emit('close')">
            <X :size="16" :stroke-width="1.8" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <section>
            <h4 class="mb-2.5 lm-t-label font-semibold text-ink-soft">{{ t('webui.settings.keyboardShortcuts', {}) }}</h4>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div v-for="row in shortcuts" :key="row.labelKey" class="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-surface px-3 py-2.5" :data-testid="`help-shortcut-${row.labelKey.split('.').pop()}`">
                <span class="lm-t-label text-ink">{{ t(row.labelKey, {}) }}</span>
                <span class="flex shrink-0 items-center gap-1">
                  <kbd v-for="k in row.keys" :key="k" class="rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 font-mono lm-t-micro text-ink-soft">{{ k }}</kbd>
                </span>
              </div>
            </div>
          </section>

          <section>
            <h4 class="mb-2 lm-t-label font-semibold text-ink-soft">{{ t('webui.settings.docsLinks', {}) }}</h4>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <a
                v-for="link in links"
                :key="link.url"
                :href="link.url"
                target="_blank"
                rel="noopener noreferrer"
                class="flex items-center justify-between gap-2 rounded-[10px] border border-line bg-surface px-3 py-2.5 lm-t-label font-medium text-ink transition-colors hover:border-accent-border hover:text-accent"
                :data-testid="`help-link-${link.url.split('/').pop()}`"
              >
                <span>{{ t(link.labelKey, {}) }}</span>
                <ExternalLink :size="14" :stroke-width="1.8" class="shrink-0 text-subtle" aria-hidden="true" />
              </a>
            </div>
          </section>
        </div>

        <div class="flex items-center justify-end border-t border-[var(--lm-menu-sep)] px-5 py-3">
          <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-4 lm-t-base font-medium text-ink hover:bg-hover" data-testid="help-done" @click="emit('close')">{{ t('common.actions.close', {}) }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
