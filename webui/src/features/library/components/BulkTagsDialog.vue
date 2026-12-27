<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LoaderCircle, Tags, TriangleAlert, X } from '@lucide/vue'
import { t } from '@/i18n'

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(',')

const MAX_SUGGESTIONS = 14

const props = withDefaults(
  defineProps<{
    open: boolean
    count: number
    suggestions?: string[]
    busy?: boolean
    itemKind?: 'models' | 'recipes'
    itemLabel?: string
  }>(),
  {
    suggestions: () => [],
    busy: false,
    itemKind: 'models',
    itemLabel: '',
  },
)

const emit = defineEmits<{
  apply: [payload: { mode: 'append' | 'replace'; tags: string[] }]
  close: []

}>()

const mode = ref<'append' | 'replace'>('append')
const chips = ref<string[]>([])
const draft = ref('')
const dialogEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)

const chipSet = computed(() => new Set(chips.value.map((tag) => tag.trim().toLowerCase())))

const filteredSuggestions = computed(() => {
  const query = draft.value.trim().toLowerCase()
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of props.suggestions) {
    const name = raw.trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    if (query && !key.includes(query)) continue
    seen.add(key)
    result.push(name)
    if (!query && result.length >= MAX_SUGGESTIONS) break
  }
  return result
})

const canSubmit = computed(() => !props.busy && (chips.value.length > 0 || Boolean(draft.value.trim())))

watch(
  () => props.open,
  (open, wasOpen) => {
    if (!open || wasOpen) return
    mode.value = 'append'
    chips.value = []
    draft.value = ''
    void nextTick(() => {
      if (props.open) inputEl.value?.focus()
    })
  },
  { immediate: true },
)

function isAdded(tag: string): boolean {
  return chipSet.value.has(tag.trim().toLowerCase())
}

function addTag(raw: string): void {
  if (props.busy) return
  const normalized = raw.trim().toLowerCase()
  if (!normalized || chipSet.value.has(normalized)) return
  chips.value = [...chips.value, normalized]
}

function removeTag(tag: string): void {
  if (props.busy) return
  chips.value = chips.value.filter((item) => item !== tag)
}

function draftTokens(value: string): string[] {
  return value
    .split(/[,;\n\t]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
}

function commitDraft(): void {
  if (props.busy) return
  const tokens = draftTokens(draft.value)
  if (!tokens.length) return
  const next = [...chips.value]
  const existing = new Set(next)
  for (const token of tokens) {
    if (existing.has(token)) continue
    existing.add(token)
    next.push(token)
  }
  chips.value = next
  draft.value = ''
}

function onInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault()
    commitDraft()
  }
}

function onCancel(): void {
  if (props.busy) return
  emit('close')
}

function onOverlayClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  onCancel()
}

function onSubmit(): void {
  if (props.busy) return
  const merged = [...chips.value]
  const seen = new Set(merged)
  for (const token of draftTokens(draft.value)) {
    if (seen.has(token)) continue
    seen.add(token)
    merged.push(token)
  }
  if (!merged.length) return
  draft.value = ''
  chips.value = merged
  emit('apply', { mode: mode.value, tags: [...merged] })
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!props.busy) emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const root = dialogEl.value
  if (!root) return
  const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !(el as HTMLButtonElement | HTMLInputElement).disabled,
  )
  if (!focusables.length) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const current = focusables.indexOf(document.activeElement as HTMLElement)
  const delta = event.shiftKey ? -1 : 1
  const next = current < 0 ? (event.shiftKey ? focusables.length - 1 : 0) : (current + delta + focusables.length) % focusables.length
  focusables[next]?.focus()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[90] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="bulk-tags-overlay"
      @click="onOverlayClick"
      @pointerdown.self.stop
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-tags-title"
        :aria-busy="busy ? 'true' : undefined"
        class="w-[min(520px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
        data-testid="bulk-tags-dialog"
        @pointerdown.stop
        @click.stop
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <span class="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
              <Tags :size="16" :stroke-width="1.8" />
            </span>
            <h2 id="bulk-tags-title" class="lm-t-h2 font-semibold text-ink-strong">
              {{ t('webui.library.bulkTagsTitle', {}, 'Edit tags') }}
            </h2>
          </div>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :aria-label="t('common.actions.close', {}, 'Close')"
            :disabled="busy"
            data-testid="bulk-tags-close"
            @click="onCancel"
          >
            <X :size="15" aria-hidden="true" />
          </button>
        </div>

        <div class="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface-2 p-1">
          <button
            type="button"
            class="rounded-lg border px-3 py-1.5 lm-t-xs font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50"
            :class="mode === 'append'
              ? 'border-accent-border bg-accent-soft text-accent'
              : 'border-transparent bg-transparent text-muted hover:text-ink'"
            :aria-pressed="mode === 'append' ? 'true' : 'false'"
            :disabled="busy"
            data-testid="bulk-tags-mode-append"
            @click="mode = 'append'"
          >
            {{ t('modals.bulkAddTags.appendTags', {}, 'Append tags') }}
          </button>
          <button
            type="button"
            class="rounded-lg border px-3 py-1.5 lm-t-xs font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50"
            :class="mode === 'replace'
              ? 'border-danger/40 bg-danger/10 text-danger'
              : 'border-transparent bg-transparent text-muted hover:text-ink'"
            :aria-pressed="mode === 'replace' ? 'true' : 'false'"
            :disabled="busy"
            data-testid="bulk-tags-mode-replace"
            @click="mode = 'replace'"
          >
            {{ t('modals.bulkAddTags.replaceTags', {}, 'Replace tags') }}
          </button>
        </div>

        <p
          v-if="mode === 'replace'"
          role="alert"
          class="mt-3 flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 lm-t-sm leading-relaxed text-danger"
          data-testid="bulk-tags-replace-warning"
        >
          <TriangleAlert :size="14" class="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{{ t('webui.library.bulkTagsReplaceWarning', { count }, `Replaces all existing tags on ${count} selected models`) }}</span>
        </p>

        <div class="mt-4">
          <label for="bulk-tags-input-el" class="mb-1.5 block lm-t-xs font-medium text-muted">
            {{ t('webui.library.bulkTagsLabel', {}) }}
          </label>
          <div class="rounded-xl border border-line-strong bg-surface-2 p-2 focus-within:border-accent-border">
            <div v-if="chips.length" class="mb-2 flex flex-wrap gap-1.5">
              <span
                v-for="tag in chips"
                :key="tag"
                class="inline-flex items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 lm-t-xs text-accent"
                data-testid="bulk-tags-chip"
                :data-tag="tag"
              >
                <span>{{ tag }}</span>
                <button
                  type="button"
                  class="rounded p-0.5 hover:bg-accent/10 disabled:pointer-events-none disabled:opacity-45"
                  :aria-label="t('webui.library.removeTagAria', { tag })"
                  :disabled="busy"
                  @click="removeTag(tag)"
                >
                  <X :size="11" aria-hidden="true" />
                </button>
              </span>
            </div>
            <input
              id="bulk-tags-input-el"
              ref="inputEl"
              v-model="draft"
              type="text"
              class="w-full bg-transparent px-1 py-1 lm-t-sm text-ink placeholder:text-muted focus:outline-none disabled:opacity-60"
              :placeholder="t('webui.library.bulkTagsPlaceholder', {}, 'Add tag…')"
              :title="t('webui.library.bulkTagsHint', {})"
              :disabled="busy"
              data-testid="bulk-tags-input"
              @keydown="onInputKeydown"
            >
          </div>
        </div>

        <div v-if="suggestions.length" class="mt-4" data-testid="bulk-tags-suggestions">
          <p class="mb-1.5 lm-t-xs font-medium text-muted">
            {{ t('webui.library.bulkTagsSuggestions', {}, 'Suggestions') }}
          </p>
          <div v-if="filteredSuggestions.length" class="flex flex-wrap gap-1.5">
            <button
              v-for="suggestion in filteredSuggestions"
              :key="suggestion"
              type="button"
              class="rounded-md border border-line-strong bg-surface-2 px-2 py-1 lm-t-xs text-ink-soft transition-colors hover:border-accent-border hover:text-accent disabled:cursor-default"
              :class="{ 'opacity-40': isAdded(suggestion) }"
              :disabled="busy || isAdded(suggestion)"
              data-testid="bulk-tags-suggestion"
              :data-tag="suggestion"
              @click="addTag(suggestion)"
            >
              {{ suggestion }}
            </button>
          </div>
          <p v-else class="lm-t-xs text-muted">{{ t('webui.library.bulkTagsNoMatch', {}, 'No matching suggestions') }}</p>
        </div>

        <div class="mt-5 flex items-center justify-between gap-3 border-t border-line pt-3">
          <span class="lm-t-xs text-muted" data-testid="bulk-tags-summary">
            {{ itemLabel ? t('webui.bulk.tagDialogSummaryItems', { count, type: itemLabel, tags: chips.length }) : (itemKind === 'recipes' ? t('webui.bulk.tagDialogSummaryRecipes', { count, tags: chips.length }) : t('webui.bulk.tagDialogSummary', { count, tags: chips.length })) }}
          </span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="inline-flex h-[34px] items-center rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
              :disabled="busy"
              data-testid="bulk-tags-cancel"
              @click="onCancel"
            >
              {{ t('common.actions.cancel', {}, 'Cancel') }}
            </button>
            <button
              type="button"
              class="inline-flex h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
              :disabled="!canSubmit"
              :aria-busy="busy ? 'true' : undefined"
              data-testid="bulk-tags-submit"
              @click="onSubmit"
            >
              <LoaderCircle v-if="busy" :size="13" class="animate-spin" aria-hidden="true" />
              {{ busy ? t('webui.library.bulkTagsApplying', {}, 'Applying…') : t('webui.library.bulkTagsApply', {}, 'Apply tags') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
