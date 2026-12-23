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
  FolderOpen,
  Gauge,
  Globe,
  Hash,
  Image as ImageIcon,
  Pencil,
  RefreshCw,
  Send,
  Shield,
  Star,
  Trash2,
  Link2,
} from '@lucide/vue'
import type { LoraModel } from '@/api/types'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { t } from '@/i18n'
import AppContextMenu from '@/components/AppContextMenu.vue'
import { buildCardMenuItems, cardMenuContext, type CardMenuActionId, type CardMenuIcon, type CardMenuItem } from '../modelActions'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    model: LoraModel | null
    favorite: boolean
    standalone?: boolean
    excluded?: boolean
}>(),
  { standalone: false },
)

const emit = defineEmits<{
  select: [id: CardMenuActionId]
  close: []
}>()

const ICONS: Record<CardMenuIcon, unknown> = {
  details: Eye,
  copy: Copy,
  star: Star,
  source: Globe,
  path: FolderOpen,
  file: FileText,
  hash: Hash,
  edit: Pencil,
  download: Download,
  external: ExternalLink,
  folder: Folder,
  send: Send,
  image: ImageIcon,
  shield: Shield,
  refresh: RefreshCw,
  gauge: Gauge,
  trash: Trash2,
  eyeOff: EyeOff,
  link: Link2,
}

function mapItems(items: CardMenuItem[]): ContextMenuActionItem[] {
  return items.map((item) => ({
    id: item.id,
    label: t(item.labelKey, item.params, item.fallback),
    icon: item.icon ? ICONS[item.icon] : undefined,
    group: item.group,
    danger: item.danger,
    disabled: item.disabled,
    disabledReason: item.disabledReason,
    hint: item.hint,
    checked: item.checked,
    testid: item.testid || `card-menu-${item.id}`,
    children: item.children ? mapItems(item.children) : undefined,
  }))
}

const items = computed(() => {
  const mapped = props.model ? mapItems(buildCardMenuItems(cardMenuContext(props.model, props.favorite, props.standalone))) : []
  if (!props.excluded) return mapped
  return mapped.map((item) =>
    item.id === 'exclude'
      ? { ...item, id: 'restore', label: t('loras.contextMenu.restoreModel', {}, 'Restore Model'), testid: 'card-menu-restore', danger: false }
      : item,
  )
})
</script>

<template>
  <AppContextMenu
    :open="open"
    :x="x"
    :y="y"
    :items="items"
    :menu-test-id="'card-context-menu'"
    :test-id-prefix="'card-menu'"
    :width="248"
    @select="(id) => emit('select', id as CardMenuActionId)"
    @close="emit('close')"
  />
</template>
