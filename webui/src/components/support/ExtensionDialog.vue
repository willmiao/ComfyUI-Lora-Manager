<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ExternalLink, Puzzle, X } from '@lucide/vue'
import { t, i18nState } from '@/i18n'
import {
  AFDIAN_URL,
  EXTENSION_WIKI_URL,
  EXTENSION_WIKI_ZH_URL,
  FIREFOX_DOWNLOAD_URL,
  KO_FI_URL,
  buildChromeStoreUrl,
  extensionStatusFromProbe,
  probeExtension,
  type ExtensionProbeResult,
  type ExtensionStatus,
} from '@/lib/extensionProbe'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const ui = useUiStore()
const dialogEl = ref<HTMLElement | null>(null)
const closeBtnEl = ref<HTMLButtonElement | null>(null)
let previousFocus: HTMLElement | null = null

const status = ref<ExtensionStatus>('checking')
const probe = ref<ExtensionProbeResult | null>(null)
let probeSeq = 0

const isZhLocale = computed(() => i18nState.locale === 'zh-CN')
const isFirefox = computed(() => /firefox/i.test(globalThis.navigator?.userAgent || ''))
const chromeUrl = computed(() => buildChromeStoreUrl(ui.extensionDialogSource || 'support'))
const wikiUrl = computed(() => (isZhLocale.value ? EXTENSION_WIKI_ZH_URL : EXTENSION_WIKI_URL))
const supporterUrl = computed(() => (isZhLocale.value ? AFDIAN_URL : KO_FI_URL))

const statusLabel = computed(() => {
  switch (status.value) {
    case 'checking':
      return t('extension.status.checking', {})
    case 'connected':
      return probe.value?.extensionVersion
        ? t('extension.status.connectedVersion', { version: probe.value.extensionVersion })
        : t('extension.status.connected', {})
    case 'licenseInactive':
      return t('extension.status.licenseInactive', {})
    case 'updateRequired':
      return t('extension.status.updateRequired', {})
    default:
      return t('extension.status.notDetected', {})
  }
})

const badgeClass = computed(() => {
  if (status.value === 'connected') return 'lm-badge-library'
  if (status.value === 'licenseInactive' || status.value === 'updateRequired') return 'lm-badge-ea'
  return 'lm-badge-muted'
})

const features = computed(() => [
  t('extension.features.libraryStatus', {}),
  t('extension.features.oneClickDownloads', {}),
  t('extension.features.downloadQueue', {}),
])

async function runProbe(): Promise<void> {
  const seq = ++probeSeq
  status.value = 'checking'
  probe.value = null
  const res = await probeExtension(500)
  if (seq !== probeSeq) return
  probe.value = res
  status.value = extensionStatusFromProbe(res)
}

function requestClose(): void {
  emit('close')
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.stopImmediatePropagation()
    e.preventDefault()
    requestClose()
    return
  }
  if (e.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(dialogEl.value.querySelectorAll<HTMLElement>('button, a[href], input, [tabindex]:not([tabindex="-1"])')).filter(
      (el) => !el.hasAttribute('disabled') && el.getAttribute('tabindex') !== '-1',
    )
    if (!focusables.length) return
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement as HTMLElement | null
    if (e.shiftKey && (active === first || !dialogEl.value.contains(active))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      window.addEventListener('keydown', onKeydown, true)
      void runProbe()
      void Promise.resolve().then(() => closeBtnEl.value?.focus())
    } else {
      probeSeq += 1
      window.removeEventListener('keydown', onKeydown, true)
      if (previousFocus?.isConnected) previousFocus.focus()
      previousFocus = null
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] backdrop-blur-[2px] p-3 sm:p-4"
      data-testid="extension-backdrop"
      @pointerdown.self="requestClose"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="extension-dialog-title"
        data-testid="extension-dialog"
        :data-ext-status="status"
        class="flex max-h-[calc(100vh-24px)] w-[min(560px,calc(100vw-24px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-sheet)] text-ink shadow-[var(--lm-shadow)] outline-none"
        @keydown.stop
      >
        <!-- Header -->
        <div class="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
          <div class="flex min-w-0 flex-wrap items-center gap-2.5">
            <span class="grid size-8 shrink-0 place-items-center rounded-[9px] border border-accent-border bg-accent-soft text-accent" aria-hidden="true">
              <Puzzle :size="16" :stroke-width="1.8" />
            </span>
            <h3 id="extension-dialog-title" class="lm-t-dialog truncate font-semibold text-ink-strong">{{ t('extension.title', {}) }}</h3>
            <span class="lm-badge" :class="badgeClass" data-testid="extension-status-badge">{{ statusLabel }}</span>
          </div>
          <button
            ref="closeBtnEl"
            type="button"
            class="grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="extension-close"
            @click="requestClose"
          >
            <X :size="16" :stroke-width="1.8" />
          </button>
        </div>

        <!-- Body -->
        <div class="flex flex-col gap-3.5 overflow-y-auto px-5 py-4">
          <div>
            <div class="lm-t-brand font-semibold text-ink-strong">{{ t('extension.headline', {}) }}</div>
            <div class="lm-t-base mt-1 text-muted">{{ t('extension.description', {}) }}</div>
          </div>

          <div class="divide-y divide-line rounded-[12px] border border-line bg-surface px-3.5">
            <div v-for="(feature, idx) in features" :key="idx" class="flex items-start gap-2.5 py-2.5">
              <Check :size="14" :stroke-width="1.8" class="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              <span class="lm-t-base leading-snug text-ink-soft">{{ feature }}</span>
            </div>
          </div>

          <p class="lm-t-label leading-relaxed text-muted">{{ t('extension.trialNote', {}) }}</p>
        </div>

        <!-- Footer: at most one solid primary CTA, secondary left of primary -->
        <div class="flex items-center gap-2 border-t border-line px-5 py-3" :class="status === 'notDetected' || status === 'updateRequired' || status === 'checking' ? 'justify-between' : 'justify-end'">
          <!-- Alternative browser quiet link -->
          <a
            v-if="status === 'notDetected' || status === 'updateRequired' || status === 'checking'"
            :href="isFirefox ? chromeUrl : FIREFOX_DOWNLOAD_URL"
            :target="isFirefox ? '_blank' : undefined"
            :rel="isFirefox ? 'noopener noreferrer' : undefined"
            data-testid="extension-alt-browser"
            class="inline-flex items-center gap-1 lm-t-label font-medium text-muted hover:text-ink"
          >
            <span>{{ isFirefox ? t('extension.actions.installChrome', {}) : t('extension.actions.installFirefox', {}) }}</span>
            <ExternalLink :size="12" :stroke-width="2" aria-hidden="true" />
          </a>

          <div class="flex items-center gap-2">
            <template v-if="status === 'connected'">
              <a
                :href="wikiUrl"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="extension-guide-primary"
                class="inline-flex h-[34px] items-center rounded-[9px] bg-accent px-4 lm-t-label font-semibold text-accent-ink hover:opacity-90"
              >{{ t('extension.actions.guide', {}) }}</a>
            </template>

            <template v-else-if="status === 'licenseInactive'">
              <a
                :href="wikiUrl"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="extension-guide-secondary"
                class="inline-flex h-[34px] items-center rounded-[9px] border border-line-strong bg-surface-2 px-3.5 lm-t-label font-medium text-ink hover:bg-hover"
              >{{ t('extension.actions.guide', {}) }}</a>
              <a
                :href="supporterUrl"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="extension-supporter-primary"
                class="inline-flex h-[34px] items-center gap-1.5 rounded-[9px] bg-accent px-3.5 lm-t-label font-semibold text-accent-ink hover:opacity-90"
              >
                <span>{{ t('extension.actions.supporter', {}) }}</span>
                <ExternalLink :size="12" :stroke-width="2" aria-hidden="true" />
              </a>
            </template>

            <template v-else>
              <a
                :href="wikiUrl"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="extension-guide-secondary"
                class="inline-flex h-[34px] items-center rounded-[9px] border border-line-strong bg-surface-2 px-3.5 lm-t-label font-medium text-ink hover:bg-hover"
              >{{ t('extension.actions.guide', {}) }}</a>

              <a
                v-if="isFirefox"
                :href="FIREFOX_DOWNLOAD_URL"
                data-testid="extension-firefox-primary"
                class="inline-flex h-[34px] items-center rounded-[9px] bg-accent px-4 lm-t-label font-semibold text-accent-ink hover:opacity-90"
              >{{ t('extension.actions.installFirefox', {}) }}</a>
              <a
                v-else
                :href="chromeUrl"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="extension-chrome-primary"
                class="inline-flex h-[34px] items-center rounded-[9px] bg-accent px-4 lm-t-label font-semibold text-accent-ink hover:opacity-90"
              >{{ t('extension.actions.installChrome', {}) }}</a>
            </template>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
