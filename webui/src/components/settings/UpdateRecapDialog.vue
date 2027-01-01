<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from '@lucide/vue'
import { t } from '@/i18n'
import { formatChangelogItemMarkdown } from '@/lib/changelogMarkdown'
import type { UpdateRecap } from '@/lib/updateRecap'

const props = defineProps<{ recap: UpdateRecap }>()
const emit = defineEmits<{ close: [] }>()

const dialogEl = ref<HTMLElement | null>(null)
let previouslyFocused: HTMLElement | null = null

const renderedGroups = computed(() =>
  props.recap.groups.map((group) => ({
    ...group,
    items: group.items
      .map((item) => formatChangelogItemMarkdown(item))
      .filter((html) => html.length > 0),
  })),
)

const channelLabel = computed(() =>
  props.recap.channel === 'nightly'
    ? t('update.channels.nightly', {})
    : t('update.channels.release', {}),
)

function close(): void {
  emit('close')
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    close()
    return
  }
  if (e.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(dialogEl.value.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])'))
      .filter((el) => !el.hasAttribute('disabled'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null
    const inside = Boolean(active && dialogEl.value.contains(active))
    if (!inside || active === dialogEl.value) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
    } else if (e.shiftKey && active === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }
}

onMounted(() => {
  previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
  window.addEventListener('keydown', onKeydown, true)
  void nextTick(() => dialogEl.value?.focus())
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus()
})
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="update-recap-backdrop" @pointerdown.self="close">
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-recap-title"
        tabindex="-1"
        data-testid="update-recap-dialog"
        class="flex max-h-[min(720px,calc(100vh-48px))] w-[min(600px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-menu-bg)] shadow-[var(--lm-menu-shadow)] outline-none"
        @keydown.stop
      >
        <div class="flex items-start justify-between gap-3 border-b border-[var(--lm-menu-sep)] px-5 py-4">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h3 id="update-recap-title" class="lm-t-dialog font-semibold text-ink-strong">{{ t('update.recapTitle', {}) }}</h3>
              <span class="lm-t-badge rounded-full bg-accent-soft px-2 py-0.5 font-semibold text-accent" data-testid="update-recap-channel">{{ channelLabel }}</span>
            </div>
            <p class="lm-t-label mt-1 text-muted" data-testid="update-recap-version">
              {{ t('update.recapNowOn', {}) }} <span class="font-mono font-medium text-ink">{{ recap.toVersion }}</span>
            </p>
          </div>
          <button type="button" class="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink" :aria-label="t('common.actions.close', {})" data-testid="update-recap-close" @click="close">
            <X :size="16" :stroke-width="1.8" />
          </button>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          <div v-if="!renderedGroups.length" class="lm-t-label text-muted" data-testid="update-recap-empty">{{ t('update.noChangelogAvailable', {}) }}</div>
          <div v-else class="space-y-5" data-testid="update-recap-notes">
            <section v-for="(group, gi) in renderedGroups" :key="group.version + '-' + gi" class="space-y-2" :data-testid="`update-recap-group-${gi}`">
              <div class="flex flex-wrap items-center gap-2">
                <span v-if="group.isLatest" class="lm-t-badge rounded-full bg-accent-soft px-2 py-0.5 font-semibold text-accent">{{ t('update.latestBadge', {}) }}</span>
                <span v-if="group.nightly" class="lm-t-base font-medium text-ink-soft">{{ t('update.latestMain', {}) }} · <span class="font-mono font-medium text-ink">{{ group.version }}</span></span>
                <span v-else class="lm-t-base font-medium text-ink-soft">{{ t('common.status.version', {}) }} <span class="font-mono font-medium text-ink">{{ group.version }}</span></span>
                <span v-if="group.dateText" class="lm-t-label text-subtle">{{ group.dateText }}</span>
              </div>
              <ul class="lm-prose list-disc space-y-2 pl-4 text-ink-soft marker:text-subtle [&_strong]:font-medium [&_strong]:text-ink [&_em]:italic [&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_code]:text-ink [&_a]:text-accent [&_a]:underline">
                <li v-for="(html, ii) in group.items" :key="ii" v-html="html" />
              </ul>
            </section>
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 border-t border-[var(--lm-menu-sep)] px-5 py-3" data-testid="update-recap-footer">
          <a v-if="recap.githubUrl" :href="recap.githubUrl" target="_blank" rel="noopener noreferrer" class="lm-t-label text-accent hover:underline" data-testid="update-recap-github-link">{{ t('update.viewOnGitHub', {}) }}</a>
          <span v-else />
          <button type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink hover:opacity-90" data-testid="update-recap-dismiss" @click="close">{{ t('update.recapDismiss', {}) }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
