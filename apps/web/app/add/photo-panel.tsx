'use client';

import { useState, type ChangeEvent } from 'react';
import { MAX_PHOTOS, type PhotoReading, type PretickResponse } from '@/lib/photo-reading';

interface Props {
  reading: PhotoReading;
  /** The Maps button needs the link typed into the form, so it is offered for new gyms only. */
  maps: { name: string; city: string; mapsLink: string } | null;
  /** Ticks what the photos or website showed and returns how many boxes that added. */
  onResult: (result: PretickResponse) => number;
}

const LONGEST_EDGE = 1568;

/** Shrinks a photo in the browser so uploads stay small and no full-size original leaves the phone. */
async function shrink(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, LONGEST_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  } catch {
    return null; // not a picture this browser can open
  }
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** What to tell the person after a website read: what was read, and why nothing was ticked if nothing was. */
function websiteMessage(data: PretickResponse, added: number): string {
  const site = data.website;
  const gym = data.placeName || 'this gym';
  if (!site) return 'The website could not be read. Tick the list by hand.';
  switch (site.result) {
    case 'no_website':
      return `Google Maps lists no website for ${gym}. Tick the list by hand, or start from photos.`;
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

export function PhotoPanel({ reading, maps, onResult }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [extra, setExtra] = useState('');

  async function read(body: FormData, waiting: string) {
    setBusy(true);
    setMessage(waiting);
    setExtra('');
    try {
      const response = await fetch('/api/pretick', { method: 'POST', body });
      const data = (await response.json()) as PretickResponse & { error?: string };
      if (!response.ok) {
        setMessage(data.error ?? 'The photos could not be read. Tick the list by hand.');
        return;
      }
      const added = onResult(data);
      if (data.source === 'website') {
        setMessage(websiteMessage(data, added));
        const notes: string[] = [];
        if (data.website?.result === 'read' && data.website.evidence) {
          notes.push(`Matched to ${data.placeName || 'this branch'} by: “${data.website.evidence}”.`);
        }
        if (data.unknownItems.length > 0) {
          notes.push(`Also mentioned, but not on the list yet: ${data.unknownItems.slice(0, 6).join('; ')}.`);
        }
        setExtra(notes.join(' '));
        return;
      }
      const from = data.placeName ? ` of ${data.placeName} on Google Maps` : '';
      const photos = `${data.photosRead} ${data.photosRead === 1 ? 'photo' : 'photos'}${from}`;
      if (data.photosRead === 0) {
        setMessage(
          data.placeName
            ? `${data.placeName} has no public photos on Google Maps. Tick the list by hand.`
            : 'None of the photos could be read. Tick the list by hand.',
        );
      } else if (added === 0) {
        setMessage(`Read ${photos}, but found nothing new to tick. Tick the list by hand.`);
      } else {
        setMessage(
          `Ticked ${added} ${added === 1 ? 'item' : 'items'} from ${photos}. Check each one before you publish.`,
        );
      }
      if (data.unknownItems.length > 0) {
        setExtra(`Also spotted, but not on the list yet: ${data.unknownItems.slice(0, 6).join('; ')}.`);
      }
    } catch {
      setMessage('The photos could not be read. Check your connection, or tick the list by hand.');
    } finally {
      setBusy(false);
    }
  }

  async function readUploads(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])].slice(0, MAX_PHOTOS);
    event.target.value = '';
    if (files.length === 0) return;
    setBusy(true);
    setMessage('Preparing your photos.');
    const body = new FormData();
    body.set('source', 'upload');
    let kept = 0;
    for (const file of files) {
      const small = await shrink(file);
      if (small) {
        body.append('photos', small, `photo-${kept++}.jpg`);
      }
    }
    if (kept === 0) {
      setBusy(false);
      setMessage('Those files could not be opened as photos. Try JPEG or PNG.');
      return;
    }
    await read(body, `Reading ${kept} ${kept === 1 ? 'photo' : 'photos'}. This can take a minute.`);
  }

  async function readMaps() {
    if (!maps) return;
    const body = new FormData();
    body.set('source', 'maps');
    body.set('mapsLink', maps.mapsLink);
    body.set('name', maps.name);
    body.set('city', maps.city);
    await read(body, 'Finding the gym on Google Maps and reading its photos. This can take a minute.');
  }

  async function readWebsite() {
    if (!maps) return;
    const body = new FormData();
    body.set('source', 'website');
    body.set('mapsLink', maps.mapsLink);
    body.set('name', maps.name);
    body.set('city', maps.city);
    await read(body, "Finding the gym's website and reading it. This can take half a minute.");
  }

  if (!reading.upload && !reading.maps) return null;

  return (
    <section className="form-section" aria-labelledby="photos-heading">
      <h2 id="photos-heading">Get a head start</h2>
      <p>
        Optional. The gym&apos;s website or photos can tick the list for you. You then correct it, because both miss
        things.
      </p>
      <div className="photo-actions">
        {reading.maps && maps && (
          <div>
            <button
              type="button"
              className="button button-quiet"
              onClick={readWebsite}
              disabled={busy || maps.mapsLink.trim() === ''}
            >
              Read the gym&apos;s website
            </button>
            <span className="field-hint">
              Uses the website on the gym&apos;s Google Maps listing. For a chain, only this branch&apos;s own page
              counts.
            </span>
          </div>
        )}
        {reading.maps && maps && (
          <div>
            <button
              type="button"
              className="button button-quiet"
              onClick={readMaps}
              disabled={busy || maps.mapsLink.trim() === ''}
            >
              Read the Google Maps photos
            </button>
            <span className="field-hint">Uses the link above. Public photos show little, so expect a short list.</span>
          </div>
        )}
        {reading.upload && (
          <label className="field">
            <span>Your own photos of the gym floor (up to {MAX_PHOTOS})</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={readUploads} disabled={busy} />
            <span className="field-hint">Photos are read once and not kept.</span>
          </label>
        )}
      </div>
      <p className="photo-status" role="status" data-busy={busy}>
        {message}
      </p>
      {extra && <p className="photo-status">{extra}</p>}
    </section>
  );
}
