import enCatalog from '../../../../locales/en.json'
import { setI18nMessagesForTests } from '@/i18n'
import type { MessageTree } from '@/i18n'

export function setupWorkflowI18n(): void {
  const messages = enCatalog as unknown as MessageTree
  setI18nMessagesForTests('en', messages, messages)
}
