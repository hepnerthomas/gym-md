'use client';

import { useState } from 'react';

/** Copies the gym's file, with the Claude preamble, to the clipboard. */
export function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      // Older browsers and non-secure pages: fall back to a selection copy.
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      setState(ok ? 'copied' : 'failed');
    }
    window.setTimeout(() => setState('idle'), 4000);
  }

  return (
    <>
      <button type="button" className="button button-copy" onClick={copy}>
        {state === 'copied' ? 'Copied' : 'Copy for Claude'}
      </button>
      <span className="copy-status" role="status">
        {state === 'copied' && 'Now paste it into a chat with Claude.'}
        {state === 'failed' && 'Copying is blocked here. Download the file instead.'}
      </span>
    </>
  );
}
