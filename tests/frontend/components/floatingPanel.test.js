import { beforeEach, describe, expect, it } from 'vitest';
import { createFloatingPanel } from '../../../web/comfyui/floating_panel.js';

function makePanel() {
  return createFloatingPanel({
    title: 'Test panel',
    width: 400,
    height: 300,
    minWidth: 200,
    minHeight: 200,
  });
}

describe('floating panel scaling', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.innerWidth = 1024;
    window.innerHeight = 768;
  });

  it('mounts inside the canvas node layer when ComfyUI provides it', () => {
    document.body.innerHTML = '<div id="graph-canvas-container"><div id="node-layer"><canvas id="graph-canvas"></canvas></div></div>';
    const panel = makePanel();
    expect(panel.element.parentElement?.id).toBe('node-layer');
    panel.close();
  });

  it('mounts on the body when App mode hides the canvas container', () => {
    document.body.innerHTML = '<div id="graph-canvas-container" style="display: none"><div id="node-layer"><canvas id="graph-canvas"></canvas></div></div>';
    const panel = makePanel();
    expect(panel.element.parentElement).toBe(document.body);
    expect(panel.isOpen()).toBe(true);
    panel.close();
  });

  it('keeps logical dimensions and constrains the visual rectangle to the viewport', () => {
    const panel = makePanel();
    panel.setPosition(100, 100);
    panel.setScale(1.5);

    expect(panel.getRect()).toMatchObject({ left: 100, top: 100, width: 400, height: 300 });
    expect(panel.getVisualRect()).toMatchObject({ left: 100, top: 100, width: 600, height: 450 });

    panel.setPosition(900, 600);
    expect(panel.getVisualRect()).toMatchObject({ left: 412, top: 306, width: 600, height: 450 });
    panel.close();
  });

  it('restores the preferred dimensions when the viewport constraint disappears', () => {
    const panel = createFloatingPanel({
      title: 'Tall panel',
      width: 400,
      height: 600,
      minWidth: 200,
      minHeight: 200,
    });
    panel.setScale(1.5);
    expect(panel.getRect().height).toBe(496);
    expect(panel.getVisualRect().height).toBe(744);

    panel.setScale(1);
    expect(panel.getRect().height).toBe(600);
    expect(panel.getVisualRect().height).toBe(600);
    panel.close();
  });

  it('converts pointer-driven resize deltas back into logical dimensions', () => {
    const panel = makePanel();
    panel.setPosition(100, 100);
    panel.setScale(1.5);
    const grip = panel.element.querySelector('.lm-floating-panel__resize');

    grip.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, clientX: 700, clientY: 550, pointerId: 1,
    }));
    grip.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, buttons: 1, clientX: 850, clientY: 625, pointerId: 1,
    }));
    grip.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));

    expect(panel.getRect()).toMatchObject({ width: 500, height: 350 });
    expect(panel.getVisualRect()).toMatchObject({ width: 750, height: 525 });
    panel.close();
  });
});
