// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsTemplates } from './SettingsTemplates';
import { defaultTemplate } from '../utils/templateStore';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

let stored: string | null;
const saved = () => JSON.parse(stored!);
beforeEach(() => {
  stored = null;
  vi.mocked(invoke).mockReset().mockImplementation(async (command: string, args?: unknown) => {
    if (command === 'db_get_settings') return stored ? [{ key: 'note_templates', value: stored }] : [];
    if (command === 'db_save_settings') stored = (args as { value: string }).value;
    return undefined;
  });
});
afterEach(cleanup);

const mount = async () => {
  render(<SettingsTemplates />);
  await act(async () => {});
};
const editor = () => screen.getByRole('textbox', { name: 'Template' }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(editor(), { target: { value } });
const click = async (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

describe('Settings templates (FR-10.7)', () => {
  it('previews the edit before it is saved, then saves a version', async () => {
    await mount();
    expect(editor().value).toBe(defaultTemplate('source'));
    type('# {{source_title}} by {{source_author}}');
    expect(screen.getByRole('region', { name: 'Preview' }).textContent).toContain('Example book by A. Author');
    expect(stored).toBeNull();
    await click('Save template');
    expect(saved().source).toMatchObject({ version: 1, body: '# {{source_title}} by {{source_author}}' });
    expect(screen.getByText(/Version 1/)).toBeTruthy();
  });

  it('resets to the default and can bring an earlier version back', async () => {
    await mount();
    type('custom');
    await click('Save template');
    await click('Reset to default');
    expect(editor().value).toBe(defaultTemplate('source'));
    expect(saved().source.version).toBe(2);
    await click('Restore version 1');
    expect(editor().value).toBe('custom');
  });

  it('will not save an annotation template that repeats the quotation', async () => {
    await mount();
    fireEvent.click(screen.getByRole('radio', { name: 'Annotation insertion' }));
    type('{{quote}}');
    expect(screen.getByRole('alert').textContent).toMatch(/quoted passage/i);
    expect((screen.getByRole('button', { name: 'Save template' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says when saving fails and keeps the draft', async () => {
    await mount();
    vi.mocked(invoke).mockRejectedValue('disk full');
    type('custom');
    await click('Save template');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('disk full'));
    expect(editor().value).toBe('custom');
  });
});
