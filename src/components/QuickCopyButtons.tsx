/** FR-14.1 — copy one item as Markdown or plain text. */

import { useState } from 'react';
import { copyQuickCopy, type QuickCopyFormat, type QuickCopyItem } from '../utils/quickCopy';

export interface QuickCopyButtonsProps {
  /** Built on click, so unsaved edits and source lookups are current. */
  item: () => QuickCopyItem | Promise<QuickCopyItem>;
  className?: string;
}

export function QuickCopyButtons({ item, className = 'button micro' }: QuickCopyButtonsProps) {
  const [status, setStatus] = useState('');

  const copy = async (format: QuickCopyFormat) => {
    setStatus('');
    try {
      await copyQuickCopy(await item(), format);
      setStatus(format === 'plain' ? 'Copied as text' : 'Copied as Markdown');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <>
      <button type="button" className={className} onClick={() => void copy('markdown')}>Copy Markdown</button>
      <button type="button" className={className} onClick={() => void copy('plain')}>Copy text</button>
      {status && <small role="status">{status}</small>}
    </>
  );
}
