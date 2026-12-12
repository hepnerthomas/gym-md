'use client';

import { useState, type ChangeEvent } from 'react';
import { prepareMedia } from '@/lib/media';
import { MAX_PHOTOS, type PretickResponse } from '@/lib/photo-reading';

interface Props {
  /** Ticks what the photos showed and returns how many boxes that added. */
  onResult: (result: PretickResponse) => number;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/**
 * Beside the checklist: photos or a video of the gym floor tick boxes for the
 * person, who then corrects them. Photos are shrunk and videos turned into
 * still frames in the browser; nothing is kept after it has been read.
 */
export function PhotoPanel({ onResult }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [extra, setExtra] = useState('');

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    setBusy(true);
    setExtra('');
    setMessage('Preparing your photos and videos.');
    try {
      const { images } = await prepareMedia(files, MAX_PHOTOS);
      if (images.length === 0) {
        setMessage('Those files could not be opened on this device. Try JPEG or PNG photos.');
        return;
      }
      setMessage(`Reading ${plural(images.length, 'picture', 'pictures')}. This can take a minute.`);
      const body = new FormData();
      body.set('source', 'upload');
      images.forEach((image, index) => body.append('photos', image, `photo-${index}.jpg`));
      const response = await fetch('/api/pretick', { method: 'POST', body });
      const data = (await response.json()) as PretickResponse & { error?: string };
      if (!response.ok) {
        setMessage(data.error ?? 'The photos could not be read. Tick the list by hand.');
        return;
      }
      const added = onResult(data);
      const seen = plural(data.photosRead, 'picture', 'pictures');
      setMessage(
        added === 0
          ? `Read ${seen}, but found nothing new to tick.`
          : `Ticked ${plural(added, 'item', 'items')} from ${seen}. Check each one before you publish.`,
      );
      if (data.unknownItems.length > 0) {
        setExtra(`Also spotted, but not on the list yet: ${data.unknownItems.slice(0, 6).join('; ')}.`);
      }
    } catch {
      setMessage('The photos could not be read. Check your connection, or tick the list by hand.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="form-section" aria-labelledby="photos-heading">
      <h2 id="photos-heading">Start from photos or a video</h2>
      <p>Optional. They tick the list for you; you then correct it, because a camera misses things.</p>
      <div className="photo-actions">
        <label className="field">
          <span>Photos or a walk-through video of the gym floor</span>
          <input type="file" accept="image/jpeg,image/png,image/webp,video/*" multiple onChange={read} disabled={busy} />
          <span className="field-hint">
            Up to {MAX_PHOTOS} pictures are read; a video is sampled for still frames on your device and is not uploaded.
            Nothing is kept.
          </span>
        </label>
      </div>
      <p className="photo-status" role="status" data-busy={busy}>
        {message}
      </p>
      {extra && <p className="photo-status">{extra}</p>}
    </section>
  );
}
