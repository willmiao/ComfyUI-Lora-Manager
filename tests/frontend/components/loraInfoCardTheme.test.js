import { beforeEach, describe, expect, it } from 'vitest';

const THEME_MODULE = new URL('../../../web/comfyui/lora_info_card_theme.js', import.meta.url).pathname;

function makeElement() {
  const element = document.createElement('div');
  element.className = 'lm-popover lm-floating-panel lm-info-card';
  document.body.appendChild(element);
  return element;
}

describe('LoRA info card node theme', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('parses the colour formats a node and the palette produce', async () => {
    const { parseCssColor } = await import(THEME_MODULE);

    expect(parseCssColor('#535')).toEqual({ r: 85, g: 51, b: 85, a: 1 });
    expect(parseCssColor('#3f5159')).toEqual({ r: 63, g: 81, b: 89, a: 1 });
    expect(parseCssColor('rgb(34, 34, 34)')).toEqual({ r: 34, g: 34, b: 34, a: 1 });
    expect(parseCssColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    // ComfyUI's adjustColor returns this shape for a node colour.
    const hsla = parseCssColor('hsla(300, 25%, 26.7%, 1)');
    expect(hsla.r).toBeGreaterThanOrEqual(84);
    expect(hsla.r).toBeLessThanOrEqual(86);
    expect(hsla.g).toBeGreaterThanOrEqual(50);
    expect(hsla.g).toBeLessThanOrEqual(52);
    expect(hsla.a).toBe(1);
    expect(parseCssColor('')).toBeNull();
    expect(parseCssColor('canvastext')).toBeNull();
    expect(parseCssColor(null)).toBeNull();
  });

  it('leaves an uncoloured node on the theme palette', async () => {
    const { buildNodeInfoCardTheme, nodeInfoCardThemeKey } = await import(THEME_MODULE);

    expect(buildNodeInfoCardTheme({ id: 1 })).toBeNull();
    expect(nodeInfoCardThemeKey({ id: 1 })).toBe('');
  });

  it('maps the node title colour to the header and washes the body', async () => {
    const { buildNodeInfoCardTheme } = await import(THEME_MODULE);

    const theme = buildNodeInfoCardTheme(
      { color: '#323', bgcolor: '#535' },
      { foreground: 'rgb(221, 221, 221)', surface: 'rgb(26, 26, 26)' }
    );

    // The header carries the node's own title colour…
    expect(theme['--lm-panel-header-bg']).toBe('#332233');
    // …while the body only takes a wash of the node background over the theme
    // surface, so the panel keeps the palette's weight.
    expect(theme['--lm-surface']).toBe('#201d20');
    expect(theme['--lm-surface-raised']).toBe('#2f2c2f');
    // The theme's text colours survive the wash and are not overridden.
    expect(theme['--lm-fg']).toBeUndefined();
    expect(theme['--lm-fg-muted']).toBeUndefined();
  });

  it('supports a header-only card and the exact node colour', async () => {
    const { buildNodeInfoCardTheme } = await import(THEME_MODULE);

    const headerOnly = buildNodeInfoCardTheme(
      { color: '#323', bgcolor: '#535' },
      { foreground: '#dddddd', surface: '#1a1a1a', tint: 0 }
    );
    expect(headerOnly['--lm-panel-header-bg']).toBe('#332233');
    expect(headerOnly['--lm-surface']).toBe('#1a1a1a');

    const exact = buildNodeInfoCardTheme(
      { color: '#323', bgcolor: '#535' },
      { foreground: '#dddddd', surface: '#1a1a1a', tint: 1 }
    );
    expect(exact['--lm-surface']).toBe('#553355');
  });

  it('keeps a header cue when the node only sets a background', async () => {
    const { buildNodeInfoCardTheme } = await import(THEME_MODULE);

    const theme = buildNodeInfoCardTheme(
      { bgcolor: '#535' },
      { foreground: '#dddddd', surface: '#1a1a1a' }
    );

    expect(theme['--lm-panel-header-bg']).toBe('#553355');
    expect(theme['--lm-surface']).toBe('#201d20');
    expect(theme['--lm-surface-raised']).not.toBe(theme['--lm-panel-header-bg']);
  });

  it('flips the text colour on a pale card surface', async () => {
    const { buildNodeInfoCardTheme } = await import(THEME_MODULE);

    const theme = buildNodeInfoCardTheme(
      { color: '#eee', bgcolor: '#fff' },
      { foreground: 'rgb(221, 221, 221)', surface: '#f2f2f2' }
    );

    expect(theme['--lm-fg']).toBe('#111111');
    expect(theme['--lm-panel-header-fg']).toBe('#111111');
  });

  it('prefers the colour the canvas paints when the frontend exposes it', async () => {
    const { buildNodeInfoCardTheme } = await import(THEME_MODULE);

    const theme = buildNodeInfoCardTheme(
      { color: '#323', bgcolor: '#535', renderingBgColor: 'hsla(300, 25%, 76.7%, 1)' },
      { foreground: '#dddddd', surface: '#f2f2f2' }
    );

    // The washed body follows the lightened colour the light theme paints.
    expect(theme['--lm-surface']).not.toBe('#201d20');
    // A light card surface needs dark text.
    expect(theme['--lm-fg']).toBe('#111111');
  });

  it('ignores the bypass paint and keeps the stored colours', async () => {
    const { buildNodeInfoCardTheme } = await import(THEME_MODULE);

    const theme = buildNodeInfoCardTheme(
      { color: '#323', bgcolor: '#535', mode: 4, renderingBgColor: '#ff00ff' },
      { foreground: '#dddddd', surface: '#1a1a1a' }
    );

    expect(theme['--lm-panel-header-bg']).toBe('#332233');
    expect(theme['--lm-surface']).toBe('#201d20');
  });

  it('applies overrides to the card element and clears them again', async () => {
    const { applyNodeInfoCardTheme, clearNodeInfoCardTheme } = await import(THEME_MODULE);
    const element = makeElement();
    element.style.backgroundColor = 'rgb(26, 26, 26)';

    const applied = applyNodeInfoCardTheme(element, { color: '#323', bgcolor: '#535' });
    expect(applied['--lm-surface']).toBe('#201d20');
    expect(element.style.getPropertyValue('--lm-surface')).toBe('#201d20');
    expect(element.style.getPropertyValue('--lm-panel-header-bg')).toBe('#332233');

    clearNodeInfoCardTheme(element);
    expect(element.style.getPropertyValue('--lm-surface')).toBe('');
    expect(element.style.getPropertyValue('--lm-panel-header-bg')).toBe('');

    // Removing the node colours restores the theme card.
    applyNodeInfoCardTheme(element, { color: '#323', bgcolor: '#535' });
    expect(applyNodeInfoCardTheme(element, { id: 1 })).toBeNull();
    expect(element.style.getPropertyValue('--lm-surface')).toBe('');
  });

  it('changes the theme key when the node colour changes', async () => {
    const { nodeInfoCardThemeKey } = await import(THEME_MODULE);

    const first = nodeInfoCardThemeKey({ color: '#323', bgcolor: '#535' });
    expect(nodeInfoCardThemeKey({ color: '#323', bgcolor: '#535' })).toBe(first);
    expect(nodeInfoCardThemeKey({ color: '#323', bgcolor: '#335' })).not.toBe(first);
    expect(nodeInfoCardThemeKey({ color: '#333', bgcolor: '#535' })).not.toBe(first);
  });
});
