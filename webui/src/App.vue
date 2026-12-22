<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import AppHeader from '@/app/AppHeader.vue'
import FolderRail from '@/app/FolderRail.vue'
import ToastHost from '@/components/ToastHost.vue'
import { useUiStore } from '@/stores/ui'

const route = useRoute()
const ui = useUiStore()
const showLibraryChrome = computed(() => route.name === 'library')

onMounted(() => {
  ui.init()
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-ground font-sans text-ink">
    <a
      href="#library-main"
      class="sr-only z-[100] rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
    >
      Skip to library
    </a>
    <AppHeader />
    <div class="flex min-h-0 flex-1">
      <FolderRail v-if="showLibraryChrome" />
      <main id="library-main" class="flex min-h-0 min-w-0 flex-1 flex-col">
        <RouterView />
      </main>
    </div>
    <ToastHost />
  </div>
</template>
