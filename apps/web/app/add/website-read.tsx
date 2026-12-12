'use client';

import { useEffect, useRef, useState } from 'react';
import type { PretickResponse } from '@/lib/photo-reading';

interface Props {
  /** Off when the site has no keys for it, and when an existing gym is being updated. */
  enabled: boolean;
  name: string;
  city: string;
  mapsLink: string;
  /** Ticks what the website named and returns how many boxes that added. */
  onResult: (result: PretickResponse) => number;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** What to tell the person after a website read: what was read, and why nothing was ticked if nothing was. */
function websiteMessage(data: PretickResponse, added: number): string {
  const site = data.website;
  const gym = data.placeName || 'this gym';
  if (!site) return 'The website could not be read. Tick the list by hand.';
  switch (site.result) {
    case 'no_website':
      return `${gym} has no website on its Google Maps listing, so there was nothing to read.`;
    case 'whole_chain':
      return `${site.page} describes the whole chain, not this branch, so nothing was ticked.`;
    case 'other_location':
      return `${site.page} is about a different branch, so nothing was ticked.`;
    case 'unclear':
      return `Could not confirm that ${site.page} is about this branch, so nothing was ticked.`;
    case 'robots':
      return `${site.page} asks not to be read automatically. Tick the list by hand.`;
    case 'unreachable':
      return `${site.page} could not be opened. Tick the list by hand.`;
    case 'failed':
      return `${site.page} could not be read right now. Tick the list by hand.`;
    case 'read':
      if (data.items.length === 0) return `Read ${site.page}, but it names no equipment. Tick the list by hand.`;
      if (added === 0) return `Read ${site.page}, but found nothing new to tick.`;
      return `Ticked ${plural(added, 'item', 'items')} from ${site.page}. A website can be out of date: check each one before you publish.`;
  }
}

/** Whether the text is plausibly a Google Maps link. The server decides for certain; this only avoids asking it about half-typed text. */
function looksLikeMapsLink(text: string): boolean {
  try {
    const url = new URL(text.includes('://') ? text : `https://${text}`);
    const host = url.hostname.toLowerCase();
    if (host === 'maps.app.goo.gl' || host === 'share.google') return url.pathname.length > 1;
    if (host === 'goo.gl') return url.pathname.startsWith('/maps');
    return /^(www\.|maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host) && (url.pathname.length > 1 || url.search.length > 1);
  } catch {
    return false;
  }
}

interface SiteStatus {
  busy: boolean;
  message: string;
  extra: string;
  /** The check itself failed (as opposed to finding nothing), so offering another go makes sense. */
  retry: boolean;
}

const QUIET: SiteStatus = { busy: false, message: '', extra: '', retry: false };

/**
 * Reads the gym's own website as soon as its Google Maps link is pasted, and
 * reports under the link field what it read and which branch it matched.
 * Nobody has to ask for it; it runs once per link.
 */
export function WebsiteRead({ enabled, name, city, mapsLink, onResult }: Props) {
  // The gym's website is read without being asked, once per pasted link.
  const [site, setSite] = useState<SiteStatus>(QUIET);
  const [again, setAgain] = useState(0);
  const attempt = useRef<{ link: string; again: number; needsName: boolean; named: string } | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const apply = useRef(onResult);
  apply.current = onResult;

  const auto = enabled;
  const link = mapsLink.trim();
  const named = `${name.trim()}|${city.trim()}`;

  useEffect(() => {
    if (!auto || !looksLikeMapsLink(link)) return;
    const last = attempt.current;
    // One read per link. The exception: a link that carries no name is tried again once a name and city are typed.
    if (last && last.link === link && last.again === again && !(last.needsName && named !== last.named && named.length > 3)) return;

    // Wait for the typing or pasting to stop.
    const timer = setTimeout(async () => {
      inFlight.current?.abort();
      const controller = new AbortController();
      inFlight.current = controller;
      attempt.current = { link, again, needsName: false, named };
      setSite({ ...QUIET, busy: true, message: "Checking the gym's website. This can take half a minute; carry on below." });

      const [typedName = '', typedCity = ''] = named.split('|');
      const body = new FormData();
      body.set('source', 'website');
      body.set('mapsLink', link);
      body.set('name', typedName);
      body.set('city', typedCity);
      try {
        const response = await fetch('/api/pretick', { method: 'POST', body, signal: controller.signal });
        const data = (await response.json()) as PretickResponse & { error?: string };
        if (controller.signal.aborted) return;
        if (response.status === 400) {
          // The link alone does not say which gym; wait for the name and city.
          attempt.current = { link, again, needsName: true, named };
          setSite(QUIET);
        } else if (response.status === 404) {
          setSite({ ...QUIET, message: data.error ?? 'Google Maps has no place matching that link.' });
        } else if (!response.ok) {
          setSite({ ...QUIET, message: "The gym's website could not be checked right now.", retry: true });
        } else {
          const added = apply.current(data);
          const notes: string[] = [];
          if (data.website?.result === 'read' && data.website.evidence) {
            notes.push(`Matched to ${data.placeName || 'this branch'} by: “${data.website.evidence}”.`);
          }
          if (data.unknownItems.length > 0) {
            notes.push(`Also mentioned, but not on the list yet: ${data.unknownItems.slice(0, 6).join('; ')}.`);
          }
          const failed = data.website?.result === 'unreachable' || data.website?.result === 'failed';
          setSite({ busy: false, message: websiteMessage(data, added), extra: notes.join(' '), retry: failed });
        }
      } catch {
        if (!controller.signal.aborted) {
          setSite({ ...QUIET, message: "The gym's website could not be checked. Check your connection.", retry: true });
        }
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [auto, link, named, again]);

  // A read in flight when the form goes away has nowhere to report to.
  useEffect(() => () => inFlight.current?.abort(), []);


  // The check starts just after the link is pasted, so the person is still at the link field:
  // bring the note into view then. Later updates leave the page where it is.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (site.busy) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [site.busy]);

  if (!enabled || (site.message === '' && !site.retry)) return null;

  return (
    <div className="site-status field-wide" ref={box}>
      <p className="photo-status" role="status" data-busy={site.busy}>
        {site.message}
      </p>
      {site.extra && <p className="photo-status">{site.extra}</p>}
      {site.retry && (
        <button type="button" className="link-button" onClick={() => setAgain((count) => count + 1)}>
          Check the website again
        </button>
      )}
    </div>
  );
}
