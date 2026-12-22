export interface ContextMenuActionItem {
  id: string
  label: string
  hint?: string
  icon?: unknown
  group?: number
  danger?: boolean
  disabled?: boolean
  disabledReason?: string
  checked?: boolean
  children?: ContextMenuActionItem[]
  testid?: string
}
