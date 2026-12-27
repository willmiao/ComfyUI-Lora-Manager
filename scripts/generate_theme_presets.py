#!/usr/bin/env python3
"""Generate Studio Console theme presets (CSS tokens and TS picker metadata).

Single source of truth for ``webui/src/styles/theme-presets.css`` and
``webui/src/runtime/themePresets.ts``. Surfaces, hairlines, ink ramp and soft
accent alphas are derived per preset with WCAG contrast targets so every theme
keeps Studio Console's quiet hairline and elevation rhythm while expressing its
own material palette. The ``default`` preset lives in ``main.css`` and is not
overridden here.

Run from the repository root:
    python3 scripts/generate_theme_presets.py
"""
from __future__ import annotations

import colorsys
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CSS_PATH = ROOT / 'webui/src/styles/theme-presets.css'
TS_PATH = ROOT / 'webui/src/runtime/themePresets.ts'


def hex_to_rgb(hex_color: str) -> tuple[float, float, float]:
    h = hex_color.lstrip('#')
    return tuple(int(h[i : i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]


def rgb_to_hex(rgb: tuple[float, float, float]) -> str:
    return '#%02x%02x%02x' % tuple(max(0, min(255, round(c * 255))) for c in rgb)


def rel_lum(rgb: tuple[float, float, float]) -> float:
    def f(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (f(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    la, lb = rel_lum(hex_to_rgb(a)), rel_lum(hex_to_rgb(b))
    if la < lb:
        la, lb = lb, la
    return (la + 0.05) / (lb + 0.05)


def mix(a: str, b: str, t: float) -> str:
    ca, cb = hex_to_rgb(a), hex_to_rgb(b)
    return rgb_to_hex(tuple(ca[i] * (1 - t) + cb[i] * t for i in range(3)))


def rgba(hex_color: str, alpha: float) -> str:
    r, g, b = (round(c * 255) for c in hex_to_rgb(hex_color))
    return f'rgba({r}, {g}, {b}, {round(alpha, 3):g})'


def toward_for_contrast(base: str, target: str, bg: str, ratio: float) -> str:
    """Return mix(base, target, t) whose contrast against bg reaches ratio."""
    lo, hi = 0.0, 1.0
    increasing = contrast(mix(base, target, 1.0), bg) > contrast(base, bg)
    for _ in range(44):
        mid = (lo + hi) / 2
        c = contrast(mix(base, target, mid), bg)
        if (c < ratio) == increasing:
            lo = mid
        else:
            hi = mid
    return mix(base, target, (lo + hi) / 2)


def hsl_hex(h: float, s: float, l: float) -> str:
    r, g, b = colorsys.hls_to_rgb((h % 360) / 360, max(0, min(100, l)) / 100, max(0, min(100, s)) / 100)
    return rgb_to_hex((r, g, b))


def rgb_hsl(hex_color: str) -> tuple[float, float, float]:
    r, g, b = hex_to_rgb(hex_color)
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    return h * 360, s * 100, l * 100


def accent_strong_for(accent: str, accent_ink: str, dark_mode: bool) -> str:
    h, s, _l = rgb_hsl(accent)
    if not dark_mode:
        for dl in range(4, 16):
            cand = hsl_hex(h, min(100, s + 4), rgb_hsl(accent)[2] - dl)
            if contrast(cand, accent_ink) >= 5.4:
                return cand
        return hsl_hex(h, s, rgb_hsl(accent)[2] - 14)
    # Dark: hover shade stays luminous over a dark accent-ink label.
    for min_c in (7.2, 6.8):
        for dl in range(3, 20):
            cand = hsl_hex(h, min(100, s + 5), max(20, rgb_hsl(accent)[2] - dl))
            if contrast(cand, accent_ink) >= min_c and cand != accent:
                return cand
    return accent


def selection_for_dark(accent: str, ground: str) -> str:
    h, s, _l = rgb_hsl(accent)
    sat = max(42, min(68, s * 0.85))
    candidates = [
        hsl_hex(h, sat, l)
        for l in range(12, 60)
        if contrast('#ffffff', hsl_hex(h, sat, l)) >= 5.0
        and contrast(hsl_hex(h, sat, l), ground) >= 2.0
    ]
    if candidates:
        # Highest lightness passing both floors = most visible highlight on dark ground.
        return candidates[-1]
    return hsl_hex(h, sat, 24)


def build_light(spec: dict) -> dict[str, str]:
    ground = spec['ground']
    surface = spec['surface']
    accent = spec['accent']
    ink = spec['ink']
    accent_ink = spec.get('accent_ink', '#ffffff')
    accent_strong = spec.get('accent_strong') or accent_strong_for(accent, accent_ink, False)
    surface_2 = mix(surface, ink, 0.055)
    surface_3 = mix(surface, ink, 0.092)
    header = spec.get('header') or mix(surface, '#ffffff', 0.65)
    rail = mix(ground, surface, 0.45)
    sheet = spec.get('sheet') or surface
    menu_bg = mix(surface, '#ffffff', 0.85)
    input_bg = mix(surface, '#ffffff', 0.7)
    media_bg = mix(ground, ink, 0.035)
    line = toward_for_contrast(surface, ink, surface, spec.get('line_c', 1.26))
    line_strong = toward_for_contrast(input_bg, ink, input_bg, spec.get('line_strong_c', 1.52))
    line_bright = toward_for_contrast(surface, ink, surface, spec.get('line_bright_c', 1.92))
    menu_border = toward_for_contrast(menu_bg, ink, menu_bg, 1.62)
    # Derive the separator against menu_bg itself: menu_bg is lifted off surface,
    # so reusing line (tuned against surface) collapses their contrast.
    menu_sep = toward_for_contrast(menu_bg, ink, menu_bg, 1.30)
    selection = accent if contrast('#ffffff', accent) >= 4.8 else mix(accent, '#000000', 0.12)
    glow_hex = spec.get('glow_hex', accent)
    overlay_tint = mix(ink, ground, 0.25)

    tokens: dict[str, str] = {
        '--lm-ground': ground,
        '--lm-glow': rgba(glow_hex, 0.11),
        '--lm-glow-strong': rgba(glow_hex, 0.16),
        '--lm-ambient': (
            f'radial-gradient(1100px 620px at 88% -8%, {rgba(glow_hex, spec.get("amb1", 0.12))}, transparent 70%), '
            f'radial-gradient(900px 560px at -6% 104%, {rgba(glow_hex, spec.get("amb2", 0.08))}, transparent 72%)'
        ),
        '--lm-header': header,
        '--lm-rail': rail,
        '--lm-surface': surface,
        '--lm-sheet': sheet,
        '--lm-surface-2': surface_2,
        '--lm-surface-3': surface_3,
        '--lm-media-bg': media_bg,
        '--lm-line': line,
        '--lm-line-strong': line_strong,
        '--lm-line-bright': line_bright,
        '--lm-hover': mix(surface, ink, 0.042),
        '--lm-active': mix(surface, ink, 0.072),
        '--lm-ink': ink,
        '--lm-ink-strong': spec.get('ink_strong') or mix(ink, '#000000', 0.22),
        '--lm-ink-soft': toward_for_contrast(surface, ink, surface, 9.2),
        '--lm-muted': toward_for_contrast(surface, ink, surface_3, 6.1),
        '--lm-subtle': toward_for_contrast(surface, ink, surface_3, 5.4),
        '--lm-faint': toward_for_contrast(surface, ink, surface_3, 4.7),
        '--lm-accent': accent,
        '--lm-accent-strong': accent_strong,
        '--lm-accent-ink': accent_ink,
        '--lm-accent-soft': rgba(accent, 0.09),
        '--lm-accent-softer': rgba(accent, 0.055),
        '--lm-accent-border': rgba(accent, 0.30),
        '--lm-media-border': rgba(ink, 0.12),
        '--lm-media-border-hover': rgba(accent, 0.52),
        '--lm-focus': rgba(accent, 0.52),
        '--lm-nav-active': accent_strong,
        '--lm-menu-shadow': f'0 16px 44px {rgba(overlay_tint, 0.16)}, 0 2px 8px {rgba(overlay_tint, 0.08)}',
        '--lm-menu-bg': menu_bg,
        '--lm-menu-border': menu_border,
        '--lm-menu-sep': menu_sep,
        '--lm-menu-hover': rgba(accent, 0.09),
        '--lm-menu-danger': spec.get('menu_danger', '#b12c3c'),
        '--lm-menu-icon': toward_for_contrast(menu_bg, ink, menu_bg, 4.9),
        '--lm-overlay': rgba(overlay_tint, 0.40),
        '--lm-bulkbar': rgba(surface, 0.96),
        '--lm-bulkbar-border': line_strong,
        '--lm-input': input_bg,
        '--lm-input-border': line_strong,
        '--lm-shadow': f'0 20px 50px {rgba(overlay_tint, 0.19)}',
        '--lm-skeleton': f'linear-gradient(90deg, {surface_3} 25%, {surface_2} 42%, {surface_3} 63%)',
        '--lm-selection': selection,
    }
    if spec.get('danger'):
        tokens['--lm-danger'] = spec['danger']
    return tokens


def build_dark(spec: dict) -> dict[str, str]:
    ground = spec['ground']
    surface = spec['surface']
    accent = spec['accent']
    ink = spec['ink']
    accent_ink = spec['accent_ink']
    accent_strong = spec.get('accent_strong') or accent_strong_for(accent, accent_ink, True)
    header = mix(ground, surface, 0.6)
    rail = mix(ground, surface, 0.5)
    sheet = mix(surface, ink, 0.022)
    surface_2 = mix(surface, ink, 0.05)
    surface_3 = toward_for_contrast(surface, ink, surface, 1.22)
    input_bg = mix(surface, ink, 0.026)
    menu_bg = toward_for_contrast(surface, ink, surface, 1.26)
    media_bg = mix(ground, surface, 0.55)
    line = toward_for_contrast(surface, ink, surface, spec.get('line_c', 1.24))
    line_strong = toward_for_contrast(input_bg, ink, input_bg, spec.get('line_strong_c', 1.42))
    line_bright = toward_for_contrast(surface, ink, surface, 1.75)
    menu_border = toward_for_contrast(menu_bg, ink, menu_bg, 1.52)
    menu_sep = toward_for_contrast(menu_bg, ink, menu_bg, 1.30)
    nav_active = spec.get('nav_active') or mix(accent, '#ffffff', 0.36)
    selection = selection_for_dark(accent, ground)
    glow_hex = spec.get('glow_hex', accent)
    overlay_tint = mix(ground, '#000000', 0.45)

    tokens: dict[str, str] = {
        '--lm-ground': ground,
        '--lm-glow': rgba(glow_hex, 0.14),
        '--lm-glow-strong': rgba(glow_hex, 0.18),
        '--lm-ambient': (
            f'radial-gradient(1200px 680px at 86% -10%, {rgba(glow_hex, spec.get("amb1", 0.13))}, transparent 72%), '
            f'radial-gradient(1000px 620px at -8% 108%, {rgba(glow_hex, spec.get("amb2", 0.09))}, transparent 74%)'
        ),
        '--lm-header': header,
        '--lm-rail': rail,
        '--lm-surface': surface,
        '--lm-sheet': sheet,
        '--lm-surface-2': surface_2,
        '--lm-surface-3': surface_3,
        '--lm-media-bg': media_bg,
        '--lm-line': line,
        '--lm-line-strong': line_strong,
        '--lm-line-bright': line_bright,
        '--lm-hover': toward_for_contrast(surface, ink, surface, 1.12),
        '--lm-active': toward_for_contrast(surface, ink, surface, 1.18),
        '--lm-ink': ink,
        '--lm-ink-strong': mix(ink, '#ffffff', 0.7),
        '--lm-ink-soft': toward_for_contrast(surface, ink, surface, 10.2),
        '--lm-muted': toward_for_contrast(surface, ink, surface_3, 6.3),
        '--lm-subtle': toward_for_contrast(surface, ink, surface_3, 5.4),
        '--lm-faint': toward_for_contrast(surface, ink, surface_3, 4.7),
        '--lm-accent': accent,
        '--lm-accent-strong': accent_strong,
        '--lm-accent-ink': accent_ink,
        '--lm-accent-soft': rgba(accent, 0.14),
        '--lm-accent-softer': rgba(accent, 0.08),
        '--lm-accent-border': rgba(accent, 0.35),
        '--lm-media-border': 'rgba(255, 255, 255, 0.08)',
        '--lm-media-border-hover': rgba(accent, 0.62),
        '--lm-focus': rgba(accent, 0.62),
        '--lm-nav-active': nav_active,
        '--lm-menu-shadow': '0 18px 48px rgba(0, 0, 0, 0.52), 0 1px 0 rgba(255, 255, 255, 0.05) inset',
        '--lm-menu-bg': menu_bg,
        '--lm-menu-border': menu_border,
        '--lm-menu-sep': menu_sep,
        '--lm-menu-hover': rgba(accent, 0.15),
        '--lm-menu-danger': spec.get('menu_danger', '#ff8d97'),
        '--lm-menu-icon': toward_for_contrast(menu_bg, ink, menu_bg, 6.2),
        '--lm-overlay': rgba(overlay_tint, 0.68),
        '--lm-bulkbar': rgba(surface, 0.95),
        '--lm-bulkbar-border': line_strong,
        '--lm-input': input_bg,
        '--lm-input-border': line_strong,
        '--lm-shadow': f'0 22px 56px {rgba(overlay_tint, 0.58)}',
        '--lm-skeleton': f'linear-gradient(90deg, {surface_2} 25%, {surface_3} 40%, {surface_2} 63%)',
        '--lm-selection': selection,
    }
    if spec.get('danger'):
        tokens['--lm-danger'] = spec['danger']
    return tokens


# Order in THEME_PRESETS is also the picker grid order (5 rows of 3 in both pickers).
PRESET_SPECS = [
    {
        'id': 'default',
        'label': 'Default',
        'preview': {
            'light': {'ground': '#f4f2ed', 'surface': '#fbfaf7', 'accent': '#2756e8', 'ink': '#17181b'},
            'dark': {'ground': '#090b0e', 'surface': '#0c0f13', 'accent': '#95b3ff', 'ink': '#f3f1ed'},
        },
    },
    {
        'id': 'nord',
        'label': 'Nord',
        'light': dict(ground='#eceff4', surface='#f7f9fc', accent='#0d6f8c', ink='#202935', glow_hex='#5e81ac', amb1=0.10, amb2=0.07),
        'dark': dict(ground='#20252e', surface='#2a313e', accent='#98d9ef', accent_ink='#10222b', ink='#edf2f8', glow_hex='#88c0d0', amb1=0.12, amb2=0.08),
    },
    {
        'id': 'midnight',
        'label': 'Midnight',
        'light': dict(ground='#eceef8', surface='#f7f7fe', accent='#4b36b8', ink='#1a1c34', glow_hex='#6c5ce7', amb1=0.11),
        'dark': dict(ground='#090e1c', surface='#12192b', accent='#b4a8ff', accent_ink='#17103b', ink='#eeeaff', glow_hex='#8c7bff', amb1=0.14),
    },
    {
        'id': 'monokai',
        'label': 'Monokai',
        'light': dict(ground='#f1ede0', surface='#faf8f0', accent='#0a6c65', ink='#28291e', glow_hex='#2aa198', amb1=0.10),
        'dark': dict(ground='#171811', surface='#22231a', accent='#68e8d8', accent_ink='#072623', ink='#f1efe4', glow_hex='#3fd9c8'),
    },
    {
        'id': 'dracula',
        'label': 'Dracula',
        'light': dict(ground='#f0ebf9', surface='#faf7fe', accent='#7528ba', ink='#241635', glow_hex='#9d4edd', amb1=0.11),
        'dark': dict(ground='#151220', surface='#201b2f', accent='#daa8ff', accent_ink='#26103b', ink='#f5ecff', glow_hex='#bd93f9', amb1=0.14),
    },
    {
        'id': 'solarized',
        'label': 'Solarized',
        'light': dict(ground='#f3ecd7', surface='#fdf6e3', accent='#1860a6', ink='#073642', glow_hex='#268bd2', amb1=0.10, amb2=0.06),
        'dark': dict(ground='#002b36', surface='#073642', accent='#8dcaff', accent_ink='#052230', ink='#edf4ee', glow_hex='#2aa198', amb1=0.13),
    },
    {
        'id': 'terracotta',
        'label': 'Terracotta',
        'light': dict(ground='#f2e8dc', surface='#fcf6ee', accent='#a93a1d', ink='#2f1b12', glow_hex='#e07850', amb1=0.14, amb2=0.09, danger='#b02645', menu_danger='#b02645'),
        'dark': dict(ground='#140b07', surface='#22140e', accent='#ffa887', accent_ink='#2e1104', ink='#faece2', glow_hex='#ff7f50', amb1=0.15, danger='#f4829a', menu_danger='#ff8da1'),
    },
    {
        'id': 'obsidian',
        'label': 'Obsidian',
        'light': dict(ground='#edeae1', surface='#f9f7f1', accent='#755115', ink='#211d15', glow_hex='#c59b45', amb1=0.12, amb2=0.08),
        'dark': dict(ground='#090807', surface='#131110', accent='#eac378', accent_ink='#241704', ink='#f6f0e4', glow_hex='#d9a84e', amb1=0.13),
    },
    {
        'id': 'linen',
        'label': 'Linen',
        'light': dict(ground='#eae7dd', surface='#f7f5ef', accent='#664b31', ink='#262119', glow_hex='#b59a7c', amb1=0.10, amb2=0.07),
        'dark': dict(ground='#100e0c', surface='#1a1814', accent='#e0cbae', accent_ink='#251b10', ink='#f3ece0', glow_hex='#c9ad87', amb1=0.11, amb2=0.08),
    },
    {
        'id': 'celadon',
        'label': 'Celadon',
        'light': dict(ground='#e7f0eb', surface='#f4faf6', accent='#166650', ink='#10271f', glow_hex='#6cbfa3', amb1=0.13, amb2=0.09),
        'dark': dict(ground='#08120f', surface='#101d19', accent='#80e1bf', accent_ink='#06221a', ink='#e8f6ef', glow_hex='#5ecfa8', amb1=0.14),
    },
    {
        'id': 'matcha',
        'label': 'Matcha',
        'light': dict(ground='#eaeedf', surface='#f7f9ee', accent='#436012', ink='#1b2710', glow_hex='#8ab648', amb1=0.12, amb2=0.08),
        'dark': dict(ground='#0b1007', surface='#151c0e', accent='#c2e78b', accent_ink='#1c2906', ink='#f0f7e5', glow_hex='#9cd054', amb1=0.13),
    },
    {
        'id': 'sakura',
        'label': 'Sakura',
        'light': dict(ground='#f6eaf0', surface='#fdf7fa', accent='#b02757', ink='#311826', glow_hex='#e57aa4', amb1=0.14, amb2=0.09),
        'dark': dict(ground='#150d13', surface='#21151f', accent='#ffafd1', accent_ink='#2e0b1c', ink='#fceef5', glow_hex='#f47ba8', amb1=0.14),
    },
    {
        'id': 'sumi',
        'label': 'Sumi',
        'light': dict(ground='#eaeae7', surface='#f8f8f6', accent='#af2b1d', ink='#181716', glow_hex='#c94b38', amb1=0.07, amb2=0.05, line_c=1.28, line_strong_c=1.56, danger='#b0213d', menu_danger='#b0213d'),
        'dark': dict(ground='#090909', surface='#141414', accent='#ff806b', accent_ink='#280904', ink='#f4f3f1', glow_hex='#e85640', amb1=0.09, amb2=0.06, danger='#ff8ca0', menu_danger='#ff8ca0'),
    },
    {
        'id': 'dusk',
        'label': 'Dusk',
        'light': dict(ground='#e4ecf5', surface='#f2f7fc', accent='#b0331c', ink='#132034', glow_hex='#f08a68', amb1=0.13, amb2=0.08, danger='#b0234c', menu_danger='#b0234c'),
        'dark': dict(ground='#0a101b', surface='#131c2b', accent='#ffad91', accent_ink='#2e1206', ink='#ebf1fa', glow_hex='#ff8c69', amb1=0.14, danger='#f589ab', menu_danger='#ff94b0'),
    },
    {
        'id': 'phosphor',
        'label': 'Phosphor',
        'light': dict(ground='#e8f3ea', surface='#f5fbf6', accent='#096331', ink='#0e2518', glow_hex='#22c55e', amb1=0.11, amb2=0.07),
        'dark': dict(ground='#030905', surface='#09130c', accent='#5df59b', accent_ink='#03210d', ink='#ebfcef', glow_hex='#39f589', amb1=0.14),
    },
]

TOKEN_ORDER = [
    '--lm-ground', '--lm-glow', '--lm-glow-strong', '--lm-ambient',
    '--lm-header', '--lm-rail', '--lm-surface', '--lm-sheet',
    '--lm-surface-2', '--lm-surface-3', '--lm-media-bg',
    '--lm-line', '--lm-line-strong', '--lm-line-bright', '--lm-hover', '--lm-active',
    '--lm-ink', '--lm-ink-strong', '--lm-ink-soft', '--lm-muted', '--lm-subtle', '--lm-faint',
    '--lm-accent', '--lm-accent-strong', '--lm-accent-ink', '--lm-accent-soft', '--lm-accent-softer', '--lm-accent-border',
    '--lm-gold', '--lm-amber', '--lm-success', '--lm-danger',
    '--lm-media-border', '--lm-media-border-hover', '--lm-focus', '--lm-nav-active',
    '--lm-menu-shadow', '--lm-menu-bg', '--lm-menu-border', '--lm-menu-sep', '--lm-menu-hover',
    '--lm-menu-danger', '--lm-menu-icon', '--lm-overlay', '--lm-bulkbar', '--lm-bulkbar-border',
    '--lm-input', '--lm-input-border', '--lm-shadow', '--lm-skeleton', '--lm-selection',
]


def render_css() -> str:
    lines = [
        '/* Generated by scripts/generate_theme_presets.py. Do not edit by hand.',
        '   Full Studio Console token surface per preset so hairlines, elevation,',
        '   menus, shadows, skeletons and ambient washes stay in the same material.',
        '   Higher-specificity light/dark selectors sync to data-theme-preset. */',
    ]
    for spec in PRESET_SPECS:
        if spec['id'] == 'default':
            continue
        for mode, builder in (('light', build_light), ('dark', build_dark)):
            tokens = builder(spec[mode])
            lines.append('')
            lines.append(f":root[data-theme='{mode}'][data-theme-preset='{spec['id']}'] {{")
            for key in TOKEN_ORDER:
                if key in tokens:
                    lines.append(f'  {key}: {tokens[key]};')
            lines.append('}')
    return '\n'.join(lines) + '\n'


def render_ts() -> str:
    ids = [s['id'] for s in PRESET_SPECS]
    id_union = ' | '.join(f"'{i}'" for i in ids)
    metas = []
    for s in PRESET_SPECS:
        if s['id'] == 'default':
            pv = s['preview']
        else:
            lt = build_light(s['light'])
            dk = build_dark(s['dark'])
            pv = {
                'light': {k: lt[f'--lm-{k}'] for k in ('ground', 'surface', 'accent', 'ink')},
                'dark': {k: dk[f'--lm-{k}'] for k in ('ground', 'surface', 'accent', 'ink')},
            }
        metas.append({
            'id': s['id'],
            'labelKey': f"header.theme.{s['id']}",
            'fallback': s['label'],
            'light': pv['light'],
            'dark': pv['dark'],
        })
    ts = [
        '// Generated by scripts/generate_theme_presets.py. Do not edit by hand.',
        '/** Theme preset catalog and preview palettes matching theme-presets.css. */',
        f'export type ThemePresetId = {id_union}',
        '',
        'export interface ThemePresetPalette {',
        '  ground: string',
        '  surface: string',
        '  accent: string',
        '  ink: string',
        '}',
        '',
        'export interface ThemePresetMeta {',
        '  id: ThemePresetId',
        '  labelKey: string',
        '  fallback: string',
        '  light: ThemePresetPalette',
        '  dark: ThemePresetPalette',
        '}',
        '',
        'export const THEME_PRESETS: readonly ThemePresetMeta[] = [',
    ]
    for m in metas:
        def fmt(p: dict[str, str]) -> str:
            return '{ ' + ', '.join(f"{k}: '{v}'" for k, v in p.items()) + ' }'
        ts.append(
            f"  {{ id: '{m['id']}', labelKey: '{m['labelKey']}', fallback: {json.dumps(m['fallback'])}, "
            f"light: {fmt(m['light'])}, dark: {fmt(m['dark'])} }},"
        )
    ts.append(']')
    return '\n'.join(ts) + '\n'


def main() -> None:
    CSS_PATH.write_text(render_css(), encoding='utf-8')
    TS_PATH.write_text(render_ts(), encoding='utf-8')
    print(f'Wrote {CSS_PATH.relative_to(ROOT)} and {TS_PATH.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
