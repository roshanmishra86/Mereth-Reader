/** FR-11.11 — every stored prompt, with the queue controls for each. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { renderClozeCard } from '../utils/cloze';
import type { ReviewPromptRecord } from '../utils/promptTypes';
import { PROMPT_TYPE_DESCRIPTIONS } from '../utils/promptTypes';
import { adoptReviewPrompt, listReviewPrompts, updateReviewPrompt } from '../utils/promptsIo';
import { getReviewSchedule, rescheduleReviewPrompt } from '../utils/reviewIo';
import { applyQueueControl } from '../utils/queueControls';
import {
  PROMPT_FILTERS,
  dueAtFromDateInput,
  filterPrompts,
  nextDueAt,
  promptState,
  restoreRetired,
  variantIndices,
  type PromptFilter,
} from '../utils/promptLibrary';
import { resolvePromptSource } from '../utils/quickCopyIo';
import { QuickCopyButtons } from './QuickCopyButtons';

export interface PromptChange {
  promptId: string;
  rescheduledTo?: string;
}

export interface PromptLibraryProps {
  /** Bump to reload after a change made outside the list. */
  refreshKey?: number;
  onEdit: (prompt: ReviewPromptRecord) => void;
  onChanged: (change: PromptChange) => void;
}

const STATE_LABELS = { active: 'Active', paused: 'Paused', draft: 'Draft', retired: 'Retired' } as const;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function loadDueDates(prompts: ReviewPromptRecord[]): Promise<Record<string, string | null>> {
  const entries = await Promise.all(
    prompts
      .filter((prompt) => prompt.status === 'adopted')
      .map(async (prompt) => {
        try {
          const schedules = await Promise.all(
            variantIndices(prompt).map(async (index) =>
              (await getReviewSchedule(prompt.id, index))
              // Matches the native due query: an unsplit cloze schedule covers its variants.
              ?? (prompt.prompt_type === 'cloze' ? getReviewSchedule(prompt.id, 0) : null)),
          );
          return [prompt.id, nextDueAt(schedules)] as const;
        } catch {
          return null;
        }
      }),
  );
  return Object.fromEntries(entries.filter((entry) => entry !== null));
}

export function PromptLibrary({ refreshKey = 0, onEdit, onChanged }: PromptLibraryProps) {
  const [prompts, setPrompts] = useState<ReviewPromptRecord[] | null>(null);
  const [dueDates, setDueDates] = useState<Record<string, string | null>>({});
  const [filter, setFilter] = useState<PromptFilter>('all');
  const [chosenDates, setChosenDates] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadSequence = useRef(0);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    try {
      const rows = await listReviewPrompts();
      if (sequence !== loadSequence.current) return;
      setPrompts(rows);
      const dates = await loadDueDates(rows);
      if (sequence === loadSequence.current) setDueDates(dates);
    } catch (err) {
      if (sequence !== loadSequence.current) return;
      setPrompts((previous) => previous ?? []);
      setError(message(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const run = async (change: PromptChange, action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    let succeeded = false;
    try {
      await action();
      succeeded = true;
    } catch (err) {
      setError(message(err));
    }
    // Reload either way: a failure usually means the row is stale (source deleted).
    await load();
    setBusy(false);
    if (succeeded) onChanged(change);
  };

  const update = (next: ReviewPromptRecord) => run({ promptId: next.id }, () => updateReviewPrompt(next));

  const reschedule = (prompt: ReviewPromptRecord) => {
    const dueAt = dueAtFromDateInput(chosenDates[prompt.id] ?? '');
    if (!dueAt) return;
    void run({ promptId: prompt.id, rescheduledTo: dueAt }, async () => {
      for (const index of variantIndices(prompt)) await rescheduleReviewPrompt(prompt.id, dueAt, index);
    });
  };

  const shown = filterPrompts(prompts ?? [], filter);

  return (
    <section className="prompt-library" aria-label="All prompts">
      <div className="prompt-library-filters" role="group" aria-label="Filter prompts by status">
        {PROMPT_FILTERS.map(({ id, label }) => (
          <button key={id} type="button" className="button compact" aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label} ({filterPrompts(prompts ?? [], id).length})
          </button>
        ))}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {prompts === null ? (
        <p role="status">Loading prompts…</p>
      ) : shown.length === 0 ? (
        <p role="status">{filter === 'all' ? 'No prompts yet. Use Remember on a highlight or note to write one.' : 'No prompts with this status.'}</p>
      ) : (
        <ul className="prompt-library-list">
          {shown.map((prompt) => {
            const state = promptState(prompt);
            const question = prompt.prompt_type === 'cloze' && state !== 'draft'
              ? renderClozeCard(prompt.question, undefined, false).plainTextPrompt
              : prompt.question;
            const due = dueDates[prompt.id];
            const source = prompt.annotation_id ? 'From an annotation' : prompt.note_id ? 'From a note' : 'Source removed';
            return (
              <li key={prompt.id} className="prompt-library-item">
                <b>{question}</b>
                {state === 'draft' && prompt.prompt_type !== 'cloze' && <p>{prompt.answer || 'No answer yet.'}</p>}
                <small>
                  <span className="prompt-library-state">{STATE_LABELS[state]}</span>
                  {' · '}{PROMPT_TYPE_DESCRIPTIONS[prompt.prompt_type]?.label ?? prompt.prompt_type}
                  {' · '}Priority {prompt.priority}
                  {' · '}{source}
                  {prompt.id in dueDates && (
                    <> · {due && new Date(due).getTime() > Date.now() ? `Due ${new Date(due).toLocaleDateString()}` : 'Due now'}</>
                  )}
                </small>
                <div className="prompt-library-actions">
                  <button type="button" className="button micro" disabled={busy} onClick={() => onEdit(prompt)}>Edit</button>
                  <QuickCopyButtons item={async () => ({ kind: 'prompt', record: prompt, source: await resolvePromptSource(prompt) })} />
                  {state === 'draft' && (
                    <button type="button" className="button micro primary" disabled={busy} onClick={() => void run({ promptId: prompt.id }, () => adoptReviewPrompt(prompt.id))}>Adopt</button>
                  )}
                  {state === 'active' && (
                    <button type="button" className="button micro" disabled={busy} onClick={() => void update(applyQueueControl(prompt, { type: 'pause' }))}>Pause</button>
                  )}
                  {state === 'paused' && (
                    <button type="button" className="button micro" disabled={busy} onClick={() => void update(applyQueueControl(prompt, { type: 'resume' }))}>Resume</button>
                  )}
                  {state === 'retired' ? (
                    <button type="button" className="button micro" disabled={busy} onClick={() => void update(restoreRetired(prompt))}>Un-retire</button>
                  ) : (
                    <button type="button" className="button micro" disabled={busy} onClick={() => void update(applyQueueControl(prompt, { type: 'retire' }))}>Retire</button>
                  )}
                  <button type="button" className="button micro" disabled={busy} onClick={() => void update(applyQueueControl(prompt, { type: 'set_priority', priority: prompt.priority + 1 }))}>Raise priority</button>
                  <button type="button" className="button micro" disabled={busy} onClick={() => void update(applyQueueControl(prompt, { type: 'set_priority', priority: prompt.priority - 1 }))}>Lower priority</button>
                  {prompt.status === 'adopted' && (
                    <span className="prompt-library-reschedule">
                      <input
                        type="date"
                        aria-label="Next review date"
                        value={chosenDates[prompt.id] ?? ''}
                        onChange={(event) => setChosenDates((previous) => ({ ...previous, [prompt.id]: event.target.value }))}
                      />
                      <button type="button" className="button micro" disabled={busy || !dueAtFromDateInput(chosenDates[prompt.id] ?? '')} onClick={() => reschedule(prompt)}>Reschedule</button>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
