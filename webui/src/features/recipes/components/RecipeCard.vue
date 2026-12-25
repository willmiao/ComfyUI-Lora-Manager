<script setup lang="ts">
import { computed } from 'vue'
import { Star, Send, Eye, EyeOff, Copy } from '@lucide/vue'
import MediaCard from '@/components/shared/MediaCard.vue'
import type { RecipeSummary } from '@/api/recipes'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { loraAvailability, recipePreviewUrl } from '../utils'

const props = withDefaults(defineProps<{
  item: RecipeSummary
  selectMode?: boolean
  selected?: boolean
  unblurred?: boolean
}>(), {
  selectMode: false,
  selected: false,
  unblurred: false,
})

const emit = defineEmits<{
  open: []
  'toggle-favorite': [item: RecipeSummary]
  send: [item: RecipeSummary]
  'copy-syntax': [item: RecipeSummary]
  'toggle-select': [id: string]
  'toggle-unblur': [id: string]
}>()

const ui = useUiStore()

const imageUrl = computed(() => recipePreviewUrl(props.item.file_url))

const badges = computed(() => {
  const list: { text: string; tone: 'accent' | 'neutral' }[] = []
  const bm = String(props.item.base_model || '').trim()
  if (bm && bm.length <= 28) list.push({ text: bm, tone: 'neutral' })
  if (props.item.has_workflow) {
    list.push({ text: t('modulePages.recipesWorkflowBadge', {}), tone: 'accent' })
  }
  return list
})

const loraBadge = computed(() => {
  const counts = loraAvailability(props.item.loras)
  if (!counts.total) return ''
  const params = { available: counts.available, total: counts.total }
  return t('modulePages.recipesLoraCountBadge', params)
})

const isMature = computed(() => Number(props.item.preview_nsfw_level || 0) >= 4)
const shouldBlur = computed(
  () => isMature.value && ui.settings.blur_mature_content !== false && !props.unblurred,
)
</script>

<template>
  <MediaCard
    :title="item.title || 'Untitled'"
    :image-url="imageUrl"
    :alt="item.title || ''"
    :badges="badges"
    :tags="(item.tags || []).slice(0, 3)"
    :blurred="shouldBlur"
    :selected="selected"
    :active="false"
    data-testid="recipe-card"
    @open="selectMode ? emit('toggle-select', item.id) : emit('open')"
  >
    <template #body>
      <div class="flex min-w-0 flex-col gap-1" data-testid="recipe-card-body">
        <div class="flex items-start justify-between gap-1.5">
          <div class="line-clamp-2 min-w-0 flex-1 text-[12.5px] font-semibold leading-snug text-ink" :title="item.title">
            {{ item.title }}
          </div>
          <button
            v-if="selectMode"
            type="button"
            class="grid size-6 shrink-0 place-items-center rounded-md border border-line-strong bg-surface"
            :class="selected ? 'border-accent bg-accent text-accent-ink' : 'text-muted'"
            :aria-label="item.title"
            data-testid="select-card-checkbox"
            @click.stop="emit('toggle-select', item.id)"
          >
            <span class="text-[11px] font-bold">{{ selected ? '✓' : '' }}</span>
          </button>
        </div>

        <div class="flex items-center justify-between gap-1.5">
          <div class="flex min-w-0 items-center gap-1.5">
            <span
              v-if="loraBadge"
              class="shrink-0 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-ink-soft"
              data-testid="lora-count-badge"
            >{{ loraBadge }}</span>
            <button
              v-if="shouldBlur"
              type="button"
              class="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] text-muted hover:text-ink"
              :title="t('modulePages.recipesUnblur', {})"
              :aria-label="t('modulePages.recipesUnblur', {})"
              data-testid="unblur-card-btn"
              @click.stop="emit('toggle-unblur', item.id)"
            >
              <Eye :size="11" aria-hidden="true" />
            </button>
            <button
              v-else-if="isMature"
              type="button"
              class="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] text-muted hover:text-ink"
              data-testid="reblur-card-btn"
              @click.stop="emit('toggle-unblur', item.id)"
            >
              <EyeOff :size="11" aria-hidden="true" />
            </button>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              class="grid size-7 place-items-center rounded-lg transition-colors hover:bg-hover"
              :class="item.favorite ? 'text-gold' : 'text-subtle hover:text-ink'"
              :aria-label="t('recipes.controls.favorites.action', {})"
              :title="t('recipes.controls.favorites.action', {})"
              :data-favorite="item.favorite ? 'true' : 'false'"
              data-testid="favorite-btn"
              @click.stop="emit('toggle-favorite', item)"
            >
              <Star :size="14" :fill="item.favorite ? 'currentColor' : 'none'" aria-hidden="true" />
            </button>

            <button
              type="button"
              class="inline-flex h-7 items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 text-[11.5px] font-medium text-ink-soft transition-colors hover:border-accent-border hover:text-accent"
              :title="t('recipes.actions.sendRecipe', {})"
              data-testid="send-card-btn"
              @click.stop="emit('send', item)"
            >
              <Send :size="12" aria-hidden="true" />
              <span class="sr-only">{{ t('recipes.actions.sendRecipe', {}) }}</span>
            </button>

            <button
              v-if="ui.standalone"
              type="button"
              class="grid size-7 place-items-center rounded-lg border border-line bg-surface text-muted hover:text-ink"
              :title="t('modulePages.recipesCopySyntax', {})"
              :aria-label="t('modulePages.recipesCopySyntax', {})"
              data-testid="copy-syntax-card-btn"
              @click.stop="emit('copy-syntax', item)"
            >
              <Copy :size="12" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </template>
  </MediaCard>
</template>
