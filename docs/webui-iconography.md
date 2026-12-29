# Studio Console Iconography Contract

`webui/` uses `@lucide/vue` as its interface icon set. This contract keeps action metaphors, optical weight, and alignment consistent across toolbars, menus, cards, forms, and dialogs.

## Sources and naming

- Import Lucide icons from `@lucide/vue` using canonical export names, not deprecated aliases (`TriangleAlert`, `LoaderCircle`, `CircleCheck`, `CircleX`; not `AlertTriangle`, `Loader2`, `CheckCircle2`, `XCircle`).
- Non-Lucide brand marks (GitHub, Discord, YouTube, Patreon, Civitai) belong in `webui/src/components/icons/BrandIcon.vue`. Do not copy their inline `<svg>` markup into dialogs.
- Custom inline `<svg>` is limited to the LoRA Manager brand mark, brand icons in `BrandIcon.vue`, and data charts/legend swatches.
- License permission badges loaded from static license assets are content metadata, not interface chrome.

## Size and stroke scale

Always set dimensions with `:size` on Lucide components. Do not put `w-*`, `h-*`, or `size-*` classes on an icon component; CSS width overrides can distort the SVG when the HTML `height` attribute is not overridden.

| Size | Typical use | `stroke-width` |
| --- | --- | --- |
| `12` | Micro badges, inline chip markers, compact chevrons and metadata icons | `2` (1px effective stroke) |
| `14` | Default control buttons, inline text links, form icons, compact selects | `1.8` |
| `16` | Header toolbar buttons, dialog close buttons, status leading icons, context-menu icons | `1.8` |
| `20` | Feature tiles and medium empty/prompt states | `1.8` |
| `24` | Large empty states and prominent prompt tiles | `1.8` |

`ModelPreviewFallback` is the only fluid-size exception: its `.mpf-icon` class sets both CSS width and height to a percentage of its tile, while the component still passes a valid `:size`.

Do not use Unicode characters as icon stand-ins in templates: use `Check`/`Minus` for selection and tri-state markers, `X` for close/remove actions, `ExternalLink` instead of `↗`, and `ChevronDown` instead of `▾`. Typography symbols such as dimensions (`1280×720`) and usage multipliers (`3×`) are text and stay text.

## Menus

- Shared context menus use `AppContextMenu`: 34px rows, `lm-t-menu` labels, 16px leading icons, and 14px submenu chevrons.
- When a menu or submenu contains icons or checkable items, every row in that menu renders a single fixed 16px leading slot. Checked items show `Check` in that slot (suppressing the action icon, never showing both); unchecked items show their action icon or an empty 16px slot. This keeps labels vertically aligned without layout shifts.
- Menus that intentionally keep their own surface (such as the example actions menu) follow the same row height, gap, typography, and icon size contract, and give radio checkmarks a fixed 16px slot.
- Example-image "download missing" and "reprocess" submenu items carry icons on global menus just as they do on card menus.

## Cross-surface action metaphors

The same action uses the same icon whether it appears on a card context menu, bulk menu, global menu, or toolbar:

| Action | Icon |
| --- | --- |
| Refresh metadata / reprocess examples | `RefreshCw` |
| Check updates | `RotateCw` |
| Fetch metadata from source | `CloudDownload` (distinct from `Download` for files/CSV) |
| Move to folder / move model | `FolderInput` |
| Open examples folder | `FolderOpen` |
| Send to workflow | `Send` |
| Content rating | `Shield` |
| Fetch missing licenses | `Shield` (licenses metadata; `Check updates` uses `RotateCw` so the two global-menu rows never share an icon) |
| Activate / deactivate wildcard | `Zap` / `ZapOff` |
| Skip / resume metadata refresh | `Ban` / `RefreshCw` (never `EyeOff` / `Eye`, which mean visibility) |
| Clean up example folders | `FolderX` |
| Delete model/folder | `Trash2` |
| Remove from list/chip | `X` |

## Accessibility

- Decorative icons next to visible text or inside labelled controls get `aria-hidden="true"` (Lucide also defaults to this when no a11y props are passed).
- Icon-only buttons and links must have a localized accessible name via `aria-label` or `aria-labelledby`; do not rely on `title` alone. A hover `title` tooltip is also expected on icon-only toolbar controls.

`webui/tests/iconography/iconGuardrails.test.ts` enforces the size/stroke scale, canonical exports, raw-SVG allowlist, and template glyph ban. Update the scale and this document together only when an audit intentionally changes the system.
