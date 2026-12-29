import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rootDir = process.cwd();

function extractHtmlScript(source, needle) {
  const blocks = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const found = blocks.find((block) => block.includes(needle));
  if (!found) throw new Error(`Inline script containing ${needle} not found`);
  return found;
}

const legacyPrePaint = extractHtmlScript(
  readFileSync(resolve(rootDir, 'templates/base.html'), 'utf8'),
  'legacyPresets'
);
const vitePrePaint = extractHtmlScript(
  readFileSync(resolve(rootDir, 'webui/index.html'), 'utf8'),
  'lora_manager_custom_accent_derived'
);
const pythonSource = readFileSync(resolve(rootDir, 'py/routes/webui_next.py'), 'utf8');
const pythonConstant = pythonSource.match(/_THEME_BOOTSTRAP_SCRIPT = """\\\n([\s\S]*?)"""/)?.[1];
if (!pythonConstant) throw new Error('_THEME_BOOTSTRAP_SCRIPT not found');
const productionPrePaint = extractHtmlScript(pythonConstant, 'lora_manager_custom_accent_derived');

function runInlineScript(code, prefersDark = false) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: prefersDark });
  document.documentElement.style.cssText = '';
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-preset');
  new Function('window', 'document', 'localStorage', code)(window, document, window.localStorage);
}

describe('theme pre-paint bootstrap scripts', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.style.cssText = '';
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-theme-preset');
  });

  it.each([
    ['legacy template', legacyPrePaint],
    ['new UI Python shell', productionPrePaint],
    ['new UI Vite dev shell', vitePrePaint],
  ])('%s normalizes unknown preset IDs without rewriting localStorage', (_name, script) => {
    localStorage.setItem('lora_manager_theme_preset', 'removed-signature-id');
    runInlineScript(script, false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    if (script === legacyPrePaint) expect(document.documentElement.getAttribute('data-theme-preset')).toBe('default');
    else expect(document.documentElement.getAttribute('data-theme-preset')).toBeNull();
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('removed-signature-id');
  });

  it('legacy pre-paint preserves known presets and keeps gruvbox migration visual before JS init', () => {
    localStorage.setItem('lora_manager_theme_preset', 'nord');
    runInlineScript(legacyPrePaint, false);
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord');

    localStorage.setItem('lora_manager_theme_preset', 'gruvbox');
    runInlineScript(legacyPrePaint, false);
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('midnight');
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('gruvbox');
  });

  it.each([
    ['new UI Python shell', productionPrePaint],
    ['new UI Vite dev shell', vitePrePaint],
  ])('%s applies matching custom accent cache and rejects stale cache entries', (_name, script) => {
    localStorage.setItem('lora_manager_theme', 'dark');
    localStorage.setItem('lora_manager_theme_preset', 'nord');
    localStorage.setItem('lora_manager_custom_accent', '#ea580c');
    localStorage.setItem('lora_manager_custom_accent_derived', JSON.stringify({
      version: 1,
      seed: '#ea580c',
      preset: 'nord',
      light: { '--lm-accent': '#112233' },
      dark: { '--lm-accent': '#a1b2c3' },
    }));
    runInlineScript(script, true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord');
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).toBe('#a1b2c3');

    localStorage.setItem('lora_manager_custom_accent', '#2756e8');
    runInlineScript(script, true);
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).toBe('');
  });
});
