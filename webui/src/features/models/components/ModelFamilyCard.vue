<script setup lang="ts">
import { computed } from 'vue'
import { Check, Eye, EyeOff, Heart, Layers, Copy } from '@lucide/vue'
import type { ModelItem, ModelModulePrefix } from '@/api/modelModules'
import MediaCard from '@/components/shared/MediaCard.vue'
import { runtime } from '@/runtime/adapter'
import { FALLBACK_PREVIEW_PATH } from '@/lib/media'
import { shouldBlurPreview } from '@/lib/nsfw'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { mt, shortSubtypeBadge } from '../i18n'

const props = withDefaults(
  defineProps<{
    item: ModelItem
    prefix: ModelModulePrefix
    bulkMode?: boolean
    selected?: boolean
  }>(),
  { bulkMode: false, selected: false },
)

const emit = defineEmits<{
  open: []
  toggleSelect: []
  toggleFavorite: []
  copyName: []
  toggleExclude: []
}>()

const ui = useUiStore()

const imageUrl = computed(() => {
  const raw = typeof props.item.preview_url === 'string' ? props.item.preview_url : ''
  return runtime.mediaUrl(raw || FALLBACK_PREVIEW_PATH)
})

const blurred = computed(() => shouldBlurPreview(props.item.preview_nsfw_level, ui.settings))

const badges = computed(() => {
  const out: { text: string; tone?: 'accent' | 'neutral' | 'warn' | 'danger' }[] = []
  if (props.item.base_model) out.push({ text: String(props.item.base_model), tone: 'neutral' })
  const shortSub = shortSubtypeBadge(props.item.sub_type)
  if (shortSub) out.push({ text: shortSub, tone: 'accent' })
  if (props.item.update_available) out.push({ text: mt('mfUpdateBadge'), tone: 'warn' })
  return out.slice(0, 3)
})

const copyLabel = computed(() => {
  if (props.prefix === 'checkpoints') return t('modelCard.actions.copyCheckpointName', {})
  return t('modelCard.actions.copyEmbeddingName', {})
})

function onOpen(): void {
  if (props.bulkMode) emit('toggleSelect')
  else emit('open')
}
</script>

<template>
  <MediaCard
    :title="item.model_name || item.file_name"
    :image-url="imageUrl"
    :alt="item.model_name"
    :blurred="blurred"
    :badges="badges"
    :tags="(item.tags || []).slice(0, 2)"
    :selected="selected"
    :active="selected"
    data-testid="mf-model-card"
    :data-file-path="item.file_path"
    @open="onOpen"
    @menu="onOpen"
  >
    <template #overlay>
      <div class="flex flex-col gap-1">
        <button
          type="button"
          class="grid size-7 place-items-center rounded-lg bg-black/70 text-white backdrop-blur-sm hover:bg-black/90"
          :title="mt('mfFavorite')"
          :aria-label="mt('mfFavorite')"
          data-testid="card-favorite-overlay"
          @click.stop="emit('toggleFavorite')"
        >
          <Heart :size="14" :class="item.favorite ? 'fill-rose-400 text-rose-400' : ''" />
        </button>
        <button
          type="button"
          class="grid size-7 place-items-center rounded-lg bg-black/70 text-white backdrop-blur-sm hover:bg-black/90"
          :title="copyLabel"
          :aria-label="copyLabel"
          data-testid="card-copy-name"
          @click.stop="emit('copyName')"
        >
          <Copy :size="13" />
        </button>
        <button
          v-if="item.exclude"
          type="button"
          class="grid size-7 place-items-center rounded-lg bg-black/70 text-white backdrop-blur-sm hover:bg-black/90"
          :title="mt('mfUnexclude')"
          :aria-label="mt('mfUnexclude')"
          data-testid="card-unexclude"
          @click.stop="emit('toggleExclude')"
        >
          <Eye :size="14" />
        </button>
        <button
          v-else
          type="button"
          class="grid size-7 place-items-center rounded-lg bg-black/70 text-white backdrop-blur-sm hover:bg-black/90"
          :title="mt('mfExclude')"
          :aria-label="mt('mfExclude')"
          data-testid="card-exclude"
          @click.stop="emit('toggleExclude')"
        >
          <EyeOff :size="13" />
        </button>
      </div>
    </template>

    <template #body>
      <div class="min-w-0 space-y-0.5 px-0.5">
        <div class="flex items-center justify-between gap-1.5">
          <div class="min-w-0 truncate text-[12.5px] font-semibold leading-snug text-ink" :title="item.model_name">
            {{ item.model_name }}
          </div>
          <button
            type="button"
            class="grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
            :class="item.favorite ? 'text-amber-500 hover:text-amber-500' : ''"
            :aria-pressed="item.favorite ? 'true' : 'false'"
            :aria-label="mt('mfFavorite')"
            :title="mt('mfFavorite')"
            data-testid="card-favorite"
            @click.stop="emit('toggleFavorite')"
          >
            <Heart :size="13" :class="item.favorite ? 'fill-amber-400 text-amber-400' : ''" />
          </button>
        </div>
        <div class="flex items-center justify-between gap-2 text-[11.5px] text-muted">
          <span v-if="item.file_name !== item.model_name" class="truncate font-mono text-[11px]" :title="item.file_name">{{ item.file_name }}</span>
          <span v-if="item.version_count && item.version_count > 1" class="inline-flex shrink-0 items-center gap-0.5" :title="mt('mfVersions')" data-testid="card-version-count">
            <Layers :size="11" /> {{ item.version_count }}
          </span>
          <span v-else-if="item.folder" class="shrink-0 truncate text-[11px]">{{ item.folder }}</span>
        </div>
        <div v-if="item.exclude" class="pt-0.5">
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-md border border-line-strong px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-hover"
            data-testid="card-unexclude-btn"
            @click.stop="emit('toggleExclude')"
          >
            <Eye :size="11" /> {{ mt('mfUnexclude') }}
          </button>
        </div>
        <div v-if="bulkMode" class="pt-0.5">
          <span
            class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
            :class="selected ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-muted'"
          >
            <Check v-if="selected" :size="11" />
          </span>
        </div>
      </div>
    </template>
  </MediaCard>
</template>
