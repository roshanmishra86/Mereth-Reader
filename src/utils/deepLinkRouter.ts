import type { DeepLinkRoute } from './launchRouting';

type CompatibleDeepLinkRoute = DeepLinkRoute | {
  url: string;
  kind: 'document' | 'note' | 'review';
  id: string;
  page: number | null;
  annotation_id?: string | null;
  annotationId?: string | null;
};

export type DestinationRoute = 'reader' | 'notes' | 'review';

export interface DeepLinkUiAction {
  destination: DestinationRoute;
  documentId?: string;
  noteId?: string;
  reviewPromptId?: string;
  page?: number | null;
  annotationId?: string | null;
}

export function resolveDeepLinkUiAction(route: CompatibleDeepLinkRoute): DeepLinkUiAction {
  if (route.kind === 'document') {
    return {
      destination: 'reader',
      documentId: route.id,
      page: route.page,
      annotationId: 'annotationId' in route ? route.annotationId ?? null : route.annotation_id ?? null,
    };
  }
  if (route.kind === 'note') {
    return { destination: 'notes', noteId: route.id };
  }
  return { destination: 'review', reviewPromptId: route.id };
}

export interface DeepLinkLookups {
  documents: ReadonlyArray<{ id: string; page_count: number }>;
  removedDocuments: ReadonlyArray<{ id: string }>;
  getAnnotation: (id: string) => Promise<{ document_id: string; deleted_at: string | null } | null | undefined>;
  getNote: (id: string) => Promise<{ deleted_at: string | null } | null | undefined>;
  getReviewPrompt: (id: string) => Promise<object | null | undefined>;
}

export interface DeepLinkCheck {
  /** Where to go, or null to stay put. */
  action: DeepLinkUiAction | null;
  /** What to tell the user about a target that is missing. */
  message: string | null;
}

/** Looks a link's target up before navigating to it. Read-only. */
export async function checkDeepLinkTarget(
  action: DeepLinkUiAction,
  lookups: DeepLinkLookups,
): Promise<DeepLinkCheck> {
  const stay = (message: string): DeepLinkCheck => ({ action: null, message });
  try {
    if (action.destination === 'notes') {
      const note = await lookups.getNote(action.noteId ?? '');
      if (!note) return stay('The note this link points to does not exist in this library.');
      if (note.deleted_at) return stay('The note this link points to is in the Trash. Restore it in Notes to open it.');
      return { action, message: null };
    }
    if (action.destination === 'review') {
      const prompt = await lookups.getReviewPrompt(action.reviewPromptId ?? '');
      if (!prompt) return stay('The review prompt this link points to does not exist in this library.');
      return { action, message: null };
    }

    const document = lookups.documents.find((d) => d.id === action.documentId);
    if (!document) {
      return stay(lookups.removedDocuments.some((d) => d.id === action.documentId)
        ? 'The document this link points to was removed from your library. Restore it in Library to open it.'
        : 'The document this link points to is not in your library.');
    }
    const target = { ...action };
    const messages: string[] = [];
    if (target.page && target.page > document.page_count) {
      messages.push(`The document has no page ${target.page}.`);
      target.page = null;
    }
    if (target.annotationId) {
      const annotation = await lookups.getAnnotation(target.annotationId);
      if (!annotation || annotation.deleted_at || annotation.document_id !== document.id) {
        messages.push('The highlight this link points to no longer exists; opened the document instead.');
        target.annotationId = null;
      }
    }
    return { action: target, message: messages.join(' ') || null };
  } catch (error) {
    return stay(`Could not open the link: ${error instanceof Error ? error.message : String(error)}`);
  }
}
