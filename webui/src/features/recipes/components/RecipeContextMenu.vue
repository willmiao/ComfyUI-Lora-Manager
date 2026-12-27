<script setup lang="ts">
import { computed } from 'vue'
import {
  Copy,
  Download,
  Eye,
  FolderInput,
  Link2,
  RotateCcw,
  Send,
  Share2,
  Tag,
  Trash2,
  Upload,
} from '@lucide/vue'
import AppContextMenu from '@/components/AppContextMenu.vue'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { t } from '@/i18n'
import { NSFW_LEVELS } from '@/lib/nsfw'
import type { RecipeSummary } from '../recipeTypes'
import { recipeLoraStats } from '../recipeFormat'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    recipe: RecipeSummary | null
    standalone?: boolean
  }>(),
  { standalone: false },
)

const emit = defineEmits<{
  select: [id: string]
  close: []
}>()

const items = computed<ContextMenuActionItem[]>(() => {
  const recipe = props.recipe
  if (!recipe) return []
  const stats = recipeLoraStats(recipe)
  const previewUrl = String(recipe.file_url || recipe.file_path || '').toLowerCase()
  const isVideo = previewUrl.endsWith('.mp4') || previewUrl.endsWith('.webm')

  const ratingChildren: ContextMenuActionItem[] = [
    { id: `rating:${NSFW_LEVELS.PG}`, label: t('modals.contentRating.levels.pg', {}) },
    { id: `rating:${NSFW_LEVELS.PG13}`, label: t('modals.contentRating.levels.pg13', {}) },
    { id: `rating:${NSFW_LEVELS.R}`, label: t('modals.contentRating.levels.r', {}) },
    { id: `rating:${NSFW_LEVELS.X}`, label: t('modals.contentRating.levels.x', {}) },
    { id: `rating:${NSFW_LEVELS.XXX}`, label: t('modals.contentRating.levels.xxx', {}) },
  ]

  const menuItems: ContextMenuActionItem[] = [
    {
      id: 'rematch-metadata',
      testid: 'recipe-menu-rematch',
      label: t('webui.recipes.menu.rematch', {}),
      icon: Link2,
      group: 1,
    },
    {
      id: 'reimport-metadata',
      testid: 'recipe-menu-reimport',
      label: t('webui.recipes.menu.reimport', {}),
      icon: RotateCcw,
      group: 1,
    },
    {
      id: 'share-recipe',
      testid: 'recipe-menu-share',
      label: t('webui.recipes.menu.share', {}),
      icon: Share2,
      group: 2,
    },
    {
      id: 'copy-syntax',
      testid: 'recipe-menu-copy-syntax',
      label: t('webui.recipes.menu.copySyntax', {}),
      icon: Copy,
      group: 2,
    },
    {
      id: 'send-workflow',
      testid: 'recipe-menu-send-workflow',
      label: t('webui.recipes.menu.sendToWorkflow', {}),
      icon: Send,
      group: 2,
      disabled: stats.nonExcluded === 0 || props.standalone,
      ...(props.standalone ? { disabledReason: t('webui.workflow.unavailableStandalone', {}) } : {}),
      children: [
        { id: 'send-append', label: t('uiHelpers.nodeSelector.append', {}) },
        { id: 'send-replace', label: t('uiHelpers.nodeSelector.replace', {}) },
      ],
    },
  ]

  if (!props.standalone && !isVideo) {
    menuItems.push({
      id: 'send-image',
      testid: 'recipe-menu-send-image',
      label: t('webui.recipes.menu.sendImage', {}),
      icon: Upload,
      group: 2,
    })
  }

  menuItems.push({
    id: 'view-recipe',
    testid: 'recipe-menu-view-recipe',
    label: t('webui.recipes.menu.viewDetails', {}),
    icon: Eye,
    group: 3,
  })

  if (stats.downloadableMissingCount > 0) {
    menuItems.push({
      id: 'download-missing',
      testid: 'recipe-menu-download-missing',
      label: t('webui.recipes.downloadMissingLoRAs', {}),
      icon: Download,
      group: 3,
    })
  }

  menuItems.push(
    {
      id: 'set-rating',
      testid: 'recipe-menu-rating',
      label: t('webui.recipes.menu.contentRating', {}),
      icon: Tag,
      group: 4,
      children: ratingChildren,
    },
    {
      id: 'move',
      testid: 'recipe-menu-move',
      label: t('webui.recipes.menu.move', {}),
      icon: FolderInput,
      group: 5,
    },
    {
      id: 'delete',
      testid: 'recipe-menu-delete',
      label: t('webui.recipes.menu.delete', {}),
      icon: Trash2,
      danger: true,
      group: 6,
    },
  )

  return menuItems
})
</script>

<template>
  <AppContextMenu
    :open="open"
    :x="x"
    :y="y"
    :items="items"
    menu-test-id="recipe-context-menu"
    test-id-prefix="recipe-menu"
    :width="252"
    @select="(id) => emit('select', id)"
    @close="emit('close')"
  />
</template>
