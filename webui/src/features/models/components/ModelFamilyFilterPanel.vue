<script setup lang="ts">
import { ref } from 'vue'
import { Plus, X } from '@lucide/vue'
import { t } from '@/i18n'
import type { BaseModelFacet, TagFacet } from '@/api/modelModules'
import { mt } from '../i18n'

const props = defineProps<{
  baseModels: BaseModelFacet[]
  topTags: TagFacet[]
  selectedBaseModels: string[]
  tagInclude: string[]
  tagExclude: string[]
  tagLogic: 'any' | 'all'
}>()

const emit = defineEmits<{
  'update:selectedBaseModels': [value: string[]]
  'update:tagInclude': [value: string[]]
  'update:tagExclude': [value: string[]]
  'update:tagLogic': [value: 'any' | 'all']
  clear: []
}>()

const includeDraft = ref('')
const excludeDraft = ref('')

function toggleBaseModel(name: string): void {
  const next = props.selectedBaseModels.includes(name)
    ? props.selectedBaseModels.filter((item) => item !== name)
    : [...props.selectedBaseModels, name]
  emit('update:selectedBaseModels', next)
}

function addTag(target: 'include' | 'exclude', raw: string): void {
  const tag = raw.trim()
  if (!tag) return
  if (target === 'include') {
    if (!props.tagInclude.includes(tag)) emit('update:tagInclude', [...props.tagInclude, tag])
    includeDraft.value = ''
  } else {
    if (!props.tagExclude.includes(tag)) emit('update:tagExclude', [...props.tagExclude, tag])
    excludeDraft.value = ''
  }
}

function removeTag(target: 'include' | 'exclude', tag: string): void {
  if (target === 'include') emit('update:tagInclude', props.tagInclude.filter((item) => item !== tag))
  else emit('update:tagExclude', props.tagExclude.filter((item) => item !== tag))
}
</script>

<template>
  <div class="rounded-[12px] border border-line bg-surface p-3.5" data-testid="mf-filter-panel">
    <div class="grid gap-4 lg:grid-cols-2">
      <div>
        <p class="mb-2 text-[12px] font-semibold text-ink">{{ t('header.filter.baseModel', {}) }}</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="bm in baseModels"
            :key="bm.name"
            type="button"
            class="rounded-full border px-2.5 py-1 text-[11.5px] transition-colors"
            :class="selectedBaseModels.includes(bm.name)
              ? 'border-accent-border bg-accent-soft text-accent'
              : 'border-line bg-surface-2 text-ink-soft hover:border-line-strong'"
            :aria-pressed="selectedBaseModels.includes(bm.name)"
            data-testid="mf-filter-base-chip"
            @click="toggleBaseModel(bm.name)"
          >
            {{ bm.name }}<span v-if="bm.count" class="ml-1 text-muted">{{ bm.count }}</span>
          </button>
          <span v-if="!baseModels.length" class="text-[12px] text-muted">—</span>
        </div>
      </div>

      <div class="space-y-3">
        <div>
          <p class="mb-1.5 text-[12px] font-semibold text-ink">{{ mt('mfIncludeTags') }}</p>
          <form class="flex items-center gap-1.5" @submit.prevent="addTag('include', includeDraft)">
            <input
              v-model="includeDraft"
              type="text"
              :placeholder="mt('mfTagInputPlaceholder')"
              class="h-8 min-w-0 flex-1 rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[12px] text-ink outline-none focus:border-accent-border"
              data-testid="mf-tag-include-input"
            />
            <button type="submit" class="grid h-8 w-8 place-items-center rounded-lg border border-line text-ink-soft hover:bg-hover" :aria-label="t('common.actions.add', {})">
              <Plus :size="14" />
            </button>
          </form>
          <div class="mt-1.5 flex flex-wrap gap-1">
            <span
              v-for="tag in tagInclude"
              :key="`inc-${tag}`"
              class="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] text-accent"
            >
              {{ tag }}
              <button type="button" :aria-label="tag" data-testid="mf-tag-include-remove" @click="removeTag('include', tag)">
                <X :size="11" />
              </button>
            </span>
          </div>
          <div class="mt-1.5 flex flex-wrap gap-1">
            <button
              v-for="tg in topTags.slice(0, 12)"
              :key="`top-inc-${tg.tag}`"
              type="button"
              class="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] text-muted hover:text-ink"
              :disabled="tagInclude.includes(tg.tag)"
              data-testid="mf-top-tag-include"
              @click="addTag('include', tg.tag)"
            >
              + {{ tg.tag }}
            </button>
          </div>
        </div>

        <div>
          <p class="mb-1.5 text-[12px] font-semibold text-ink">{{ mt('mfExcludeTags') }}</p>
          <form class="flex items-center gap-1.5" @submit.prevent="addTag('exclude', excludeDraft)">
            <input
              v-model="excludeDraft"
              type="text"
              :placeholder="mt('mfTagInputPlaceholder')"
              class="h-8 min-w-0 flex-1 rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[12px] text-ink outline-none focus:border-accent-border"
              data-testid="mf-tag-exclude-input"
            />
            <button type="submit" class="grid h-8 w-8 place-items-center rounded-lg border border-line text-ink-soft hover:bg-hover" :aria-label="t('common.actions.add', {})">
              <Plus :size="14" />
            </button>
          </form>
          <div class="mt-1.5 flex flex-wrap gap-1">
            <span
              v-for="tag in tagExclude"
              :key="`exc-${tag}`"
              class="inline-flex items-center gap-1 rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[11.5px] text-danger"
            >
              {{ tag }}
              <button type="button" :aria-label="tag" data-testid="mf-tag-exclude-remove" @click="removeTag('exclude', tag)">
                <X :size="11" />
              </button>
            </span>
          </div>
        </div>
      </div>
    </div>

    <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
      <div class="flex items-center gap-2">
        <span class="text-[11.5px] text-muted">{{ mt('mfTagLogic') }}</span>
        <button
          type="button"
          class="rounded-lg border px-2.5 py-1 text-[11.5px]"
          :class="tagLogic === 'any' ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-ink-soft'"
          data-testid="mf-tag-logic-any"
          @click="emit('update:tagLogic', 'any')"
        >
          {{ t('header.filter.any', {}) }}
        </button>
        <button
          type="button"
          class="rounded-lg border px-2.5 py-1 text-[11.5px]"
          :class="tagLogic === 'all' ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-ink-soft'"
          data-testid="mf-tag-logic-all"
          @click="emit('update:tagLogic', 'all')"
        >
          {{ t('header.filter.all', {}) }}
        </button>
      </div>
      <button
        type="button"
        class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink hover:bg-hover"
        data-testid="mf-clear-filters"
        @click="emit('clear')"
      >
        {{ mt('mfClearFilters') }}
      </button>
    </div>
  </div>
</template>
