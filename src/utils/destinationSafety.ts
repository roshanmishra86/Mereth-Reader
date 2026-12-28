/** Mirrors the native `DestinationSnapshot`. */
export interface DestinationSnapshot {
  path: string;
  exists: boolean;
  /** Approval token for replacing this content; null when there is none to replace. */
  fingerprint: string | null;
  current_preview: string | null;
}

export type DestinationDecision =
  | { action: 'write' }
  | { action: 'confirm_overwrite'; fingerprint: string; preview: string };

export function resolveDestinationSafety(snapshot: DestinationSnapshot): DestinationDecision {
  if (snapshot.fingerprint === null) return { action: 'write' };
  return {
    action: 'confirm_overwrite',
    fingerprint: snapshot.fingerprint,
    preview: snapshot.current_preview ?? '(binary content, no preview)',
  };
}

export function suggestCopyPath(path: string): string {
  // Only the last segment has an extension; folders may contain dots too.
  const nameStart = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
  const dot = path.lastIndexOf('.');
  if (dot <= nameStart) return `${path} copy`;
  return `${path.slice(0, dot)} copy${path.slice(dot)}`;
}

/** Existence, approval token and preview, as seen by the native writer. */
export async function checkDestination(path: string): Promise<DestinationSnapshot> {
  const { invoke } = await import('@tauri-apps/api/core');
  const snapshot = await invoke<DestinationSnapshot | undefined>('db_check_destination', { path });
  // Fail closed: without a usable answer there is nothing safe to conclude.
  if (!snapshot || snapshot.fingerprint === undefined) {
    throw new Error('The export destination could not be checked, so nothing was written.');
  }
  return snapshot;
}
