import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import '@fontsource-variable/inter'
import '@fontsource-variable/inter/wght-italic.css'
import '@fontsource-variable/jetbrains-mono'
import './styles/main.css'

import App from './App.vue'
import router from './router'
import { createAppQueryClient } from './app/queryClient'
import { fetchSettings } from './api/lora'
import { loadI18n } from './i18n'
import { useUiStore } from './stores/ui'
import { useStartupGateStore } from './stores/startupGate'
import { installDoctorConsoleCapture } from './lib/doctorConsole'

async function bootstrap(): Promise<void> {
  installDoctorConsoleCapture()
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)
  app.use(VueQueryPlugin, { queryClient: createAppQueryClient() })
  app.use(router)

  const ui = useUiStore(pinia)
  ui.init()

  // Settings are required for language, mature-content blur and name display.
  // Failure is non-fatal: the library still renders with safe defaults and
  // surfaces its own connection error state.
  let settings = {}
  try {
    const response = await fetchSettings()
    if (response?.success && response.settings) settings = response.settings
  } catch (error) {
    console.warn('[webui] Failed to load settings; using defaults.', error)
  }
  ui.setSettings(settings)
  await loadI18n(String((settings as { language?: string }).language || 'en'))

  // Resolve the first-run / initial-scan gate before mounting the router view
  // so a fresh install never flashes an empty library grid or fires list queries.
  const startupGate = useStartupGateStore()
  await startupGate.bootstrap()

  await router.isReady()
  app.mount('#app')
}

void bootstrap()
