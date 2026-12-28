import { describe, expect, it } from 'vitest';
import { createDefaultPromptRecord, type ReviewPromptRecord } from './promptTypes';
import { dueAtFromDateInput, filterPrompts, nextDueAt, promptState, restoreRetired, variantIndices } from './promptLibrary';

const make = (over: Partial<ReviewPromptRecord>): ReviewPromptRecord => ({
  ...createDefaultPromptRecord({ id: 'p', note_id: 'n', question: 'Q?' }),
  ...over,
});

describe('prompt library policy (FR-11.11)', () => {
  const draft = make({ id: 'd', status: 'draft' });
  const active = make({ id: 'a', status: 'adopted', adopted_at: '2026-01-01T00:00:00Z' });
  const paused = make({ id: 'z', status: 'adopted', paused_at: '2026-01-02T00:00:00Z' });
  const retired = make({ id: 'r', status: 'retired' });
  const all = [draft, active, paused, retired];

  it('classifies and filters every state', () => {
    expect(all.map(promptState)).toEqual(['draft', 'active', 'paused', 'retired']);
    expect(filterPrompts(all, 'all')).toHaveLength(4);
    for (const [filter, id] of [['draft', 'd'], ['active', 'a'], ['paused', 'z'], ['retired', 'r']] as const) {
      expect(filterPrompts(all, filter).map((p) => p.id)).toEqual([id]);
    }
  });

  it('orders by priority, then newest first', () => {
    const list = [
      make({ id: 'old', created_at: '2026-01-01T00:00:00Z' }),
      make({ id: 'new', created_at: '2026-02-01T00:00:00Z' }),
      make({ id: 'high', priority: 2, created_at: '2025-01-01T00:00:00Z' }),
    ];
    expect(filterPrompts(list, 'all').map((p) => p.id)).toEqual(['high', 'new', 'old']);
  });

  it('un-retires to adopted only if the user had adopted it (FR-11.5)', () => {
    expect(restoreRetired({ ...retired, adopted_at: '2026-01-01T00:00:00Z' }).status).toBe('adopted');
    expect(restoreRetired({ ...retired, adopted_at: null }).status).toBe('draft');
  });

  it('knows every scheduled variant of a cloze prompt', () => {
    expect(variantIndices(active)).toEqual([0]);
    expect(variantIndices(make({ prompt_type: 'cloze', question: '{{c2::b}} {{c1::a}}' }))).toEqual([1, 2]);
  });

  it('reports the earliest due date, or due now when any variant is unscheduled', () => {
    expect(nextDueAt([{ due_at: '2026-03-01T00:00:00Z' }, { due_at: '2026-02-01T00:00:00Z' }])).toBe('2026-02-01T00:00:00Z');
    expect(nextDueAt([{ due_at: '2026-03-01T00:00:00Z' }, null])).toBeNull();
    expect(nextDueAt([])).toBeNull();
  });

  it('turns a chosen date into local midnight and rejects junk', () => {
    expect(dueAtFromDateInput('2027-03-04')).toBe(new Date(2027, 2, 4).toISOString());
    expect(dueAtFromDateInput('')).toBeNull();
    expect(dueAtFromDateInput('2027-02-31')).toBeNull();
  });
});
