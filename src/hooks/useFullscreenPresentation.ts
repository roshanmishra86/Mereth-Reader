import { useEffect, useRef } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Keeps the real window fullscreen while presentation mode is on (FR-8.2), and
 * ends the mode through `onExit` when fullscreen is left some other way.
 */
export function useFullscreenPresentation(presenting: boolean, onExit: () => void): void {
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  // Window calls run one after another, so quick toggling ends in the last state asked for.
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!presenting || !isTauri()) return;
    const appWindow = getCurrentWindow();
    let active = true;
    // Only a fullscreen that has been seen can be "left": entering it resizes too.
    let engaged = false;
    let wasFullscreen = false;
    const run = (task: () => Promise<void>) => {
      queue.current = queue.current.then(task).catch((err) => console.error('Fullscreen failed:', err));
    };
    const sync = () => run(async () => {
      const fullscreen = await appWindow.isFullscreen();
      if (fullscreen) engaged = true;
      else if (engaged && active) exitRef.current();
    });

    run(async () => {
      wasFullscreen = await appWindow.isFullscreen();
      await appWindow.setFullscreen(true);
    });
    sync();
    window.addEventListener('resize', sync);
    return () => {
      active = false;
      window.removeEventListener('resize', sync);
      run(async () => {
        if (!wasFullscreen) await appWindow.setFullscreen(false);
      });
    };
  }, [presenting]);
}
