<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTriggerFocusRestore } from '@/lib/triggerFocus'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  BadgeCheck,
  Bell,
  BookOpen,
  ChartColumn,
  Check,
  ChevronDown,
  Code,
  Heart,
  Layers,
  LifeBuoy,
  Menu,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  ScrollText,
  Settings,
  Shapes,
  Shuffle,
  SlidersHorizontal,
  Stethoscope,
  Sun,
  Workflow,
  X,
  Filter,
} from '@lucide/vue'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
} from 'reka-ui'
import { i18nState, t } from '@/i18n'
import { useUiStore, type SearchOptions } from '@/stores/ui'
import { useAppUpdateStore } from '@/stores/appUpdate'
import { useStartupGateStore } from '@/stores/startupGate'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { switchWebuiUiMode } from '@/lib/uiModeSwitch'
import TaskCenterPanel from '@/components/TaskCenterPanel.vue'
import type { ThemeMode } from '@/runtime/theme'
import { THEME_PRESETS } from '@/runtime/themePresets'
import { buildLibraryQuery, firstQueryString, readLibraryFilters } from '@/features/library/libraryQuery'
import { activeFilterCount } from '@/features/library/filterState'
import { getModelLibraryProfile } from '@/features/library/modelLibraryProfile'
import { libraryPluralNoun } from '@/features/library/libraryNounCopy'
import ThemePresetPicker from '@/components/ThemePresetPicker.vue'

const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const appUpdate = useAppUpdateStore()
const toastStore = useToastStore()
const taskStore = useTaskStore()

const uiModeSwitching = ref(false)

function onBrandCheckUpdates(): void {
  appUpdate.openDialog()
}

async function onBrandNewUiSwitchSelect(): Promise<void> {
  if (uiModeSwitching.value) return
  uiModeSwitching.value = true
  try {
    // This shell is always the new UI; the switch writes the cookie preference
    // and reloads, and classic pages offer the reverse toggle.
    await switchWebuiUiMode('legacy')
  } catch (error) {
    const message = (error as Error)?.message || String(error)
    toastStore.error(t('toast.settings.settingSaveFailed', { message }))
  } finally {
    uiModeSwitching.value = false
  }
}
const taskCenterOpen = computed({
  get: () => ui.taskCenterOpen,
  set: (value: boolean) => {
    ui.taskCenterOpen = value
  },
})
const taskCenterWrap = ref<HTMLElement | null>(null)
const taskCenterTriggerLabel = computed(() => {
  const base = t('header.actions.tasks', {})
  return taskStore.activeCount > 0
    ? `${base}, ${t('webui.tasks.tabActive', {})}: ${taskStore.activeCount}`
    : base
})
const taskCenterLiveStatus = computed(() => {
  const count = taskStore.activeCount
  if (!count) return ''
  const noun = count === 1 ? t('webui.tasks.taskOne', {}) : t('webui.tasks.taskMany', {})
  return `${t('webui.tasks.title', {})}: ${count} ${noun}`
})

function onTaskCenterOutsidePointerDown(event: PointerEvent): void {
  if (!taskCenterWrap.value) return
  if (event.target instanceof Node && taskCenterWrap.value.contains(event.target)) return
  taskCenterOpen.value = false
}

watch(taskCenterOpen, (open) => {
  taskStore.setTemporaryCollapsed('task-center', open)
  if (open) {
    // Keep the bottom-right TaskDock collapsed while the Bell TaskCenter is open, without
    // overwriting the user's own collapse preference.
    document.addEventListener('pointerdown', onTaskCenterOutsidePointerDown, true)
  } else {
    document.removeEventListener('pointerdown', onTaskCenterOutsidePointerDown, true)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onTaskCenterOutsidePointerDown, true)
})
const headerFilterCount = computed(() => {
  if (!isLibrary.value) return 0
  return activeFilterCount(readLibraryFilters(route.query))
})

interface NavItem {
  key: string
  path: string
  labelKey: string
  fallback: string
  icon: typeof Layers
  current?: boolean
  settingKey?: keyof typeof ui.settings
}

const allNavItems: NavItem[] = [
  { key: 'loras', path: '/loras', labelKey: 'header.navigation.loras', fallback: 'LoRAs', icon: Layers },
  { key: 'recipes', path: '/recipes', labelKey: 'header.navigation.recipes', fallback: 'Recipes', icon: BookOpen },
  { key: 'checkpoints', path: '/checkpoints', labelKey: 'header.navigation.checkpoints', fallback: 'Checkpoints', icon: BadgeCheck },
  { key: 'embeddings', path: '/embeddings', labelKey: 'header.navigation.embeddings', fallback: 'Embeddings', icon: Code },
  { key: 'other', path: '/other', labelKey: 'header.navigation.other', fallback: 'Other', icon: Shapes, settingKey: 'enable_other_models' },
  { key: 'workflows', path: '/workflows', labelKey: 'header.navigation.workflows', fallback: 'Workflows', icon: Workflow, settingKey: 'enable_workflows' },
  { key: 'wildcards', path: '/wildcards', labelKey: 'header.navigation.wildcards', fallback: 'Wildcards', icon: Shuffle, settingKey: 'enable_wildcards' },
  { key: 'statistics', path: '/statistics', labelKey: 'header.navigation.statistics', fallback: 'Stats', icon: ChartColumn },
]

const navItems = computed(() =>
  allNavItems
    .filter((item) => {
      if (!item.settingKey) return true
      // Legacy hides a module only when the setting is explicitly disabled.
      return ui.settings[item.settingKey] !== false
    })
    .map((item) => ({ ...item, current: route.path === item.path })),
)

function navLabel(item: Pick<NavItem, 'labelKey' | 'fallback'>): string {
  return t(item.labelKey, {}, item.fallback)
}

const isLibrary = computed(
  () =>
    Boolean(route.meta?.apiPrefix) ||
    Boolean(route.meta?.recipePage) ||
    route.path === '/loras' ||
    route.path === '/checkpoints' ||
    route.path === '/embeddings',
)
const isRecipePage = computed(() => route.meta?.apiPrefix === 'recipes' || route.path === '/recipes')
const headerApiPrefix = computed(() => {
  if (isRecipePage.value) return 'recipes'
  const metaPrefix = route.meta?.apiPrefix
  if (typeof metaPrefix === 'string' && metaPrefix) return metaPrefix
  return route.path.split('/').filter(Boolean)[0] || 'loras'
})
const headerProfile = computed(() => getModelLibraryProfile(headerApiPrefix.value))

const searchPlaceholder = computed(() => {
  if (ui.excludedModeActive) return t('webui.excluded.searchPlaceholder', {})
  if (isRecipePage.value) return t('webui.recipes.searchPlaceholder', {})
  if (headerApiPrefix.value === 'loras') return t('webui.search.placeholder', {})
  return t('webui.search.placeholderNoun', { type: libraryPluralNoun(headerApiPrefix.value) })
})

const filterTitle = computed(() => {
  // Dedicated titles match legacy header.html `filter_title_key` and avoid "Models" wording.
  switch (headerApiPrefix.value) {
    case 'recipes':
      return t('recipes.filter.title', {})
    case 'workflows':
      return t('workflows.filter.title', {})
    case 'wildcards':
      return t('wildcards.filter.title', {})
    case 'loras':
      return t('header.filter.title', {})
    default:
      return t('header.filter.titleNoun', { type: libraryPluralNoun(headerApiPrefix.value) })
  }
})

// Collapse nav labels based on measured space instead of a fixed breakpoint so
// enabled-module count, locale text length, font scaling and zoom all fit safely.
const MOBILE_NAV_MEDIA = '(max-width: 920px)'
const EXPAND_LABEL_SLACK_PX = 8
type NavLayoutMode = 'comfortable' | 'dense' | 'compact'
const headerEl = ref<HTMLElement | null>(null)
const navLayoutMode = ref<NavLayoutMode>('comfortable')
let navMeasureFrame: number | null = null
let headerResizeObserver: ResizeObserver | null = null

function measureNavTier(
  header: HTMLElement,
  tierClass: string,
): { needed: number; available: number } | null {
  const leftGroup = header.querySelector<HTMLElement>('.header-left')
  const rightGroup = header.querySelector<HTMLElement>('.header-right')
  if (!leftGroup || !rightGroup) return null
  const style = getComputedStyle(header)
  const horizontalPadding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
  const columnGap = parseFloat(style.columnGap) || 0
  const available = header.getBoundingClientRect().width - horizontalPadding
  if (available <= 0) return null

  // Synchronous measurement restores classes before paint, so there is no flicker.
  header.classList.add(tierClass)
  try {
    const needed =
      leftGroup.getBoundingClientRect().width +
      rightGroup.getBoundingClientRect().width +
      columnGap
    return { needed, available }
  } finally {
    header.classList.remove(tierClass)
  }
}

function updateNavLabelMode(): void {
  const header = headerEl.value
  if (!header) return
  if (window.matchMedia(MOBILE_NAV_MEDIA).matches) {
    navLayoutMode.value = 'comfortable'
    return
  }
  const comfort = measureNavTier(header, 'app-header--measure-comfortable')
  const dense = measureNavTier(header, 'app-header--measure-dense')
  if (!comfort || !dense) return

  const mode = navLayoutMode.value
  if (comfort.needed <= comfort.available - (mode === 'comfortable' ? 0 : EXPAND_LABEL_SLACK_PX)) {
    navLayoutMode.value = 'comfortable'
  } else if (dense.needed <= dense.available - (mode === 'compact' ? EXPAND_LABEL_SLACK_PX : 0)) {
    navLayoutMode.value = 'dense'
  } else {
    navLayoutMode.value = 'compact'
  }
}

function scheduleNavLabelMeasure(): void {
  if (navMeasureFrame !== null) return
  navMeasureFrame = window.requestAnimationFrame(() => {
    navMeasureFrame = null
    updateNavLabelMode()
  })
}

watch(
  [
    navItems,
    isLibrary,
    () => route.path,
    () => ui.duplicatesModeActive,
    () => ui.excludedModeActive,
    () => appUpdate.shouldShowUpdateDot,
    headerFilterCount,
    () => i18nState.locale,
    () => i18nState.messages,
  ],
  () => {
    void nextTick(updateNavLabelMode)
  },
)

onMounted(() => {
  updateNavLabelMode()
  window.addEventListener('resize', scheduleNavLabelMeasure)
  if (typeof ResizeObserver !== 'undefined' && headerEl.value) {
    headerResizeObserver = new ResizeObserver(scheduleNavLabelMeasure)
    headerResizeObserver.observe(headerEl.value)
  }
  void document.fonts?.ready.then(scheduleNavLabelMeasure)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', scheduleNavLabelMeasure)
  headerResizeObserver?.disconnect()
  headerResizeObserver = null
  if (navMeasureFrame !== null) {
    window.cancelAnimationFrame(navMeasureFrame)
    navMeasureFrame = null
  }
})

function navItemLink(item: NavItem) {
  return { path: item.path }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
const searchInput = ref<HTMLInputElement | null>(null)
const queryText = ref(firstQueryString(route.query.q))
let searchTimer: ReturnType<typeof setTimeout> | null = null

const routeSearch = computed(() => firstQueryString(route.query.q))

watch(routeSearch, (value) => {
  if (value !== queryText.value) queryText.value = value
})

function commitSearch(value: string): void {
  if (!isLibrary.value) return
  if (isRecipePage.value) {
    const next: Record<string, string | string[]> = {}
    for (const [key, raw] of Object.entries(route.query)) {
      if (typeof raw === 'string') next[key] = raw
      else if (Array.isArray(raw)) next[key] = raw.filter((item): item is string => typeof item === 'string')
    }
    const trimmed = value.trim()
    if (trimmed) next.q = trimmed
    else delete next.q
    void router.replace({ path: route.path, query: next, hash: route.hash })
    return
  }
  const next = buildLibraryQuery(route.query, { search: value })
  void router.replace({ path: route.path, query: next, hash: route.hash })
}

function flushSearch(): void {
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
  if (ui.excludedModeActive) return
  commitSearch(queryText.value)
}

function onSearchInput(event: Event): void {
  if (ui.excludedModeActive) {
    ui.excludedSearchDraft = (event.target as HTMLInputElement).value
    return
  }
  queryText.value = (event.target as HTMLInputElement).value
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    searchTimer = null
    commitSearch(queryText.value)
  }, 260)
}

function onSearchKeydown(event: KeyboardEvent): void {
  if (ui.excludedModeActive) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (ui.excludedSearchDraft) ui.excludedSearchDraft = ''
      else searchInput.value?.blur()
    } else if (event.key === 'Enter') {
      event.preventDefault()
    }
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    flushSearch()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    if (queryText.value) {
      queryText.value = ''
      flushSearch()
    } else {
      searchInput.value?.blur()
    }
  }
}

function clearSearch(): void {
  if (ui.excludedModeActive) {
    ui.excludedSearchDraft = ''
    searchInput.value?.focus()
    return
  }
  queryText.value = ''
  flushSearch()
  searchInput.value?.focus()
}

const startupGate = useStartupGateStore()
const searchBlockedByStartup = computed(() => {
  const pageType = typeof route.meta?.pageType === 'string' ? route.meta.pageType : ''
  return Boolean(pageType) && startupGate.moduleGateMode(pageType) === 'initializing'
})

function focusSearch(): void {
  if (!isLibrary.value || searchBlockedByStartup.value) return
  searchInput.value?.focus()
  searchInput.value?.select()
}

const isApplePlatform =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
const searchShortcutLabel = isApplePlatform ? '⌘F' : 'Ctrl+F'

function onGlobalKeydown(event: KeyboardEvent): void {
  if (!isLibrary.value || event.defaultPrevented) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    if (ui.excludedModeActive) {
      if (document.querySelector('[aria-modal="true"], [role="alertdialog"], [data-testid="folder-inline-dialog"]')) return
      event.preventDefault()
      focusSearch()
      return
    }
    if (ui.duplicatesModeActive) return
    if (document.querySelector('[aria-modal="true"], [role="alertdialog"], [data-testid="folder-inline-dialog"]')) return
    event.preventDefault()
    focusSearch()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  if (searchTimer) clearTimeout(searchTimer)
})

// ---------------------------------------------------------------------------
// Search options
// ---------------------------------------------------------------------------
const searchOptionItems: { key: keyof SearchOptions; labelKey: string; fallback: string }[] = [
  { key: 'filename', labelKey: 'header.search.filters.filename', fallback: 'Filename' },
  { key: 'modelname', labelKey: 'header.search.filters.modelname', fallback: 'Model name' },
  { key: 'tags', labelKey: 'header.search.filters.tags', fallback: 'Tags' },
  { key: 'creator', labelKey: 'header.search.filters.creator', fallback: 'Creator' },
  { key: 'triggerWords', labelKey: 'header.search.filters.triggerWords', fallback: 'Trigger words' },
]

function toggleSearchOption(key: keyof SearchOptions): void {
  ui.setSearchOption(key, !ui.searchOptions[key])
}

// Legacy header.html only offers trigger-word search on LoRAs; other pages' items
// do not carry trigger words. This only hides the toggle, leaving saved flags intact.
const visibleSearchOptionItems = computed(() =>
  searchOptionItems.filter((option) => option.key !== 'triggerWords' || headerProfile.value.supportsTriggerWords),
)

// ---------------------------------------------------------------------------
// Theme menu
// ---------------------------------------------------------------------------
const themeOptions: { value: ThemeMode; labelKey: string; fallback: string; icon: typeof Sun }[] = [
  { value: 'light', labelKey: 'header.theme.light', fallback: 'Light', icon: Sun },
  { value: 'dark', labelKey: 'header.theme.dark', fallback: 'Dark', icon: Moon },
  { value: 'auto', labelKey: 'header.theme.auto', fallback: 'Auto', icon: Monitor },
]

const themeButtonIcon = computed(() => {
  if (ui.themeMode === 'light') return Sun
  if (ui.themeMode === 'dark') return Moon
  return Monitor
})

function onThemeSelect(value: unknown): void {
  if (value === 'light' || value === 'dark' || value === 'auto') ui.setThemeMode(value)
}

const currentPresetLabel = computed(() => {
  const preset = THEME_PRESETS.find((item) => item.id === ui.themePreset)
  return preset ? t(preset.labelKey, {}) : t('header.theme.default', {})
})

// ---------------------------------------------------------------------------
// Legacy bridges for controls that are not migrated yet
// ---------------------------------------------------------------------------

const {
  triggerEl: searchOptionsTriggerEl,
  onTriggerKeydown: onSearchOptionsTriggerKeydown,
  onTriggerPointerdown: onSearchOptionsTriggerPointerdown,
  onCloseAutoFocus: onSearchOptionsCloseAutoFocus,
} = useTriggerFocusRestore()
const {
  triggerEl: themeMenuTriggerEl,
  onTriggerKeydown: onThemeMenuTriggerKeydown,
  onTriggerPointerdown: onThemeMenuTriggerPointerdown,
  onCloseAutoFocus: onThemeMenuCloseAutoFocus,
} = useTriggerFocusRestore()

function onMobileNavSelect(item: (typeof navItems.value)[number]): void {
  void router.push(navItemLink(item))
}
</script>

<template>
  <!-- Stacking context must sit above card badges (z-40) and touch menu (z-45) so inline header panels like TaskCenter are not overlapped. -->
  <header
    ref="headerEl"
    class="app-header relative z-[60] flex h-[58px] flex-none items-center justify-between gap-3.5 border-b border-line bg-header px-5"
    :class="{
      'app-header--nav-dense': navLayoutMode === 'dense',
      'app-header--nav-compact': navLayoutMode === 'compact',
    }"
    :data-nav-mode="navLayoutMode"
  >
    <div class="header-left flex min-w-0 items-center gap-4">
      <DropdownMenuRoot>
        <DropdownMenuTrigger as-child>
          <button
            type="button"
            class="brand-menu-trigger -ml-2 flex h-9 flex-none items-center gap-2 rounded-lg bg-transparent px-2 select-none outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-hover"
            :aria-label="t('header.appTitle', {})"
            :title="appUpdate.shouldShowUpdateDot ? t('webui.settings.updateAvailableLabel', {}) : t('common.actions.menu', {})"
            data-testid="brand-menu-trigger"
          >
            <svg class="brand-mark" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
              <rect class="brand-mark-bg" width="26" height="26" rx="7" />
              <path class="brand-mark-glyph" d="M7.2 6.3h4.6v8.74h2.3l4.56 4.56H7.2Z" />
            </svg>
            <span class="brand-name whitespace-nowrap lm-t-brand font-semibold tracking-[-0.015em] text-ink-strong">LoRA Manager</span>
            <span v-if="appUpdate.shouldShowUpdateDot" class="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" data-testid="brand-menu-update-dot" />
            <ChevronDown class="brand-menu-caret -ml-0.5 text-muted" :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent
            align="start"
            :side-offset="8"
            :collision-padding="10"
            class="z-[70] w-max min-w-[208px] max-w-[min(320px,calc(100vw-24px))] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]"
            data-testid="brand-menu-panel"
          >
            <DropdownMenuItem
              role="menuitemcheckbox"
              aria-checked="true"
              :disabled="uiModeSwitching"
              class="flex h-9 cursor-pointer select-none items-center justify-between gap-3 rounded-lg px-2.5 lm-t-base text-ink outline-none data-[disabled]:cursor-default data-[disabled]:opacity-60 data-[highlighted]:bg-hover"
              :title="t('settings.webuiUiMode.help', {})"
              data-testid="brand-menu-new-ui-switch"
              @select.prevent="onBrandNewUiSwitchSelect"
            >
              <span class="flex items-center gap-2">
                <span class="font-medium">{{ t('webui.settings.uiModeNext', {}) }}</span>
                <span class="inline-flex items-center rounded-[4px] bg-accent-soft px-1.5 py-0.5 lm-t-micro font-semibold leading-none text-accent">
                  {{ t('webui.settings.uiModeBeta', {}) }}
                </span>
              </span>
              <span
                aria-hidden="true"
                class="relative inline-block h-[18px] w-[32px] shrink-0 rounded-full bg-accent transition-colors"
              >
                <span
                  class="absolute left-[2px] top-[2px] size-[14px] translate-x-[14px] rounded-full bg-white shadow-sm transition-transform"
                />
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator class="my-1 h-px bg-[var(--lm-menu-sep)]" />
            <DropdownMenuItem
              class="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 lm-t-base text-ink outline-none data-[highlighted]:bg-hover"
              data-testid="brand-menu-settings"
              @select="ui.openSettings('general')"
            >
              <Settings :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
              <span>{{ t('common.actions.settings', {}) }}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              class="flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 lm-t-menu text-ink outline-none data-[highlighted]:bg-hover"
              data-testid="brand-menu-check-updates"
              @select="onBrandCheckUpdates"
            >
              <span class="flex items-center gap-2">
                <RefreshCw
                  :size="14"
                  :stroke-width="1.8"
                  class="shrink-0 text-muted"
                  :class="appUpdate.checkingCommitted ? 'animate-spin' : ''"
                  aria-hidden="true"
                />
                <span class="whitespace-normal">{{ t('update.title', {}) }}</span>
              </span>
              <span v-if="appUpdate.shouldShowUpdateDot" class="flex shrink-0 items-center">
                <span class="sr-only">{{ t('webui.settings.updateAvailableLabel', {}) }}</span>
                <span class="size-1.5 rounded-full bg-accent" aria-hidden="true" data-testid="brand-menu-check-updates-dot" />
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator class="my-1 h-px bg-[var(--lm-menu-sep)]" />
            <DropdownMenuItem
              class="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 lm-t-base text-ink outline-none data-[highlighted]:bg-hover"
              data-testid="brand-menu-help"
              @select="ui.openHelp()"
            >
              <LifeBuoy :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
              <span>{{ t('common.actions.help', {}) }}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              class="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 lm-t-base text-ink outline-none data-[highlighted]:bg-hover"
              data-testid="brand-menu-doctor"
              @select="ui.openDoctor()"
            >
              <Stethoscope :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
              <span>{{ t('webui.settings.doctorTitle', {}) }}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              class="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 lm-t-base text-ink outline-none data-[highlighted]:bg-hover"
              data-testid="brand-menu-logs"
              @select="ui.openLogs()"
            >
              <ScrollText :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
              <span>{{ t('webui.logs.title', {}) }}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>

      <nav class="header-nav flex min-w-0 items-center gap-0.5" :aria-label="t('header.mainNavAria', {})">
        <template v-for="item in navItems" :key="item.key">
          <RouterLink
            :to="navItemLink(item)"
            :title="navLabel(item)"
            :aria-current="item.current ? 'page' : undefined"
            :class="
              item.current
                ? 'nav-item nav-item--active flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent-soft px-2.5 lm-t-label font-semibold text-nav-active transition-colors duration-150'
                : 'nav-item flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 lm-t-label font-medium text-muted transition-colors hover:bg-hover hover:text-ink'
            "
          >
            <component :is="item.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
            <span class="nav-label inline-grid">
              <span class="col-start-1 row-start-1">{{ navLabel(item) }}</span>
              <!-- Reserve the semibold width so activating an item never shifts its neighbors. -->
              <span aria-hidden="true" class="invisible col-start-1 row-start-1 font-semibold">{{ navLabel(item) }}</span>
            </span>
          </RouterLink>
        </template>
      </nav>

      <!-- Mobile navigation overflow menu (<=920px) so links never disappear without a menu -->
      <DropdownMenuRoot>
        <DropdownMenuTrigger as-child>
          <button
            type="button"
            class="mobile-nav-menu h-8 w-8 items-center justify-center rounded-lg border border-line-strong bg-transparent text-muted transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.menu', {})"
            :title="t('common.actions.menu', {})"
            data-testid="mobile-nav-trigger"
          >
              <Menu :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent align="start" :side-offset="8" class="z-[70] min-w-[196px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
            <DropdownMenuItem
              v-for="item in navItems"
              :key="item.key"
              class="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 lm-t-label outline-none data-[highlighted]:bg-hover"
              :class="item.current ? 'font-semibold text-accent' : 'text-ink-soft'"
              :data-testid="`mobile-nav-${item.key}`"
              @select="onMobileNavSelect(item)"
            >
              <component :is="item.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
              <span>{{ navLabel(item) }}</span>
            </DropdownMenuItem>
            <div class="my-1 h-px bg-[var(--lm-menu-sep)]" role="separator" aria-hidden="true" />
            <DropdownMenuItem
              class="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 lm-t-label text-ink-soft outline-none data-[highlighted]:bg-hover"
              data-testid="mobile-nav-support"
              @select="ui.openSupport()"
            >
              <Heart :size="14" :stroke-width="1.8" aria-hidden="true" />
              <span>{{ t('header.actions.support', {}) }}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </div>

    <div class="header-right flex items-center gap-2.5">
      <div
        v-if="isLibrary && !ui.duplicatesModeActive"
        role="search"
        :title="searchBlockedByStartup ? t('initialization.status', {}) : undefined"
        class="header-search group flex h-9 items-center gap-2 rounded-[10px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] pl-[11px] pr-1.5 transition-[border-color,box-shadow] focus-within:border-accent-border focus-within:shadow-[0_0_0_3px_var(--lm-accent-softer)]"
        :class="{ 'opacity-55': searchBlockedByStartup }"
      >
        <Search :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
        <input
          ref="searchInput"
          type="search"
          :disabled="searchBlockedByStartup"
          :value="ui.excludedModeActive ? ui.excludedSearchDraft : queryText"
          :data-testid="ui.excludedModeActive ? 'excluded-search-input' : 'header-search-input'"
          :aria-label="searchPlaceholder"
          :placeholder="searchPlaceholder"
          class="h-full min-w-0 flex-1 bg-transparent lm-t-base text-ink outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:hidden"
          autocomplete="off"
          spellcheck="false"
          @input="onSearchInput"
          @keydown="onSearchKeydown"
        />
        <button
          v-if="ui.excludedModeActive ? ui.excludedSearchDraft : queryText"
          type="button"
          class="ml-auto grid h-6 w-7 flex-none place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
          :aria-label="t('settings.search.clear', {})"
          @click="clearSearch"
        >
          <X :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <kbd
          v-else
          data-testid="header-search-kbd"
          class="search-kbd ml-auto flex h-5 flex-none items-center whitespace-nowrap rounded border border-[var(--lm-line-bright)] bg-surface-2 px-1.5 font-mono lm-t-kbd leading-none text-subtle"
        >{{ searchShortcutLabel }}</kbd>

        <PopoverRoot v-if="!ui.excludedModeActive">
          <PopoverTrigger as-child>
              <button
              ref="searchOptionsTriggerEl"
              type="button"
              @keydown="onSearchOptionsTriggerKeydown"
              @pointerdown="onSearchOptionsTriggerPointerdown"
              class="grid size-[26px] flex-none place-items-center rounded-md text-subtle transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent hover:bg-hover hover:text-ink data-[state=open]:bg-accent-soft data-[state=open]:text-accent"
              :aria-label="t('webui.search.optionsTitle', {})"
              :title="t('webui.search.optionsTitle', {})"
            >
              <SlidersHorizontal :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent
              side="bottom"
              align="end"
              :side-offset="8"
              :collision-padding="10"
              class="z-[70] w-[264px] rounded-xl border border-line-strong bg-surface p-3 shadow-[var(--lm-menu-shadow)]"
              @close-auto-focus="onSearchOptionsCloseAutoFocus"
            >
              <div class="flex items-center">
                <span class="lm-t-label font-medium text-subtle">
                  {{ t('webui.search.optionsTitle', {}) }}
                </span>
              </div>
              <div class="mt-2.5 flex flex-col gap-1">
                <button
                  v-for="option in visibleSearchOptionItems"
                  :key="option.key"
                  type="button"
                  class="flex h-8 items-center justify-between gap-2 rounded-md px-2 text-left lm-t-label transition-colors hover:bg-hover"
                  :class="ui.searchOptions[option.key] ? 'text-ink' : 'text-subtle'"
                  :aria-pressed="ui.searchOptions[option.key]"
                  @click="toggleSearchOption(option.key)"
                >
                  <span>{{ t(option.labelKey, {}, option.fallback) }}</span>
                  <span
                    class="grid size-[15px] place-items-center rounded-[4px] border transition-colors"
                    :class="
                      ui.searchOptions[option.key]
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line-strong bg-transparent text-transparent'
                    "
                  >
                    <Check :size="12" :stroke-width="2" aria-hidden="true" />
                  </span>
                </button>
              </div>
              <p class="mt-2 border-t border-line pt-2 lm-t-label leading-relaxed text-subtle">
                {{ t('header.search.optionsHint', {}) }}
              </p>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
        <button
          v-if="isLibrary && !ui.excludedModeActive && !ui.duplicatesModeActive"
          type="button"
          class="relative grid size-[28px] flex-none place-items-center rounded-md border transition-colors hover:bg-hover hover:text-ink"
          :class="ui.filterPanelOpen || headerFilterCount > 0 ? 'border-accent-border bg-accent-soft text-accent' : 'border-transparent text-subtle'"
          :aria-label="filterTitle"
          :title="filterTitle"
          aria-haspopup="true"
          :disabled="searchBlockedByStartup"
          :aria-expanded="ui.filterPanelOpen ? 'true' : 'false'"
          data-testid="header-filter-toggle"
          @click="ui.filterPanelOpen = !ui.filterPanelOpen"
        >
          <Filter :size="14" :stroke-width="1.8" aria-hidden="true" />
          <span
            v-if="headerFilterCount > 0"
            class="absolute -right-1.5 -top-1.5 grid min-w-[17px] place-items-center rounded-full border-2 border-surface bg-accent px-0.5 font-mono lm-t-micro font-semibold leading-none text-accent-ink"
            style="height: 17px;"
            data-testid="header-filter-count"
          >{{ headerFilterCount }}</span>
        </button>
      </div>

      <div class="flex items-center gap-0.5">
        <button
          type="button"
          class="grid size-[30px] place-items-center rounded-lg text-muted transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent hover:bg-hover hover:text-ink"
          :aria-label="t('common.actions.settings', {})"
          :title="t('common.actions.settings', {})"
          data-testid="header-settings-trigger"
          @click="ui.openSettings('general')"
        >
          <Settings :size="16" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <DropdownMenuRoot>
          <DropdownMenuTrigger as-child>
            <button
              ref="themeMenuTriggerEl"
              type="button"
              @keydown="onThemeMenuTriggerKeydown"
              @pointerdown="onThemeMenuTriggerPointerdown"
              class="theme-menu-btn grid size-[30px] place-items-center rounded-lg text-muted transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent hover:bg-hover hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink"
              :aria-label="t('header.theme.toggle', {})"
              :title="t('header.theme.toggle', {})"
            >
              <component :is="themeButtonIcon" :size="16" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent
              align="end"
              :side-offset="8"
              :collision-padding="10"
              class="z-[70] max-h-[min(480px,calc(100vh-24px))] w-[272px] overflow-y-auto rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-2 shadow-[var(--lm-menu-shadow)]"
              @close-auto-focus="onThemeMenuCloseAutoFocus"
            >
              <DropdownMenuRadioGroup
                :model-value="ui.themeMode"
                role="radiogroup"
                :aria-label="t('header.theme.appearance', {})"
                class="grid grid-cols-3 gap-0.5 rounded-[9px] border border-line-strong bg-[var(--lm-input)] p-0.5"
                @update:model-value="onThemeSelect"
              >
                <DropdownMenuRadioItem
                  v-for="option in themeOptions"
                  :key="option.value"
                  :value="option.value"
                  class="flex h-7 cursor-pointer select-none items-center justify-center gap-1 rounded-[7px] px-1 lm-t-label font-medium outline-none transition-colors data-[state=checked]:bg-accent-soft data-[state=checked]:text-accent data-[state=unchecked]:text-muted data-[highlighted]:bg-[var(--lm-menu-hover)]"
                >
                  <component :is="option.icon" :size="12" :stroke-width="2" aria-hidden="true" />
                  <span>{{ t(option.labelKey, {}, option.fallback) }}</span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <div class="mt-2 border-t border-[var(--lm-menu-sep)] pt-2">
                <div class="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                  <span class="lm-t-label font-medium text-subtle">{{ t('header.theme.presets', {}) }}</span>
                  <span class="max-w-[112px] truncate lm-t-label text-muted" data-testid="theme-current-preset-label">{{ currentPresetLabel }}</span>
                </div>
                <div class="px-0.5">
                  <ThemePresetPicker compact />
                </div>
              </div>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>

                <div ref="taskCenterWrap" class="relative">
          <button
            type="button"
            class="header-action-secondary relative grid size-[30px] place-items-center rounded-lg text-muted transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
            aria-haspopup="dialog"
            aria-controls="task-center-panel"
            :aria-label="taskCenterTriggerLabel"
            :title="t('header.actions.tasks', {})"
            :aria-expanded="taskCenterOpen ? 'true' : 'false'"
            data-testid="header-task-center-trigger"
            @click.stop="taskCenterOpen = !taskCenterOpen"
          >
            <Bell :size="16" :stroke-width="1.8" aria-hidden="true" />
            <span
              v-if="taskStore.activeCount > 0"
              class="absolute -right-1 -top-1 grid min-w-[18px] place-items-center rounded-full bg-accent px-0.5 font-mono lm-t-micro font-semibold leading-[16px] text-accent-ink"
              data-testid="header-task-count"
              aria-hidden="true"
            >{{ taskStore.activeCount }}</span>
          </button>
          <span class="sr-only" role="status" aria-live="polite">{{ taskCenterLiveStatus }}</span>
          <div v-if="taskCenterOpen" class="task-center-popover absolute right-0 top-[38px] z-[110]">
            <TaskCenterPanel :open="taskCenterOpen" @close="taskCenterOpen = false" />
          </div>
        </div>

        <button
          type="button"
          class="grid size-[30px] place-items-center rounded-lg text-muted transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent hover:bg-hover hover:text-ink"
          :class="ui.supportDialogOpen ? 'bg-accent-soft text-accent' : ''"
          :aria-label="t('header.actions.support', {})"
          :title="t('header.actions.support', {})"
          data-testid="header-support-trigger"
          @click="taskCenterOpen = false; ui.openSupport()"
        >
          <Heart :size="16" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.brand-mark {
  flex: none;
  transform-origin: center;
  transition: transform 140ms cubic-bezier(0.2, 0, 0, 1);
}

.brand-mark-bg {
  fill: var(--lm-accent-soft);
  transition: fill 180ms ease;
}

.brand-mark-glyph {
  fill: var(--lm-accent);
  transition: fill 180ms ease;
}

.brand-menu-trigger:hover .brand-mark-bg,
.brand-menu-trigger[data-state='open'] .brand-mark-bg {
  fill: color-mix(in srgb, var(--lm-accent) 20%, transparent);
}

.brand-menu-trigger:active .brand-mark {
  transform: scale(0.92);
}

.brand-menu-caret {
  transition: transform 140ms ease, color 180ms ease;
}

.brand-menu-trigger[data-state='open'] .brand-menu-caret {
  transform: rotate(180deg);
  color: var(--lm-accent);
}

@media (prefers-reduced-motion: reduce) {
  .brand-mark,
  .brand-menu-caret {
    transition: none;
  }
  .brand-menu-trigger:active .brand-mark {
    transform: none;
  }
}

.header-search {
  width: clamp(260px, 24vw, 420px);
  flex: 0 1 auto;
  height: 36px;
}

@media (min-width: 1600px) {
  .header-search {
    height: 40px;
  }
}

.app-header--nav-compact .header-nav .nav-label {
  display: none;
}

.app-header--nav-compact .header-nav .nav-item {
  padding-inline: 7px;
}

/* Dense tier keeps all text labels readable at ~1440px logical widths (e.g. 2.8K @ 200%). */
@media (min-width: 921px) {
  .app-header--nav-dense .header-left {
    gap: 12px;
  }

  .app-header--nav-dense .header-nav .nav-item {
    padding-inline: 8px;
  }

  .app-header--nav-dense .header-search {
    width: clamp(250px, 21vw, 320px);
  }
}

.app-header--measure-comfortable > .header-left,
.app-header--measure-comfortable .header-right,
.app-header--measure-comfortable .header-nav,
.app-header--measure-comfortable .header-search,
.app-header--measure-dense > .header-left,
.app-header--measure-dense .header-right,
.app-header--measure-dense .header-nav,
.app-header--measure-dense .header-search {
  flex: none !important;
}

.app-header--measure-comfortable .header-nav .nav-label,
.app-header--measure-dense .header-nav .nav-label {
  display: inline-grid !important;
}

.app-header--measure-comfortable .header-left {
  gap: 1rem !important;
}

.app-header--measure-dense .header-left {
  gap: 12px !important;
}

.app-header--measure-comfortable .header-nav .nav-item {
  padding-inline: 0.625rem !important;
}

.app-header--measure-dense .header-nav .nav-item {
  padding-inline: 8px !important;
}

.app-header--measure-comfortable .header-search {
  width: clamp(260px, 24vw, 420px) !important;
}

.app-header--measure-dense .header-search {
  width: clamp(250px, 21vw, 320px) !important;
}

.mobile-nav-menu {
  display: none;
}

@media (max-width: 920px) {
  .header-nav {
    display: none;
  }
  .mobile-nav-menu {
    display: inline-flex;
    flex: none;
  }
  .header-right {
    flex: 1;
    min-width: 0;
    justify-content: flex-end;
  }
  .header-search {
    flex: 1;
    width: auto;
    min-width: 0;
    max-width: 300px;
  }
}

@media (max-width: 640px) {
  .app-header {
    padding-inline: 10px;
    gap: 8px;
  }
  .brand-name {
    display: none;
  }
  /* Keep the brand/menu trigger and the mobile navigation button from being
     squeezed under the search box on 320px-class viewports. */
  .header-left {
    flex: none;
    gap: 6px;
  }
  .header-right {
    gap: 6px;
    min-width: 0;
  }
  .search-kbd {
    display: none;
  }
  .header-search {
    display: flex;
    flex: 1;
    width: auto;
    min-width: 0;
    max-width: none;
    height: 34px;
    padding-left: 10px;
    gap: 6px;
  }
  .header-search input {
    font-size: 16px;
  }
  .theme-menu-btn {
    display: none;
  }

  .task-center-popover {
    position: fixed;
    top: 64px;
    left: 8px;
    right: 8px;
    display: flex;
    justify-content: flex-end;
  }
}

/* Ultra-narrow phones: Settings and Support remain available from the brand
   menu and the mobile navigation menu, so reclaim their header width for the
   search input and keep its option/filter controls inside the search box. */
@media (max-width: 380px) {
  [data-testid='header-settings-trigger'],
  [data-testid='header-support-trigger'] {
    display: none;
  }
}
</style>
