<script setup lang="ts">
import { computed } from 'vue'
import {
  Copy,
  Download,
  FolderInput,
  Image as ImageIcon,
  RefreshCw,
  Send,
  Share2,
  Star,
  Trash2,
} from '@lucide/vue'
import AppContextMenu from '@/components/AppContextMenu.vue'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { t } from '@/i18n'
import { recipeLoraStats } from '../recipeFormat'
import type { RecipeSummary } from '../recipeTypes'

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
  const hasLoras = stats.nonExcluded > 0
  const out: ContextMenuActionItem[] = [
    {
      id: 'send-recipe',
      label: t('webui.recipes.sendRecipe', {}),
      icon: Send,
      group: 1,
      disabled: !hasLoras,
      disabledReason: !hasLoras ? t('recipes.loraStatus.none', {}) : undefined,
      testid: 'recipe-menu-send',
      children: [
        { id: 'send-append', label: t('uiHelpers.nodeSelector.append', {}), testid: 'recipe-menu-send-append' },
        { id: 'send-replace', label: t('uiHelpers.nodeSelector.replace', {}), testid: 'recipe-menu-send-replace' },
      ],
    },
    {
      id: 'copy-syntax',
      label: t('webui.recipes.copySyntax', {}),
      icon: Copy,
      group: 1,
      disabled: !hasLoras,
      testid: 'recipe-menu-copy',
    },
  ]
  if (!props.standalone) {
    out.push({
      id: 'send-image',
      label: t('webui.recipes.sendImage', {}),
      icon: ImageIcon,
      group: 1,
      disabled: !recipe.file_path || /\.(mp4|webm)$/i.test(recipe.file_path || ''),
      testid: 'recipe-menu-send-image',
    })
  }
  out.push(
    {
      id: 'favorite',
      label: t(recipe.favorite ? 'webui.recipes.favoriteRemove' : 'webui.recipes.favoriteAdd', {}),
      icon: Star,
      group: 2,
      checked: Boolean(recipe.favorite),
      testid: 'recipe-menu-favorite',
    },
    {
      id: 'share',
      label: t('webui.recipes.shareLabel', {}),
      icon: Share2,
      group: 2,
      testid: 'recipe-menu-share',
    },
    {
      id: 'move',
      label: t('webui.recipes.moveToFolder', {}),
      icon: FolderInput,
      group: 2,
      testid: 'recipe-menu-move',
    },
  )
  if (stats.downloadableMissingCount > 0) {
    out.push({
      id: 'download-missing',
      label: t('webui.recipes.downloadMissingLoRAs', {}),
      icon: Download,
      group: 3,
      testid: 'recipe-menu-download-missing',
    })
  }
  out.push({
    id: 'rematch',
    label: t('webui.recipes.rematchSingle', {}),
    icon: RefreshCw,
    group: 3,
    testid: 'recipe-menu-rematch',
  })
  out.push({
    id: 'delete',
    label: t('common.actions.delete', {}),
    icon: Trash2,
    group: 4,
    danger: true,
    testid: 'recipe-menu-delete',
  })
  return out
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
    :width="248"
    @select="(id) => emit('select', id)"
    @close="emit('close')"
  />
</template>
