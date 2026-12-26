<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Copy, EyeOff, Layers, Share2, Send, Star, Workflow } from '@lucide/vue'
import { blurAmount, shouldBlurPreview } from '@/lib/nsfw'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'
import { t } from '@/i18n'
import { recipeLoraStats } from '../recipeFormat'
import type { RecipeSummary } from '../recipeTypes'

const props = withDefaults(
  defineProps<{
    recipe: RecipeSummary
    masonry?: boolean
    bulkMode?: boolean
    selected?: boolean
  }>(),
  { masonry: false, bulkMode: false, selected: false },
)

const emit = defineEmits<{
  open: [recipe: RecipeSummary]
  toggleSelect: [recipe: RecipeSummary]
  contextMenu: [recipe: RecipeSummary, event: MouseEvent]
  favorite: [recipe: RecipeSummary]
  share: [recipe: RecipeSummary]
  send: [recipe: RecipeSummary]
  copySyntax: [recipe: RecipeSummary]
}>()

const ui = useUiStore()
const stats = computed(() => recipeLoraStats(props.recipe))
const nsfwRevealed = ref(false)
const imgFailed = ref(false)
const favoriteBusy = ref(false)

const blurActive = computed(() => shouldBlurPreview(props.recipe.preview_nsfw_level, ui.settings) && !nsfwRevealed.value)
const blurVars = computed(() => (blurActive.value ? { '--lm-blur-px': `${blurAmount(ui.settings)}px` } : undefined))

const imageSrc = computed(() => {
  if (!imgFailed.value && props.recipe.file_url) return runtime.mediaUrl(props.recipe.file_url)
  return runtime.assetUrl('images/no-preview.png')
})

watch(
  () => props.recipe.preview_nsfw_level,
  () => {
    nsfwRevealed.value = false
  },
)

function activate(): void {
  if (props.bulkMode) emit('toggleSelect', props.recipe)
  else emit('open', props.recipe)
}

function onCoverClick(event: MouseEvent): void {
  if (blurActive.value) {
    event.stopPropagation()
    nsfwRevealed.value = true
  }
}

function onCardKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    activate()
  }
}

function onDragStart(event: DragEvent): void {
  if (props.bulkMode || !event.dataTransfer) return
  event.dataTransfer.setData('application/x-lm-recipe-id', props.recipe.id)
  event.dataTransfer.setData('text/plain', props.recipe.id)
  event.dataTransfer.effectAllowed = 'move'
}

function onPreviewError(): void {
  if (!imgFailed.value) imgFailed.value = true
}

const loraCountLabel = computed(() => {
  if (stats.value.nonExcluded === 0) return '0'
  return `${stats.value.ready}/${stats.value.nonExcluded}`
})

const loraTip = computed(() => {
  const params = { missing: String(stats.value.missing + stats.value.deleted), total: String(stats.value.nonExcluded) }
  return t('recipes.loraStatus.missing', params)
})
</script>

<template>
  <article
    class="lm-model-card model-card group relative flex min-w-0 cursor-pointer select-none flex-col gap-[6px]"
    :class="{ 'is-selected': bulkMode && selected }"
    role="button"
    tabindex="0"
    :aria-label="recipe.title"
    :aria-pressed="bulkMode ? (selected ? 'true' : 'false') : undefined"
    :data-bulk-mode="bulkMode ? 'true' : 'false'"
    :data-selected="bulkMode && selected ? 'true' : 'false'"
    data-testid="recipe-card"
    :data-recipe-id="recipe.id"
    :draggable="!bulkMode"
    @dragstart="onDragStart"
    @click="activate"
    @keydown="onCardKeydown"
    @contextmenu.prevent="emit('contextMenu', recipe, $event)"
  >
    <div
      class="lm-card-cover relative w-full overflow-hidden rounded-xl border bg-[var(--lm-media-bg)] transition-shadow"
      :class="[masonry ? '' : 'aspect-[4/5]', bulkMode && selected ? 'ring-2 ring-accent ring-offset-0' : 'border-[var(--lm-media-border)]']"
      data-testid="recipe-card-cover"
      @click="onCoverClick"
    >
      <img
        v-if="!masonry"
        class="lm-card-media"
        :class="{ 'is-blurred': blurActive }"
        :src="imageSrc"
        :alt="recipe.title"
        :style="blurVars"
        loading="lazy"
        decoding="async"
        draggable="false"
        data-testid="recipe-card-image"
        @error="onPreviewError"
      />
      <img
        v-else
        class="recipe-masonry-media"
        :class="{ 'is-blurred': blurActive }"
        :src="imageSrc"
        :alt="recipe.title"
        :style="blurVars"
        loading="lazy"
        decoding="async"
        draggable="false"
        data-testid="recipe-card-image"
        @error="onPreviewError"
      />

      <!-- Top-left embedded workflow chip (no constant RECIPE badge) -->
      <span
        v-if="recipe.has_workflow"
        class="pointer-events-none absolute left-2 top-2 inline-flex size-6 items-center justify-center rounded-md bg-black/65 text-white shadow-sm backdrop-blur-[2px]"
        :title="t('webui.recipes.embeddedWorkflowLabel', {})"
        :aria-label="t('webui.recipes.embeddedWorkflowLabel', {})"
        data-testid="recipe-workflow-chip"
      >
        <Workflow :size="13" :stroke-width="2" aria-hidden="true" />
      </span>

      <!-- Blur eye overlay -->
      <span
        v-if="blurActive"
        class="pointer-events-none absolute inset-0 grid place-items-center text-white/90"
        aria-hidden="true"
      >
        <span class="grid size-9 place-items-center rounded-full bg-black/45 backdrop-blur-sm">
          <EyeOff :size="17" aria-hidden="true" />
        </span>
      </span>

      <!-- Bulk selection checkbox -->
      <button
        v-if="bulkMode"
        type="button"
        class="absolute left-2 top-2 z-10 grid size-6 place-items-center rounded-md border transition-colors"
        :class="selected ? 'border-accent bg-accent text-accent-ink' : 'border-white/70 bg-black/45 text-transparent hover:bg-black/65'"
        :aria-label="recipe.title"
        :aria-pressed="selected ? 'true' : 'false'"
        data-testid="recipe-card-select-checkbox"
        @click.stop="emit('toggleSelect', recipe)"
      >
        <Check :size="14" :stroke-width="3" aria-hidden="true" />
      </button>

      <!-- Favorited indicator (always visible when active) -->
      <button
        v-if="recipe.favorite && !bulkMode"
        type="button"
        class="absolute right-2 top-2 z-10 grid size-7 place-items-center rounded-full bg-black/55 text-amber-300 backdrop-blur-sm transition hover:bg-black/75"
        :aria-label="t('webui.recipes.favoriteRemove', {})"
        :aria-pressed="'true'"
        :title="t('webui.recipes.favoriteRemove', {})"
        data-testid="recipe-card-favorite-active"
        @click.stop="!favoriteBusy && emit('favorite', recipe)"
      >
        <Star :size="14" class="fill-current" aria-hidden="true" />
      </button>

      <!-- Hover action capsule -->
      <div
        v-if="!bulkMode"
        class="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex items-center justify-center opacity-0 transition-opacity duration-150 focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
      >
        <div class="flex items-center gap-0.5 rounded-full border border-white/15 bg-black/75 p-1 text-white shadow-lg backdrop-blur-md">
          <button
            type="button"
            class="grid size-7 place-items-center rounded-full transition hover:bg-white/15"
            :class="recipe.favorite ? 'text-amber-300' : ''"
            :aria-label="t(recipe.favorite ? 'webui.recipes.favoriteRemove' : 'webui.recipes.favoriteAdd', {})"
            :title="t(recipe.favorite ? 'webui.recipes.favoriteRemove' : 'webui.recipes.favoriteAdd', {})"
            data-testid="recipe-action-favorite"
            @click.stop="emit('favorite', recipe)"
          >
            <Star :size="14" :class="recipe.favorite ? 'fill-current' : ''" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-full transition hover:bg-white/15"
            :aria-label="t('webui.recipes.shareLabel', {})"
            :title="t('webui.recipes.shareLabel', {})"
            data-testid="recipe-action-share"
            @click.stop="emit('share', recipe)"
          >
            <Share2 :size="14" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-full transition hover:bg-white/15 disabled:opacity-40"
            :disabled="!stats.nonExcluded"
            :aria-label="t('webui.recipes.sendRecipe', {})"
            :title="stats.nonExcluded ? t('webui.recipes.sendRecipe', {}) : t('recipes.loraStatus.none', {})"
            data-testid="recipe-action-send"
            @click.stop="emit('send', recipe)"
          >
            <Send :size="14" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-full transition hover:bg-white/15 disabled:opacity-40"
            :disabled="!stats.nonExcluded"
            :aria-label="t('webui.recipes.copySyntax', {})"
            :title="t('webui.recipes.copySyntax', {})"
            data-testid="recipe-action-copy"
            @click.stop="emit('copySyntax', recipe)"
          >
            <Copy :size="14" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>

    <div class="min-w-0 px-0.5">
      <h3 class="m-0 truncate text-[13px] font-medium leading-snug text-ink" :title="recipe.title">{{ recipe.title }}</h3>
      <div class="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] leading-tight text-muted">
        <span class="truncate">{{ recipe.base_model || '—' }}</span>
        <span
          class="flex flex-none items-center gap-1 font-mono text-[11px]"
          :class="stats.missing || stats.deleted ? 'text-amber' : 'text-muted'"
          :title="loraTip"
          data-testid="recipe-card-lora-count"
        >
          <Layers :size="11" :stroke-width="1.8" aria-hidden="true" />
          <span>{{ loraCountLabel }}</span>
        </span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.lm-card-media {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  user-select: none;
  transition: filter 180ms ease, transform 220ms ease;
}
.lm-card-media.is-blurred {
  filter: blur(var(--lm-blur-px, 8px));
  transform: scale(1.06);
}
.recipe-masonry-media {
  display: block;
  width: 100%;
  height: auto;
  user-select: none;
  transition: filter 180ms ease;
}
.recipe-masonry-media.is-blurred {
  filter: blur(var(--lm-blur-px, 8px));
}
</style>
