import { describe, expect, it, vi } from 'vitest';

const { APP_MODULE, registerExtension } = vi.hoisted(() => ({
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  registerExtension: vi.fn(),
}));

vi.mock(APP_MODULE, () => ({
  app: {
    registerExtension,
    extensionManager: {
      setting: {
        get: vi.fn(),
        set: vi.fn(),
      },
    },
  },
}));

import '../../../web/comfyui/settings.js';

const SETTINGS_EXTENSION_NAME = 'LoraManager.Settings';

function getSettingsExtension() {
  return registerExtension.mock.calls
    .map(([extension]) => extension)
    .find((extension) => extension?.name === SETTINGS_EXTENSION_NAME);
}

function categoryPath(setting) {
  // Mirrors ComfyUI: the category array doubles as the settings-tree path and
  // falls back to the id when an extension does not declare one.
  return (setting.category ?? setting.id.split('.')).join('/');
}

describe('LoraManager.Settings registration', () => {
  it('registers a unique category path per setting', () => {
    // The settings dialog builds a tree from these paths and keeps one setting
    // per leaf, so a duplicate path silently hides every setting but the last
    // registration (the "Trigger gloss provider" bug).
    const extension = getSettingsExtension();
    expect(extension).toBeDefined();

    const paths = extension.settings.map(categoryPath);
    expect(paths.length).toBeGreaterThan(0);

    const duplicates = paths.filter(
      (path, index) => paths.indexOf(path) !== index
    );
    expect([...new Set(duplicates)]).toEqual([]);
  });

  it('keeps both trigger gloss entries and every LoRA row control registered', () => {
    const ids = getSettingsExtension().settings.map((setting) => setting.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        'loramanager.trigger_gloss_provider',
        'loramanager.trigger_gloss_target_language',
        'loramanager.node_lora_show_strength_steppers',
        'loramanager.node_lora_show_curve_button',
        'loramanager.node_lora_show_clip_expand',
        'loramanager.node_lora_show_reorder_handle',
        'loramanager.node_lora_show_remove_button',
      ])
    );
  });
});
