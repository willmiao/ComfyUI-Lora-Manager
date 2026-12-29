<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { Star } from '@lucide/vue'
import { createModelApi } from '@/api/modelApi'
import { t } from '@/i18n'
import { inferBaseModelsFromFilename } from '../baseModelInference'

const props = withDefaults(
  defineProps<{
    modelValue: string
    inferenceText?: string
    apiPrefix?: string
    inputTestid?: string
    inputId?: string
    listTestid?: string
    optionTestid?: string
  }>(),
  {
    inferenceText: '',
    apiPrefix: 'loras',
    inputTestid: 'detail-base-input',
    inputId: 'detail-base-input',
    listTestid: 'detail-base-options',
    optionTestid: 'detail-base-option',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  submit: []
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const listboxOpen = ref(false)
const filterText = ref('')
const highlightIndex = ref(0)
let blurTimer: ReturnType<typeof setTimeout> | null = null

const currentOption = props.modelValue.trim()
const baseModelOptions = ref<string[]>(currentOption ? [currentOption] : [])

void createModelApi(props.apiPrefix || 'loras')
  .baseModels()
  .then((items) => {
    const names = items.map((item) => String(item.name || '')).filter(Boolean)
    const current = props.modelValue.trim()
    baseModelOptions.value = Array.from(new Set([...names, ...(current ? [current] : [])]))
  })
  .catch(() => {})

const draft = computed({
  get: () => props.modelValue,
  set: (value: string) => emit('update:modelValue', value),
})

const inferredBaseModels = computed(() => inferBaseModelsFromFilename(props.inferenceText || ''))

const baseOptionChoices = computed(() => {
  const query = filterText.value.trim().toLowerCase()
  const suggested = inferredBaseModels.value.filter(
    (value) => !query || value.toLowerCase().includes(query),
  )
  const seen = new Set(suggested.map((value) => value.toLowerCase()))
  const others: string[] = []
  for (const value of baseModelOptions.value) {
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    if (query && !key.includes(query)) continue
    seen.add(key)
    others.push(value)
  }
  const trimmed = props.modelValue.trim()
  const trimmedLower = trimmed.toLowerCase()
  const hasExact = [...suggested, ...others].some((value) => value.toLowerCase() === trimmedLower)
  const custom = trimmed && !hasExact ? trimmed : ''
  return { suggested, others, custom }
})

const flatOptions = computed<Array<{ value: string; kind: 'option' | 'custom' }>>(() => [
  ...baseOptionChoices.value.suggested.map((value) => ({ value, kind: 'option' as const })),
  ...baseOptionChoices.value.others.map((value) => ({ value, kind: 'option' as const })),
  ...(baseOptionChoices.value.custom ? [{ value: baseOptionChoices.value.custom, kind: 'custom' as const }] : []),
])

type MenuRow = { key: string; header: string } | { key: string; value: string; index: number; custom: boolean }

const menuRows = computed<MenuRow[]>(() => {
  const choices = baseOptionChoices.value
  const rows: MenuRow[] = []
  let index = 0
  if (choices.suggested.length) {
    rows.push({ key: 'header-suggested', header: t('modals.model.metadata.baseModelSuggested', {}) })
    for (const value of choices.suggested) {
      rows.push({ key: `s-${value}`, value, index: index++, custom: false })
    }
  }
  for (const value of choices.others) {
    rows.push({ key: `o-${value}`, value, index: index++, custom: false })
  }
  if (choices.custom) {
    rows.push({ key: 'custom-input', value: choices.custom, index: index++, custom: true })
  }
  return rows
})

const listboxId = computed(() => `${props.inputId}-listbox`)
const optionId = (index: number) => `${props.inputId}-option-${index}`

function clearBlurTimer(): void {
  if (blurTimer) {
    clearTimeout(blurTimer)
    blurTimer = null
  }
}

function openListbox(): void {
  clearBlurTimer()
  listboxOpen.value = true
  filterText.value = ''
  highlightIndex.value = 0
}

function onFocus(): void {
  openListbox()
}

function onInput(event: Event): void {
  listboxOpen.value = true
  filterText.value = (event.target as HTMLInputElement | null)?.value || ''
  highlightIndex.value = 0
}

function selectOption(value: string): void {
  emit('update:modelValue', value)
  listboxOpen.value = false
  void nextTick(() => inputRef.value?.focus({ preventScroll: true }))
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    const count = flatOptions.value.length
    if (!count) return
    listboxOpen.value = true
    const delta = event.key === 'ArrowDown' ? 1 : -1
    highlightIndex.value = (highlightIndex.value + delta + count) % count
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    if (listboxOpen.value && flatOptions.value.length) {
      const index = Math.min(Math.max(0, highlightIndex.value), flatOptions.value.length - 1)
      const chosen = flatOptions.value[index]
      if (chosen) selectOption(chosen.value)
      return
    }
    emit('submit')
    return
  }
  if (event.key === 'Tab') {
    listboxOpen.value = false
  } else if (event.key === 'Escape' && listboxOpen.value) {
    handleEscape(event)
  }
}

function onBlur(): void {
  clearBlurTimer()
  blurTimer = setTimeout(() => {
    blurTimer = null
    listboxOpen.value = false
  }, 120)
}

function closeListbox(): void {
  listboxOpen.value = false
  clearBlurTimer()
}

/** Call from parent capture-phase keydown handler before cancelling inline edit. */
function handleEscape(event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || !listboxOpen.value) return false
  const target = event.target as HTMLElement | null
  if (target !== inputRef.value && !inputRef.value?.contains(target || null)) return false
  listboxOpen.value = false
  event.preventDefault()
  event.stopPropagation()
  return true
}

onBeforeUnmount(closeListbox)

defineExpose({ handleEscape, closeListbox, openListbox })
</script>

<template>
  <div class="relative min-w-[150px] flex-1">
    <label :for="inputId" class="sr-only">{{ t('webui.detail.baseModelLabel', {}) }}</label>
    <input
      ref="inputRef"
      :id="inputId"
      v-model="draft"
      type="text"
      class="lm-inline-input w-full"
      data-inline-input="true"
      :data-testid="inputTestid"
      role="combobox"
      aria-autocomplete="list"
      :aria-controls="listboxId"
      :aria-expanded="listboxOpen ? 'true' : 'false'"
      :aria-activedescendant="listboxOpen && menuRows.some((r) => 'index' in r && r.index === highlightIndex) ? optionId(highlightIndex) : undefined"
      autocomplete="off"
      @focus="onFocus"
      @input="onInput"
      @keydown="onKeydown"
      @blur="onBlur"
    >
    <ul
      v-show="listboxOpen"
      :id="listboxId"
      role="listbox"
      class="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-line-strong bg-surface p-1 shadow-[var(--lm-menu-shadow)]"
      :data-testid="listTestid"
    >
      <template v-for="row in menuRows" :key="row.key">
        <li v-if="'header' in row" class="px-2 pb-0.5 pt-1.5 lm-t-label font-semibold text-subtle" role="presentation">{{ row.header }}</li>
        <li
          v-else
          :id="optionId(row.index)"
          role="option"
          :aria-selected="row.index === highlightIndex ? 'true' : 'false'"
          class="flex cursor-pointer items-center justify-between rounded-md px-2 py-1 text-xs text-ink-soft transition-colors"
          :class="row.index === highlightIndex ? 'bg-accent-soft text-accent' : 'hover:bg-hover'"
          :data-testid="optionTestid"
          :data-value="row.value"
          @mousedown.prevent
          @mouseenter="highlightIndex = row.index"
          @click="selectOption(row.value)"
        >
          <span class="truncate">{{ row.custom ? t('webui.detail.useCustomBaseModel', { value: row.value }) : row.value }}</span>
          <Star v-if="!row.custom && inferredBaseModels.includes(row.value)" :size="12" :stroke-width="2" class="ml-2 shrink-0 text-gold" aria-hidden="true" />
        </li>
      </template>
    </ul>
  </div>
</template>
