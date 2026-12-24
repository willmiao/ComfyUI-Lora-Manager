<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, LoaderCircle, Plus, Search, Trash2, TriangleAlert } from '@lucide/vue'
import { fetchCreators, saveModelMetadata, type CreatorSearchItem } from '@/api/lora'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import {
  CREATOR_PICKER_LIMIT,
  CREATOR_SEARCH_DEBOUNCE_MS,
  CREATOR_USERNAME_MAX_LENGTH,
  creatorInitialOf,
  normalizeCreatorName,
  splitCreatorHighlight,
  type CreatorSelection,
} from '../creator'

type PickerOption =
  | { type: 'create'; name: string }
  | { type: 'creator'; creator: CreatorSearchItem }

const props = withDefaults(
  defineProps<{
    open: boolean
    filePath: string
    creator: CreatorSelection | null
    modelTypePrefix?: string
    anchorEl?: HTMLElement | null
  }>(),
  {
    modelTypePrefix: 'loras',
  },
)

const emit = defineEmits<{
  'update:open': [open: boolean]
  close: []
  saved: [creator: CreatorSelection | null]
}>()

const toast = useToastStore()

const popoverEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)
const query = ref('')
const creators = ref<CreatorSearchItem[]>([])
const total = ref(0)
const libraryTotal = ref(0)
const loading = ref(false)
const loadError = ref(false)
const saving = ref(false)
const saveError = ref('')
const activeIndex = ref(-1)
const failedAvatars = ref<Set<string>>(new Set())

let debounceTimer: ReturnType<typeof setTimeout> | null = null
let requestSeq = 0
let returnFocus: HTMLElement | null = null

const listboxId = 'lm-creator-picker-listbox'
const cleanQuery = computed(() => normalizeCreatorName(query.value))

const dialogLabel = computed(() =>
  props.creator?.username
    ? t('modals.model.metadata.creatorEdit', {}, 'Edit creator')
    : t('modals.model.metadata.creatorAdd', {}, 'Add creator'),
)

const hasExactMatch = computed(() => {
  const q = cleanQuery.value.toLowerCase()
  return Boolean(q) && creators.value.some((item) => String(item.username).toLowerCase() === q)
})

const options = computed<PickerOption[]>(() => {
  const list: PickerOption[] = []
  if (cleanQuery.value && !hasExactMatch.value) {
    list.push({ type: 'create', name: cleanQuery.value })
  }
  for (const item of creators.value) {
    if (item && item.username) list.push({ type: 'creator', creator: item })
  }
  return list
})

const activeDescendant = computed(() => {
  if (activeIndex.value < 0 || activeIndex.value >= options.value.length) return undefined
  return `lm-creator-option-${activeIndex.value}`
})

const currentSplit = computed(() =>
  t('modals.model.metadata.creatorCurrent', { name: '\u0000' }, 'Current: \u0000').split('\u0000'),
)

function createLabelParts(name: string): [string, string] {
  const parts = t('modals.model.metadata.creatorCreate', { name: '\u0000' }, 'Create “\u0000”').split('\u0000')
  return [parts[0] || '', parts[1] || '']
}

function modelCountLabel(count: number): string {
  return count === 1
    ? t('modals.model.metadata.creatorModelCountOne', { count }, '{count} model')
    : t('modals.model.metadata.creatorModelCount', { count }, '{count} models')
}

function matchCountLabel(count: number): string {
  return count === 1
    ? t('modals.model.metadata.creatorMatchCountOne', { count }, '{count} match')
    : t('modals.model.metadata.creatorMatchCount', { count }, '{count} matches')
}

const countLabel = computed(() => {
  if (total.value > creators.value.length) {
    return t(
      'modals.model.metadata.creatorShowing',
      { shown: creators.value.length, total: total.value },
      `Showing ${creators.value.length} of ${total.value} — keep typing`,
    )
  }
  if (cleanQuery.value) return matchCountLabel(total.value)
  return t('modals.model.metadata.creatorLibraryCount', { count: total.value }, `${total.value} in library`)
})

const liveText = computed(() => {
  const base = `${matchCountLabel(total.value)}.`
  if (cleanQuery.value && !hasExactMatch.value) {
    return `${base} ${t('modals.model.metadata.creatorCreateAnnounce', { name: cleanQuery.value }, `Press Enter to create ${cleanQuery.value}.`)}`
  }
  return base
})

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
}

function removeListeners(): void {
  document.removeEventListener('mousedown', onOutsideMouseDown, true)
}

async function loadCreators(q: string, immediate = false): Promise<void> {
  if (!props.open) return
  if (!immediate) clearDebounce()

  const seq = ++requestSeq
  loading.value = true
  loadError.value = false

  try {
    const result = await fetchCreators(q, CREATOR_PICKER_LIMIT)
    if (!props.open || seq !== requestSeq) return
    creators.value = Array.isArray(result?.creators) ? result.creators : []
    total.value = Number(result?.total) || creators.value.length
    libraryTotal.value = Number(result?.libraryTotal) || libraryTotal.value || total.value
    loadError.value = false
  } catch {
    if (!props.open || seq !== requestSeq) return
    loadError.value = true
  } finally {
    if (props.open && seq === requestSeq) loading.value = false
  }
}

function scheduleFetch(q: string): void {
  clearDebounce()
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void loadCreators(q)
  }, CREATOR_SEARCH_DEBOUNCE_MS)
}

function onQueryInput(): void {
  activeIndex.value = query.value.trim() ? 0 : -1
  saveError.value = ''
  scheduleFetch(cleanQuery.value)
}

function optionId(index: number): string {
  return `lm-creator-option-${index}`
}

function setActive(index: number, scroll = true): void {
  const len = options.value.length
  activeIndex.value = len ? Math.max(0, Math.min(index, len - 1)) : -1
  if (scroll && activeIndex.value >= 0) {
    void nextTick(() => {
      popoverEl.value
        ?.querySelector(`[data-index="${activeIndex.value}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    })
  }
}

function moveActive(delta: number): void {
  const len = options.value.length
  if (!len) return
  if (activeIndex.value < 0) {
    setActive(delta > 0 ? 0 : len - 1)
    return
  }
  setActive(activeIndex.value + delta)
}

function isCurrentUsername(username: string): boolean {
  const current = props.creator?.username
  return Boolean(current && current.toLowerCase() === username.toLowerCase())
}

function closePicker(optionsArg: { restoreFocus?: boolean } = {}): void {
  if (!props.open) return
  const restoreFocus = optionsArg.restoreFocus ?? true
  clearDebounce()
  requestSeq += 1
  emit('update:open', false)
  emit('close')

  if (restoreFocus) {
    void nextTick(() => {
      // Like classic focusChipTrigger, focus the current edit/add button (the
      // previous trigger may have been replaced after an add/remove).
      const chipTrigger = props.anchorEl?.querySelector<HTMLElement>(
        '[data-testid="detail-edit-creator"], [data-testid="detail-add-creator"]',
      )
      const target = chipTrigger?.isConnected
        ? chipTrigger
        : returnFocus && returnFocus !== document.body && returnFocus.isConnected
          ? returnFocus
          : null
      target?.focus({ preventScroll: true })
    })
  }
}

function onOutsideMouseDown(event: MouseEvent): void {
  if (!props.open) return
  const target = event.target as Node | null
  if (!target) return
  if (props.anchorEl?.contains(target)) return
  if (popoverEl.value?.contains(target)) return
  closePicker({ restoreFocus: false })
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape') return
  // Sheet listens on window/document capture and checks defaultPrevented:
  // stop propagation (and sibling window listeners) at window capture.
  event.preventDefault()
  event.stopImmediatePropagation()
  closePicker()
}

function onInputKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      moveActive(1)
      break
    case 'ArrowUp':
      event.preventDefault()
      moveActive(-1)
      break
    case 'Home':
      event.preventDefault()
      setActive(0)
      break
    case 'End':
      event.preventDefault()
      setActive(options.value.length - 1)
      break
    case 'Enter':
      event.preventDefault()
      commitActive()
      break
    case 'Tab':
      if (query.value.trim()) {
        event.preventDefault()
        commitName(query.value)
      } else {
        closePicker({ restoreFocus: false })
      }
      break
    default:
      break
  }
}

function commitActive(): void {
  if (saving.value) return
  const option = options.value[activeIndex.value]
  if (!option) {
    if (cleanQuery.value) commitName(cleanQuery.value)
    return
  }
  selectOption(option)
}

function selectOption(option: PickerOption): void {
  if (saving.value) return
  if (option.type === 'create') {
    commitName(option.name)
  } else {
    commitCreator(option.creator)
  }
}

function commitCreator(item: CreatorSearchItem): void {
  const username = normalizeCreatorName(item.username)
  if (!username) return
  if (isCurrentUsername(username)) {
    closePicker()
    return
  }
  void persistCreator({ username, image: item.image || null })
}

function commitName(raw: string): void {
  const name = normalizeCreatorName(raw)
  if (!name) {
    closePicker()
    return
  }
  if (name.length > CREATOR_USERNAME_MAX_LENGTH) {
    saveError.value = t(
      'modals.model.metadata.creatorTooLong',
      {},
      'Creator name is too long (max 64 characters)',
    )
    return
  }
  const known = creators.value.find((item) => String(item.username).toLowerCase() === name.toLowerCase())
  if (known) {
    commitCreator(known)
    return
  }
  void persistCreator({ username: name, image: null })
}

function removeCreator(): void {
  if (saving.value || !props.creator?.username) return
  void persistCreator(null)
}

async function persistCreator(next: CreatorSelection | null): Promise<void> {
  if (saving.value) return
  saving.value = true
  saveError.value = ''
  clearDebounce()
  requestSeq += 1

  try {
    const payload = next
      ? { username: next.username, image: next.image ?? null, source: 'manual' as const }
      : null
    const res = await saveModelMetadata(
      props.filePath,
      { civitai: { creator: payload } },
      props.modelTypePrefix,
    )
    if (res && (res as { success?: boolean }).success === false) {
      throw new Error(String((res as { error?: string }).error || ''))
    }

    if (next) {
      toast.success(t('modals.model.metadata.creatorSaved', {}, 'Creator updated'))
    } else {
      toast.info(t('modals.model.metadata.creatorRemoved', {}, 'Creator removed'))
    }
    emit('saved', next)
    closePicker()
  } catch (error) {
    const message = (error as Error)?.message?.trim()
    saveError.value =
      message || t('modals.model.metadata.creatorSaveFailed', {}, "Couldn't update creator. Try again.")
  } finally {
    saving.value = false
  }
}

function markAvatarFailed(image: string): void {
  const next = new Set(failedAvatars.value)
  next.add(image)
  failedAvatars.value = next
}

watch(
  () => options.value.length,
  (len) => {
    if (activeIndex.value >= len) activeIndex.value = len - 1
    if (!len) activeIndex.value = -1
  },
)

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open && !wasOpen) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      query.value = ''
      creators.value = []
      total.value = 0
      libraryTotal.value = 0
      loading.value = false
      loadError.value = false
      saving.value = false
      saveError.value = ''
      activeIndex.value = -1
      failedAvatars.value = new Set()
      clearDebounce()
      requestSeq += 1
      document.addEventListener('mousedown', onOutsideMouseDown, true)
      void nextTick(() => inputEl.value?.focus())
      void loadCreators('', true)
    } else if (!open && wasOpen) {
      clearDebounce()
      requestSeq += 1
      removeListeners()
    }
  },
  { immediate: true },
)

watch(
  () => props.filePath,
  (next, prev) => {
    if (prev !== undefined && next !== prev && props.open) closePicker({ restoreFocus: false })
  },
)

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  clearDebounce()
  requestSeq += 1
  removeListeners()
  window.removeEventListener('keydown', onWindowKeydown, true)
})
</script>

<template>
  <div
    v-if="open"
    ref="popoverEl"
    role="dialog"
    aria-modal="false"
    :aria-label="dialogLabel"
    class="lm-creator-popover"
    data-testid="creator-picker-popover"
    @contextmenu.prevent.stop
  >
    <div class="lm-creator-popover-search">
      <Search :size="14" :stroke-width="1.8" class="lm-creator-search-icon" aria-hidden="true" />
      <input
        ref="inputEl"
        v-model="query"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="open"
        :aria-controls="listboxId"
        :aria-activedescendant="activeDescendant"
        :aria-label="t('modals.model.metadata.creator', {}, 'Creator')"
        :placeholder="t('modals.model.metadata.creatorSearchPlaceholder', {}, 'Search creators or type a new name...')"
        :disabled="saving"
        class="lm-creator-input"
        data-testid="creator-picker-input"
        @input="onQueryInput"
        @keydown="onInputKeydown"
      >
      <LoaderCircle
        v-if="loading || saving"
        :size="14"
        class="lm-creator-spinner"
        aria-hidden="true"
        data-testid="creator-picker-spinner"
      />
    </div>

    <p
      v-if="saveError"
      role="alert"
      class="lm-creator-error"
      data-testid="creator-picker-error"
    >
      <TriangleAlert :size="13" aria-hidden="true" />
      <span>{{ saveError }}</span>
    </p>

    <div class="lm-creator-list-header">
      <span class="lm-creator-list-title">
        {{ cleanQuery
          ? t('modals.model.metadata.creatorMatchingHeader', {}, 'Matching creators')
          : t('modals.model.metadata.creatorLibraryHeader', {}, 'Creators in your library') }}
      </span>
      <span v-if="creator?.username" class="lm-creator-current">
        <span class="lm-creator-current-label">{{ currentSplit[0] }}<strong :title="creator.username">{{ creator.username }}</strong>{{ currentSplit[1] || '' }}</span>
        <button
          type="button"
          class="lm-creator-remove-btn"
          :title="t('modals.model.metadata.creatorRemove', {}, 'Remove creator')"
          :aria-label="t('modals.model.metadata.creatorRemove', {}, 'Remove creator')"
          :disabled="saving"
          data-testid="detail-creator-remove"
          @click.stop="removeCreator"
        >
          <Trash2 :size="12" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </span>
      <span v-else class="lm-creator-current-count">
        {{ t('modals.model.metadata.creatorLibraryCount', { count: libraryTotal || total }, `${libraryTotal || total} in library`) }}
      </span>
    </div>

    <div :id="listboxId" role="listbox" :aria-label="t('modals.model.metadata.creatorLibraryHeader', {}, 'Creators in your library')" class="lm-creator-listbox">
      <template v-for="(option, index) in options" :key="option.type === 'create' ? `create-${option.name}` : `creator-${option.creator.username}`">
        <div
          v-if="option.type === 'create'"
          :id="optionId(index)"
          role="option"
          :aria-selected="activeIndex === index ? 'true' : 'false'"
          :class="['lm-creator-option', 'lm-creator-create-option', { 'is-active': activeIndex === index }]"
          :data-index="index"
          data-testid="creator-picker-create"
          @mousedown.prevent
          @mouseenter="setActive(index, false)"
          @click="selectOption(option)"
        >
          <span class="lm-creator-create-icon" aria-hidden="true"><Plus :size="13" :stroke-width="2" /></span>
          <span class="lm-creator-create-label">{{ createLabelParts(option.name)[0] }}<strong>{{ option.name }}</strong>{{ createLabelParts(option.name)[1] }}</span>
          <span class="lm-creator-new-badge">{{ t('modals.model.metadata.creatorNew', {}, 'New creator') }}</span>
        </div>
        <div
          v-else
          :id="optionId(index)"
          role="option"
          :aria-selected="activeIndex === index ? 'true' : 'false'"
          :aria-current="isCurrentUsername(option.creator.username) ? 'true' : undefined"
          :class="['lm-creator-option', { 'is-active': activeIndex === index, 'is-current': isCurrentUsername(option.creator.username) }]"
          :data-index="index"
          :data-testid="`creator-picker-option-${index}`"
          @mousedown.prevent
          @mouseenter="setActive(index, false)"
          @click="selectOption(option)"
        >
          <span class="lm-creator-option-avatar" aria-hidden="true">
            <img
              v-if="option.creator.image && !failedAvatars.has(option.creator.image)"
              :src="option.creator.image"
              alt=""
              loading="lazy"
              @error="markAvatarFailed(option.creator.image)"
            >
            <span v-else>{{ creatorInitialOf(option.creator.username) }}</span>
          </span>
          <span class="lm-creator-option-name" :title="option.creator.username" dir="auto">
            <template v-if="cleanQuery">
              {{ splitCreatorHighlight(option.creator.username, cleanQuery).before }}<mark>{{ splitCreatorHighlight(option.creator.username, cleanQuery).match }}</mark>{{ splitCreatorHighlight(option.creator.username, cleanQuery).after }}
            </template>
            <template v-else>{{ option.creator.username }}</template>
          </span>
          <Check v-if="isCurrentUsername(option.creator.username)" :size="13" class="lm-creator-check" aria-hidden="true" />
          <span class="lm-creator-count">{{ modelCountLabel(Number(option.creator.model_count) || 0) }}</span>
        </div>
      </template>

      <div v-if="loading && !creators.length" class="lm-creator-empty" role="presentation" data-testid="creator-picker-loading">
        <LoaderCircle :size="14" class="lm-creator-spinner" aria-hidden="true" />
        <span>{{ t('modals.model.metadata.creatorLoading', {}, 'Loading creators...') }}</span>
      </div>
      <div v-else-if="!creators.length && loadError" class="lm-creator-empty" role="presentation" data-testid="creator-picker-load-error">
        <TriangleAlert :size="14" aria-hidden="true" />
        <span>{{ t('modals.model.metadata.creatorLoadFailed', {}, "Couldn't load creators. You can still type a new name.") }}</span>
      </div>
      <div v-else-if="!creators.length && cleanQuery" class="lm-creator-empty" role="presentation" data-testid="creator-picker-no-match">
        <span>{{ t('modals.model.metadata.creatorNoMatch', { name: cleanQuery }, `No existing creator matches “${cleanQuery}”`) }}</span>
      </div>
      <div v-else-if="!creators.length" class="lm-creator-empty" role="presentation" data-testid="creator-picker-empty">
        <span>{{ t('modals.model.metadata.creatorEmptyLibrary', {}, 'No creators in your library yet. Type a name to add the first one.') }}</span>
      </div>
    </div>

    <div class="lm-creator-footer">
      <span class="lm-creator-hint">{{ t('modals.model.metadata.creatorKeyboardHint', {}, '↑↓ navigate · ↵ select · esc cancel') }}</span>
      <span class="lm-creator-result-count">{{ countLabel }}</span>
    </div>
    <div class="sr-only" aria-live="polite">{{ liveText }}</div>
  </div>
</template>

<style scoped>
.lm-creator-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  display: flex;
  width: 308px;
  max-width: min(320px, calc(100vw - 32px));
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--lm-line-strong);
  border-radius: 10px;
  background: var(--lm-surface);
  box-shadow: var(--lm-menu-shadow);
  color: var(--lm-ink);
}

.lm-creator-popover-search {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 10px 10px 8px;
}

.lm-creator-search-icon {
  position: absolute;
  left: 9px;
  color: var(--lm-muted);
  pointer-events: none;
}

.lm-creator-input {
  width: 100%;
  height: 32px;
  border: 1px solid var(--lm-line-strong);
  border-radius: 7px;
  background: var(--lm-ground);
  color: var(--lm-ink);
  font-size: 12.5px;
  padding: 0 30px 0 28px;
  outline: none;
}

.lm-creator-input:focus {
  border-color: var(--lm-accent);
  box-shadow: 0 0 0 2px var(--lm-accent-soft);
}

.lm-creator-input:disabled {
  opacity: 0.6;
  cursor: wait;
}

.lm-creator-spinner {
  flex: none;
  animation: lm-creator-spin 900ms linear infinite;
  color: var(--lm-muted);
}

.lm-creator-popover-search > .lm-creator-spinner {
  position: absolute;
  right: 9px;
}

@keyframes lm-creator-spin {
  to { transform: rotate(360deg); }
}

.lm-creator-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0 10px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--lm-danger) 12%, transparent);
  color: var(--lm-danger);
  font-size: 11.5px;
  line-height: 1.35;
  padding: 6px 8px;
}

.lm-creator-error svg {
  flex: none;
  margin-top: 1px;
}

.lm-creator-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px 6px;
  font-size: 11px;
}

.lm-creator-list-title {
  flex: none;
  font-weight: 600;
  color: var(--lm-muted);
}

.lm-creator-current {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
  color: var(--lm-subtle);
}

.lm-creator-current-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lm-creator-current-label strong {
  font-weight: 600;
  color: var(--lm-ink);
}

.lm-creator-remove-btn {
  display: inline-flex;
  width: 22px;
  height: 22px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  color: var(--lm-danger);
}

.lm-creator-remove-btn:hover:not(:disabled),
.lm-creator-remove-btn:focus-visible {
  background: color-mix(in srgb, var(--lm-danger) 12%, transparent);
  outline: none;
}

.lm-creator-current-count {
  flex: none;
  color: var(--lm-subtle);
}

.lm-creator-listbox {
  max-height: 248px;
  overflow-y: auto;
  padding: 0 6px 4px;
}

.lm-creator-option {
  display: flex;
  align-items: center;
  gap: 8px;
  border-radius: 6px;
  padding: 6px 8px;
  font-size: 12.5px;
  cursor: pointer;
}

.lm-creator-option.is-active {
  background: var(--lm-hover);
}

.lm-creator-option.is-current {
  color: var(--lm-accent);
}

.lm-creator-create-option {
  margin-bottom: 2px;
  border: 1px dashed var(--lm-line-strong);
}

.lm-creator-create-option.is-active {
  border-color: var(--lm-accent-border);
  background: var(--lm-accent-soft);
}

.lm-creator-create-icon {
  display: grid;
  width: 24px;
  height: 24px;
  flex: none;
  place-items: center;
  border-radius: 50%;
  background: var(--lm-accent-soft);
  color: var(--lm-accent);
}

.lm-creator-create-label {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lm-creator-new-badge {
  flex: none;
  border-radius: 4px;
  background: var(--lm-accent-soft);
  color: var(--lm-accent);
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
}

.lm-creator-option-avatar {
  display: grid;
  width: 24px;
  height: 24px;
  flex: none;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  background: var(--lm-accent-soft);
  color: var(--lm-accent);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
}

.lm-creator-option-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lm-creator-option-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.lm-creator-option-name mark {
  border-radius: 2px;
  background: var(--lm-accent-soft);
  color: var(--lm-accent);
}

.lm-creator-check {
  flex: none;
  color: var(--lm-accent);
}

.lm-creator-count {
  flex: none;
  font-size: 11px;
  color: var(--lm-muted);
}

.lm-creator-empty {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 12px 8px;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--lm-muted);
}

.lm-creator-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-top: 1px solid var(--lm-line);
  background: var(--lm-surface-2);
  padding: 6px 10px;
  font-size: 10.5px;
  color: var(--lm-muted);
}

.lm-creator-hint {
  white-space: nowrap;
}

.lm-creator-result-count {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 640px) {
  .lm-creator-popover {
    right: auto;
    left: 0;
  }

  .lm-creator-hint {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .lm-creator-spinner {
    animation: none;
  }
}
</style>
