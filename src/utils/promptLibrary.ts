/** FR-11.11 — managing every stored prompt, not only the due card. */

import { getUniqueClozeIndices } from './cloze';
import type { ReviewPromptRecord } from './promptTypes';

export type PromptState = 'active' | 'paused' | 'draft' | 'retired';
export type PromptFilter = 'all' | PromptState;

export const PROMPT_FILTERS: readonly { id: PromptFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'paused', label: 'Paused' },
  { id: 'draft', label: 'Drafts' },
  { id: 'retired', label: 'Retired' },
];

export function promptState(prompt: ReviewPromptRecord): PromptState {
  if (prompt.status !== 'adopted') return prompt.status;
  return prompt.paused_at ? 'paused' : 'active';
}

export function filterPrompts(prompts: readonly ReviewPromptRecord[], filter: PromptFilter): ReviewPromptRecord[] {
  return prompts
    .filter((prompt) => filter === 'all' || promptState(prompt) === filter)
    .sort((a, b) => b.priority - a.priority || b.created_at.localeCompare(a.created_at));
}

/** A retired prompt returns to review only if the user had adopted it (FR-11.5). */
export function restoreRetired(prompt: ReviewPromptRecord): ReviewPromptRecord {
  return { ...prompt, status: prompt.adopted_at ? 'adopted' : 'draft', paused_at: null };
}

export function variantIndices(prompt: ReviewPromptRecord): number[] {
  if (prompt.prompt_type !== 'cloze') return [0];
  const indices = getUniqueClozeIndices(prompt.question);
  return indices.length ? indices : [0];
}

/** Earliest due date across variants; null means due now. */
export function nextDueAt(schedules: readonly ({ due_at: string } | null)[]): string | null {
  if (schedules.length === 0 || schedules.some((schedule) => !schedule)) return null;
  return schedules.map((schedule) => schedule!.due_at).sort()[0];
}

/** `YYYY-MM-DD` from a date input, as local midnight in ISO form. */
export function dueAtFromDateInput(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getMonth() === month - 1 && date.getDate() === day ? date.toISOString() : null;
}
