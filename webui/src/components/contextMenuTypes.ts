export interface ContextMenuActionItem {
  id: string
  label: string
  hint?: string
  icon?: unknown
  group?: number
  danger?: boolean
  accent?: boolean
  disabled?: boolean
  disabledReason?: string
  checked?: boolean
  children?: ContextMenuActionItem[]
  testid?: string
}
