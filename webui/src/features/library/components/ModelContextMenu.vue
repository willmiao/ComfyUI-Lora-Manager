<script setup lang="ts">
import {
 computed } from 'vue'
import {
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  Gauge,
  Globe,
  Hash,
  Image as ImageIcon,
  Pencil,
  RotateCcw,
  RotateCw,
  RefreshCw,
  Send,
  Share2,
  Shield,
  Star,
  Tag,
  Trash2,
  Link2,
  Upload,
  WandSparkles,
  Zap,
} from '@lucide/vue'
import type { LoraModel } from '@/api/types'
import { recipeFromModel } from '@/api/recipeModelApi'
import { recipeLoraStats } from '@/features/recipes/recipeFormat'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { t } from '@/i18n'
import AppContextMenu from '@/components/AppContextMenu.vue'
import { buildCardMenuItems, cardMenuContext, type CardMenuActionId, type CardMenuIcon, type CardMenuItem } from '../modelActions'
import type { CardSendKind } from '../modelLibraryProfile'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    model: LoraModel | null
    favorite: boolean
    standalone?: boolean
    excluded?: boolean
    enrichState?: { disabled?: boolean; disabledReason?: string; hint?: string }
    menuTestId?: string
    sendKind?: CardSendKind
    supportsMoveOther?: boolean
    libraryKind?: string
  }>(),
  { standalone: false, excluded: false, enrichState: undefined, menuTestId: 'card-context-menu', sendKind: 'lora', supportsMoveOther: false, libraryKind: 'loras' },
)

const emit = defineEmits<{
  select: [id: CardMenuActionId]
  close: []
}>()

const ICONS: Record<CardMenuIcon, unknown> = {
  copy: Copy,
  star: Star,
  source: Globe,
  path: FolderOpen,
  file: FileText,
  hash: Hash,
  edit: Pencil,
  download: Download,
  updates: RotateCw,
  external: ExternalLink,
  folder: Folder,
  folderInput: FolderInput,
  send: Send,
  image: ImageIcon,
  shield: Shield,
  tag: Tag,
  refresh: RefreshCw,
  gauge: Gauge,
  trash: Trash2,
  eye: Eye,
  eyeOff: EyeOff,
  link: Link2,
  wand: WandSparkles,
  zap: Zap,
  restore: RotateCcw,
  share: Share2,
  upload: Upload,
}

function mapItems(items: CardMenuItem[]): ContextMenuActionItem[] {
  return items.map((item) => ({
    id: item.id,
    label: t(item.labelKey, item.params || {}),
    icon: item.icon ? ICONS[item.icon] : undefined,
    group: item.group,
    danger: item.danger,
    accent: item.accent,
    disabled: item.disabled,
    disabledReason: item.disabledReason,
    hint: item.hint,
    checked: item.checked,
    testid: item.testid || `card-menu-${item.id}`,
    children: item.children ? mapItems(item.children) : undefined,
  }))
}

const items = computed(() => {
  if (!props.model) return []
  let moveOtherLabel = ''
  if (props.supportsMoveOther) {
    const current = String(props.model.sub_type || 'checkpoint').toLowerCase()
    const other = current === 'diffusion_model' ? 'checkpoint' : 'diffusion_model'
    moveOtherLabel = t(`checkpoints.modelTypes.${other}`, {})
  }
  const recipe = props.libraryKind === 'recipes' ? recipeFromModel(props.model) : null
  const recipeStats = recipe ? recipeLoraStats(recipe) : null
  const recipePreviewUrl = String(recipe?.file_url || recipe?.file_path || '').toLowerCase()
  return mapItems(
    buildCardMenuItems({
      ...cardMenuContext(props.model, props.favorite, props.standalone, props.excluded, props.enrichState),
      sendKind: props.sendKind,
      moveOtherLabel,
      libraryKind: props.libraryKind,
      wildcardActive: Boolean(props.model.active),
      recipeNonExcluded: recipeStats?.nonExcluded,
      recipeDownloadableMissing: recipeStats?.downloadableMissingCount,
      recipeIsVideo: recipePreviewUrl.endsWith('.mp4') || recipePreviewUrl.endsWith('.webm'),
    }),
  )
})
</script>

<template>
  <AppContextMenu
    :open="open"
    :x="x"
    :y="y"
    :items="items"
    :menu-test-id="menuTestId"
    :test-id-prefix="'card-menu'"
    :width="248"
    @select="(id) => emit('select', id as CardMenuActionId)"
    @close="emit('close')"
  />
</template>
