<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

const props = withDefaults(defineProps<{
  title: string
  subtitle?: string
  imageUrl?: string
  alt?: string
  coverClass?: string
  blurred?: boolean
  badges?: { text: string; tone?: 'accent' | 'neutral' | 'warn' | 'danger' }[]
  tags?: string[]
  selected?: boolean
  active?: boolean
  showMenuButton?: boolean
}>(), {
  subtitle: '',
  imageUrl: '',
  alt: '',
  coverClass: 'aspect-[4/5]',
  blurred: false,
  badges: () => [],
  tags: () => [],
  selected: false,
  active: false,
  showMenuButton: false,
})

const emit = defineEmits<{
  open: []
  menu: [payload: MouseEvent]
}>()

const hover = ref(false)
const imgError = ref(false)

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Enter' || ev.key === ' ') {
    if (ev.target === ev.currentTarget) {
      ev.preventDefault()
      emit('open')
    }
  }
}

function badgeToneClass(tone?: string): string {
  if (tone === 'accent') return 'bg-accent text-accent-ink'
  if (tone === 'warn') return 'bg-amber/90 text-black'
  if (tone === 'danger') return 'bg-danger text-white'
  return 'bg-black/70 text-white backdrop-blur-sm'
}

onBeforeUnmount(() => { hover.value = false })
</script>

<template>
  <article
    role="button"
    tabindex="0"
    :aria-label="title"
    class="group relative flex min-w-0 cursor-pointer select-none flex-col gap-[6px] rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent"
    :class="{ 'ring-2 ring-accent rounded-xl': selected || active }"
    @click="emit('open')"
    @keydown="onKeydown"
    @mouseenter="hover = true"
    @mouseleave="hover = false"
    @contextmenu.prevent="emit('menu', $event)"
  >
    <div
      class="relative w-full overflow-hidden rounded-xl border bg-[var(--lm-media-bg)]"
      :class="[coverClass, active || selected ? 'border-accent' : 'border-[var(--lm-media-border)] group-hover:border-accent-border']"
    >
      <img
        v-if="imageUrl && !imgError"
        :src="imageUrl"
        :alt="alt || title"
        loading="lazy"
        class="h-full w-full object-cover transition-transform duration-200"
        :class="blurred ? 'scale-110 blur-xl' : 'group-hover:scale-[1.03]'"
        @error="imgError = true"
      />
      <slot v-else name="cover-fallback">
        <div class="flex h-full w-full items-center justify-center px-3 text-center text-[12px] text-subtle">
          {{ title.slice(0, 40) }}
        </div>
      </slot>

      <!-- Top-left badges -->
      <div v-if="badges.length" class="pointer-events-none absolute left-1.5 top-1.5 flex max-w-[85%] flex-wrap gap-1">
        <span
          v-for="(b, i) in badges.slice(0, 3)"
          :key="i"
          class="rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-tight"
          :class="badgeToneClass(b.tone)"
        >{{ b.text }}</span>
      </div>

      <!-- Hover actions / slots (wrapper must never swallow cover clicks outside buttons) -->
      <div class="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-end p-1.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" :class="{ 'opacity-100': hover }" :style="{ opacity: hover ? '1' : undefined }">
        <div class="pointer-events-auto flex flex-wrap items-center justify-end gap-1" @click.stop>
          <slot name="overlay" />
        </div>
      </div>

      <!-- Bottom gradient tags -->
      <div v-if="tags.length" class="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap gap-1 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-2 pb-2 pt-6">
        <span v-for="tg in tags.slice(0, 3)" :key="tg" class="truncate rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white/90">{{ tg }}</span>
      </div>
    </div>

    <div v-if="$slots.body" class="px-0.5">
      <slot name="body" />
    </div>
    <div v-else class="min-w-0 px-0.5">
      <div class="truncate text-[12.5px] font-semibold leading-snug text-ink" :title="title">{{ title }}</div>
      <div v-if="subtitle" class="mt-0.5 truncate text-[11.5px] text-subtle" :title="subtitle">{{ subtitle }}</div>
    </div>
  </article>
</template>
