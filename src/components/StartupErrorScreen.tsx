import { useEffect, useState } from 'react';
import { appDataDir } from '@tauri-apps/api/path';

interface StartupErrorScreenProps {
  reason: string;
  retrying: boolean;
  onRetry: () => void;
}

/** Shown instead of the app when the database cannot be opened or read, so a
 * failure is never mistaken for an empty library. */
export function StartupErrorScreen({ reason, retrying, onRetry }: StartupErrorScreenProps) {
  const [dataDir, setDataDir] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const dir = await appDataDir();
        if (!cancelled) setDataDir(dir);
      } catch {
        // The reason and Retry are still useful without the folder.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <main className="startup-error" role="alert">
      <h1>Mereth Reader could not open your library</h1>
      <p>Your documents and notes have not been deleted. Nothing can be changed until the library opens.</p>
      <pre>{reason}</pre>
      {dataDir && (
        <p>
          Data folder: <code>{dataDir}</code>
          <br />
          The database (in its <code>db</code> folder) and any backup made before an upgrade are kept
          inside this folder. Copy the whole folder before changing anything in it.
        </p>
      )}
      <button type="button" onClick={onRetry} disabled={retrying}>
        {retrying ? 'Retrying…' : 'Retry'}
      </button>
    </main>
  );
}
