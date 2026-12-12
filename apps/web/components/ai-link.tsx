'use client';

import { useState } from 'react';

interface Props {
  /** What lands on the clipboard: a sentence for the assistant, with the link in it. */
  text: string;
}

/**
 * "Copy for AI". The way to use this site is to hand it to an
 * assistant: the button copies a ready sentence with the link, and the person
 * pastes it and adds what they need.
 */
export function AiLinkButton({ text }: Props) {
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
    window.setTimeout(() => setState('idle'), 5000);
  }

  return (
    <>
      <button type="button" className="button button-copy" onClick={copy}>
        {state === 'copied' ? 'Copied' : 'Copy for AI'}
      </button>
      <span className="copy-status" role="status">
        {state === 'copied' && 'Paste it into Claude or ChatGPT and say what you need.'}
        {state === 'failed' && 'Copying is blocked here. Copy this page’s address from the address bar instead.'}
      </span>
    </>
  );
}
