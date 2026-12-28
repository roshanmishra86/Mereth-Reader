// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFullscreenPresentation } from './useFullscreenPresentation';

const state = { fullscreen: false, tauri: true };
const setFullscreen = vi.fn(async (value: boolean) => { state.fullscreen = value; });
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => state.tauri }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setFullscreen, isFullscreen: async () => state.fullscreen }),
}));

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const resize = async () => { window.dispatchEvent(new Event('resize')); await settle(); };
const mount = () => {
  const exit = vi.fn();
  const view = renderHook(({ on }) => useFullscreenPresentation(on, exit), { initialProps: { on: false } });
  const present = async (on: boolean) => { view.rerender({ on }); await settle(); };
  return { exit, present, view };
};

describe('useFullscreenPresentation (FR-8.2)', () => {
  beforeEach(() => { state.fullscreen = false; state.tauri = true; setFullscreen.mockClear(); });
  afterEach(cleanup);

  it('leaves the window alone until presentation starts', async () => {
    mount();
    await resize();
    expect(setFullscreen).not.toHaveBeenCalled();
  });

  it('enters and leaves real window fullscreen with the mode', async () => {
    const { present, exit } = mount();
    await present(true);
    expect(state.fullscreen).toBe(true);
    await resize();
    expect(exit).not.toHaveBeenCalled();
    await present(false);
    expect(state.fullscreen).toBe(false);
  });

  it('ends presentation when fullscreen is left another way', async () => {
    const { present, exit } = mount();
    await present(true);
    state.fullscreen = false;
    await resize();
    await waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
  });

  it('does not end presentation on a resize before fullscreen has taken hold', async () => {
    setFullscreen.mockImplementationOnce(async () => {});
    const { present, exit } = mount();
    await present(true);
    await resize();
    expect(exit).not.toHaveBeenCalled();
  });

  it('keeps a window that was already fullscreen that way afterwards', async () => {
    state.fullscreen = true;
    const { present } = mount();
    await present(true);
    await present(false);
    expect(state.fullscreen).toBe(true);
  });

  it('ends windowed after rapid toggling, and on unmount', async () => {
    const { view } = mount();
    view.rerender({ on: true });
    view.rerender({ on: false });
    view.rerender({ on: true });
    view.unmount();
    await settle();
    expect(state.fullscreen).toBe(false);
  });

  it('does nothing outside Tauri', async () => {
    state.tauri = false;
    const { present } = mount();
    await present(true);
    expect(setFullscreen).not.toHaveBeenCalled();
  });
});
