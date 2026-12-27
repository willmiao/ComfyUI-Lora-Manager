<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ArrowRight, ChevronDown, Coffee, ExternalLink, Heart, Puzzle, QrCode, Search, X } from '@lucide/vue'
import { t, i18nState } from '@/i18n'
import { fetchSupporters, type SupportersData } from '@/api/support'
import { PATREON_URL, KO_FI_URL, AFDIAN_URL } from '@/lib/extensionProbe'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const ui = useUiStore()
const dialogEl = ref<HTMLElement | null>(null)
const closeBtnEl = ref<HTMLButtonElement | null>(null)
const tabButtons = ref<Record<string, HTMLButtonElement | null>>({})
let previousFocus: HTMLElement | null = null

type SupportTab = 'support' | 'community' | 'supporters'
const activeTab = ref<SupportTab>('support')
const wechatOpen = ref(false)
const query = ref('')

const supporters = ref<SupportersData | null>(null)
const supportersLoading = ref(false)
const supportersError = ref(false)
let supportersFetchedAt = 0

const isZhLocale = computed(() => i18nState.locale === 'zh-CN')
// English gets Inter Italic; Chinese stays upright with medium weight and tracking.
const noteVariantClass = computed(() => {
  switch (i18nState.locale) {
    case 'en':
      return 'lm-t-note-italic support-note--italic'
    case 'zh-CN':
    case 'zh-TW':
      return 'lm-t-note support-note--cjk'
    default:
      return 'lm-t-note'
  }
})
const wechatQrSrc = computed(() => runtime.assetUrl('/loras_static/images/wechat-qr-code.png'))
const civitaiIconMaskStyle = computed(() => ({ '--civitai-icon-mask': `url('${runtime.assetUrl('/loras_static/images/civitai-icon.svg')}')` }))

const tabs = computed(() => [
  { id: 'support' as const, label: t('header.actions.support', {}) },
  { id: 'community' as const, label: t('webui.support.tabs.community', {}) },
  { id: 'supporters' as const, label: t('webui.support.tabs.supporters', {}) },
])

const totalCountText = computed(() => (supporters.value ? supporters.value.totalCount.toLocaleString() : ''))

const filteredNames = computed(() => {
  const all = supporters.value?.allSupporters ?? []
  const q = query.value.trim().toLowerCase()
  const matched = q ? all.filter((name) => name.toLowerCase().includes(q)) : all
  return matched.slice(0, 150)
})
const hasMatches = computed(() => {
  const all = supporters.value?.allSupporters ?? []
  const q = query.value.trim().toLowerCase()
  return q ? all.some((name) => name.toLowerCase().includes(q)) : all.length > 0
})

const communityLinks = computed(() => [
  { key: 'github', label: t('support.links.submitGithubIssue', {}), url: 'https://github.com/willmiao/ComfyUI-Lora-Manager/issues/new', testid: 'support-link-github' },
  { key: 'discord', label: t('support.links.joinDiscord', {}), url: 'https://discord.gg/vcqNrWVFvM', testid: 'support-link-discord' },
  { key: 'youtube', label: t('support.links.youtubeChannel', {}), url: 'https://www.youtube.com/@pixelpaws-ai', testid: 'support-link-youtube' },
  { key: 'civitai', label: t('support.links.civitaiProfile', {}), url: 'https://civitai.com/user/PixelPawsAI', testid: 'support-link-civitai' },
])

async function loadSupporters(force = false): Promise<void> {
  if (supportersLoading.value) return
  if (!force && supporters.value && Date.now() - supportersFetchedAt < 5 * 60 * 1000) return
  supportersLoading.value = true
  supportersError.value = false
  try {
    supporters.value = await fetchSupporters()
    supportersFetchedAt = Date.now()
  } catch {
    supportersError.value = true
  } finally {
    supportersLoading.value = false
  }
}

function requestClose(): void {
  emit('close')
}

function openExtensionDetails(): void {
  ui.openExtension('support')
}

function selectTab(id: SupportTab, focus = false): void {
  activeTab.value = id
  if (id === 'supporters') void loadSupporters()
  if (focus) void nextTick(() => tabButtons.value[id]?.focus())
}

function onTabKeydown(event: KeyboardEvent, currentId: SupportTab): void {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  const ids: SupportTab[] = ['support', 'community', 'supporters']
  const idx = ids.indexOf(currentId)
  const next = event.key === 'ArrowRight' ? (idx + 1) % ids.length : (idx - 1 + ids.length) % ids.length
  selectTab(ids[next]!, true)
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
      activeTab.value = 'support'
      wechatOpen.value = false
      query.value = ''
      window.addEventListener('keydown', onKeydown, true)
      void loadSupporters()
      void Promise.resolve().then(() => closeBtnEl.value?.focus())
    } else {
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
      class="fixed inset-0 z-[250] grid place-items-center bg-[var(--lm-overlay)] backdrop-blur-[2px] p-3 sm:p-4"
      data-testid="support-backdrop"
      @pointerdown.self="requestClose"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="support-dialog-title"
        data-testid="support-dialog"
        class="flex max-h-[calc(100vh-24px)] w-[min(500px,calc(100vw-24px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-sheet)] text-ink shadow-[var(--lm-shadow)] outline-none"
        @keydown.stop
      >
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-line bg-surface px-5 py-3.5">
          <div class="flex min-w-0 items-center gap-2.5">
            <span class="grid size-[30px] shrink-0 place-items-center rounded-[9px] border border-accent-border bg-accent-soft text-accent" aria-hidden="true">
              <Heart :size="15" :stroke-width="1.9" />
            </span>
            <h3 id="support-dialog-title" class="lm-t-dialog truncate font-semibold text-ink-strong">{{ t('support.title', {}) }}</h3>
          </div>
          <button
            ref="closeBtnEl"
            type="button"
            class="grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="support-close"
            @click="requestClose"
          >
            <X :size="16" />
          </button>
        </div>

        <!-- Segmented tabs (P1: count in tab label, mono for numbers only) -->
        <div class="border-b border-line px-5 pb-3 pt-3">
          <div
            role="tablist"
            :aria-label="t('support.title', {})"
            class="grid grid-cols-3 gap-[3px] rounded-[10px] border border-line-strong bg-[var(--lm-input)] p-[3px]"
          >
            <button
              v-for="tab in tabs"
              :key="tab.id"
              :ref="(el) => { tabButtons[tab.id] = el as HTMLButtonElement | null }"
              type="button"
              role="tab"
              :aria-selected="activeTab === tab.id ? 'true' : 'false'"
              :data-testid="`support-tab-${tab.id}`"
              class="flex h-8 items-center justify-center gap-1.5 rounded-[7px] px-2 lm-t-label transition-colors"
              :class="activeTab === tab.id ? 'bg-accent-soft font-semibold text-accent' : 'font-medium text-muted hover:text-ink'"
              @click="selectTab(tab.id)"
              @keydown="onTabKeydown($event, tab.id)"
            >
              <span class="truncate">{{ tab.label }}</span>
              <span v-if="tab.id === 'supporters' && totalCountText" class="font-mono lm-t-label font-normal opacity-85 max-[480px]:hidden">{{ totalCountText }}</span>
            </button>
          </div>
        </div>

        <!-- Body -->
        <div class="min-h-[260px] min-w-0 flex-1 overflow-y-auto px-5 pb-4 pt-3.5">
          <!-- Support tab -->
          <div v-if="activeTab === 'support'" role="tabpanel" class="flex flex-col gap-3" data-testid="support-panel-support">
            <!-- One-line dedication above the support channels -->
            <p
              class="support-note px-1 pb-2 pt-1 text-center text-ink"
              :class="noteVariantClass"
              data-testid="support-note"
            ><Heart :size="14" :stroke-width="1.8" class="mr-2 inline-block align-[-2px] text-accent" aria-hidden="true" />{{ t('webui.support.note', {}) }}</p>

            <!-- LM Civitai Extension card -->
            <div class="flex items-center gap-3 rounded-[12px] border border-line bg-surface p-3">
              <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-accent-border bg-accent-soft text-accent" aria-hidden="true">
                <Puzzle :size="16" :stroke-width="1.8" />
              </span>
              <div class="min-w-0 flex-1">
                <div class="lm-t-base truncate font-semibold text-ink">{{ t('extension.title', {}) }}</div>
                <div class="lm-t-label mt-0.5 text-muted">{{ t('webui.support.extensionSub', {}) }}</div>
              </div>
              <button
                type="button"
                data-testid="support-learn-more"
                class="inline-flex shrink-0 items-center gap-1 lm-t-label font-medium text-accent hover:underline"
                @click="openExtensionDetails"
              >
                <span>{{ t('extension.support.action', {}) }}</span>
                <ArrowRight :size="12" aria-hidden="true" />
              </button>
            </div>

            <!-- Channels hairline panel -->
            <div class="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-surface">
              <!-- Ko-fi: monthly subscription or one-time tip -->
              <a
                :href="KO_FI_URL"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="support-channel-kofi"
                class="flex min-h-[56px] items-center gap-3 px-3.5 py-2 transition-colors hover:bg-hover"
              >
                <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-accent-border bg-accent-soft text-accent" aria-hidden="true">
                  <Coffee :size="16" :stroke-width="1.8" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="lm-t-base block font-semibold text-ink">Ko-fi</span>
                  <span class="lm-t-label mt-0.5 block text-muted">{{ t('webui.support.channels.kofiMeta', {}) }}</span>
                </span>
                <span class="inline-flex h-[30px] shrink-0 items-center rounded-[8px] bg-accent px-3 lm-t-label font-semibold text-accent-ink">
                  {{ t('header.actions.support', {}) }}
                </span>
              </a>

              <!-- Patreon -->
              <a
                :href="PATREON_URL"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="support-channel-patreon"
                class="flex min-h-[56px] items-center gap-3 px-3.5 py-2 transition-colors hover:bg-hover"
              >
                <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-muted" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="4" width="4.5" height="16" /><circle cx="14.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="4" /></svg>
                </span>
                <span class="min-w-0 flex-1">
                  <span class="lm-t-base block font-semibold text-ink">Patreon</span>
                  <span class="lm-t-label mt-0.5 block text-muted">{{ t('webui.support.channels.patreonMeta', {}) }}</span>
                </span>
                <span class="inline-flex h-[30px] shrink-0 items-center rounded-[8px] border border-line-strong bg-surface-2 px-3 lm-t-label font-medium text-ink-soft">
                  {{ t('header.actions.support', {}) }}
                </span>
              </a>

              <!-- Afdian: domestic channel, zh-CN locale only -->
              <a
                v-if="isZhLocale"
                :href="AFDIAN_URL"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="support-channel-afdian"
                class="flex min-h-[56px] items-center gap-3 px-3.5 py-2 transition-colors hover:bg-hover"
              >
                <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-muted" aria-hidden="true">
                  <Heart :size="15" :stroke-width="1.8" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="lm-t-base block font-semibold text-ink">爱发电</span>
                  <span class="lm-t-label mt-0.5 block text-muted">{{ t('webui.support.channels.kofiMeta', {}) }}</span>
                </span>
                <span class="inline-flex h-[30px] shrink-0 items-center rounded-[8px] border border-line-strong bg-surface-2 px-3 lm-t-label font-medium text-ink-soft">
                  {{ t('header.actions.support', {}) }}
                </span>
              </a>

              <!-- WeChat QR disclosure -->
              <button
                type="button"
                data-testid="support-wechat-toggle"
                :aria-expanded="wechatOpen ? 'true' : 'false'"
                class="flex min-h-[56px] w-full items-center gap-3 bg-transparent px-3.5 py-2 text-left transition-colors hover:bg-hover"
                @click="wechatOpen = !wechatOpen"
              >
                <span class="grid size-[34px] shrink-0 place-items-center rounded-[9px] border border-line bg-surface-2 text-muted" aria-hidden="true">
                  <QrCode :size="16" :stroke-width="1.8" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="lm-t-base block font-semibold text-ink">{{ t('support.sections.wechatSupport', {}) }}</span>
                  <span class="lm-t-label mt-0.5 block text-muted">{{ t('webui.support.channels.qrMeta', {}) }}</span>
                </span>
                <ChevronDown :size="15" class="shrink-0 text-subtle transition-transform duration-150" :class="wechatOpen ? 'rotate-180' : ''" aria-hidden="true" />
              </button>

              <div v-if="wechatOpen" class="flex justify-center border-t border-line bg-surface-2 p-3" data-testid="support-wechat-body">
                <div class="rounded-[12px] bg-white p-2">
                  <img
                    :src="wechatQrSrc"
                    :alt="t('support.sections.wechatSupport', {})"
                    data-testid="support-wechat-qr"
                    class="block size-[208px] object-contain"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- Community tab -->
          <div v-else-if="activeTab === 'community'" role="tabpanel" data-testid="support-panel-community">
            <div class="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-surface">
              <a
                v-for="link in communityLinks"
                :key="link.key"
                :href="link.url"
                target="_blank"
                rel="noopener noreferrer"
                :data-testid="link.testid"
                class="flex min-h-[54px] items-center gap-3 px-3.5 transition-colors hover:bg-hover"
              >
                <span class="grid w-5 shrink-0 place-items-center text-muted" aria-hidden="true">
                  <svg v-if="link.key === 'github'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/></svg>
                  <svg v-else-if="link.key === 'discord'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18.9 5.6A16.3 16.3 0 0 0 15 4.5l-.5 1a14.6 14.6 0 0 0-5 0l-.5-1a16.3 16.3 0 0 0-3.9 1.1C2.7 9.6 2 13.5 2.3 17.3a16.6 16.6 0 0 0 5 2.5l1-1.7c-.6-.2-1.1-.5-1.6-.8l.4-.3a11.8 11.8 0 0 0 10 0l.4.3c-.5.3-1 .6-1.6.8l1 1.7a16.6 16.6 0 0 0 5-2.5c.4-4.4-.7-8.2-2.9-11.7Z"/><circle cx="9" cy="12.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="12.5" r="1.2" fill="currentColor" stroke="none"/></svg>
                  <svg v-else-if="link.key === 'youtube'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3Z"/></svg>
                  <span v-else class="civitai-icon-mask block size-[15px]" :style="civitaiIconMaskStyle" data-testid="support-civitai-icon"></span>
                </span>
                <span class="lm-t-base font-medium text-ink">{{ link.label }}</span>
                <ExternalLink :size="12" class="ml-auto shrink-0 text-subtle" aria-hidden="true" />
              </a>
            </div>
          </div>

          <!-- Supporters tab -->
          <div v-else role="tabpanel" data-testid="support-panel-supporters">
            <div v-if="supportersLoading && !supporters" class="py-10 text-center lm-t-label text-muted">{{ t('common.status.loading', {}) }}</div>
            <div v-else-if="supportersError && !supporters" class="flex flex-col items-center gap-2 py-8">
              <p class="lm-t-label text-muted">{{ t('webui.support.loadError', {}) }}</p>
              <button
                type="button"
                data-testid="support-supporters-retry"
                class="h-8 rounded-[8px] border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink hover:bg-hover"
                @click="loadSupporters(true)"
              >
                {{ t('common.actions.retry', {}) }}
              </button>
            </div>
            <template v-else>
              <div v-if="supporters?.specialThanks.length" class="mb-3">
                <div class="lm-t-label mb-1.5 font-medium text-muted">{{ t('support.supporters.specialThanks', {}) }}</div>
                <div class="flex flex-wrap gap-1.5">
                  <span
                    v-for="name in supporters.specialThanks"
                    :key="name"
                    class="lm-t-label inline-flex items-center rounded-[6px] border border-accent-border bg-accent-soft px-2 py-1 font-medium text-ink"
                    data-testid="support-special-chip"
                  >{{ name }}</span>
                </div>
              </div>

              <label class="flex h-8 items-center gap-2 rounded-[8px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-2.5 text-subtle focus-within:border-accent-border">
                <Search :size="13" :stroke-width="2" class="shrink-0" aria-hidden="true" />
                <input
                  v-model="query"
                  type="text"
                  data-testid="support-search-input"
                  :placeholder="t('webui.support.searchPlaceholder', {})"
                  :aria-label="t('webui.support.searchPlaceholder', {})"
                  class="w-full min-w-0 bg-transparent lm-t-label text-ink outline-none placeholder:text-muted"
                />
              </label>

              <div class="mt-1.5 max-h-[176px] min-h-[120px] divide-y divide-line overflow-y-auto">
                <div
                  v-for="name in filteredNames"
                  :key="name"
                  :title="name"
                  data-testid="support-name-row"
                  class="flex h-7 items-center truncate lm-t-label text-ink-soft"
                >{{ name }}</div>
                <div v-if="!hasMatches" class="py-3 lm-t-label text-muted" data-testid="support-no-matches">
                  {{ t('webui.support.noMatches', {}) }}
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.support-note {
  line-height: 1.6;
}

.support-note--italic {
  font-style: italic;
  font-weight: 450;
  line-height: 1.55;
  letter-spacing: -0.005em;
}

.support-note--cjk {
  font-weight: 500;
  line-height: 1.7;
  letter-spacing: 0.08em;
}

.civitai-icon-mask {
  background-color: currentColor;
  -webkit-mask: var(--civitai-icon-mask) center / 15px 15px no-repeat;
  mask: var(--civitai-icon-mask) center / 15px 15px no-repeat;
}
</style>
