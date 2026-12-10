'use server';

import { redirect } from 'next/navigation';
import {
  countSubmissionsSince,
  getDb,
  parseMapsLink,
  resolveMapsLink,
  submitMemberInventory,
  type InventoryItemInput,
} from '@gymmd/db';
import type { Attributes } from '@gymmd/taxonomy';

export interface AddGymState {
  problems: string[];
  /** Set when the gym is already listed, so the form can link to its update page. */
  existsSlug?: string;
}

/** A site-wide ceiling on new submissions per hour, to bound a flood while there are no accounts. */
const MAX_SUBMISSIONS_PER_HOUR = 40;

const line = (value: FormDataEntryValue | null, max: number): string =>
  (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max);

function parseItems(raw: FormDataEntryValue | null): InventoryItemInput[] | null {
  if (typeof raw !== 'string' || raw.length > 100_000) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data.length > 300) return null;
  const items: InventoryItemInput[] = [];
  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null) return null;
    const { equipmentId, count, attributes } = entry as Record<string, unknown>;
    if (typeof equipmentId !== 'string' || typeof count !== 'number') return null;
    if (typeof attributes !== 'object' || attributes === null || Array.isArray(attributes)) return null;
    items.push({ equipmentId, count, attributes: attributes as Attributes });
  }
  return items;
}

export async function publishGym(_previous: AddGymState, formData: FormData): Promise<AddGymState> {
  // A hidden field people never see. Anything in it means a script filled the form.
  if (line(formData.get('website'), 10) !== '') {
    return { problems: ['Could not publish. Reload the page and try again.'] };
  }

  const items = parseItems(formData.get('items'));
  if (!items) return { problems: ['The equipment list did not come through. Reload the page and try again.'] };

  const db = getDb();
  const recent = await countSubmissionsSince(db, new Date(Date.now() - 60 * 60 * 1000));
  if (recent >= MAX_SUBMISSIONS_PER_HOUR) {
    return { problems: ['A lot of gyms are being added right now. Try again in a few minutes.'] };
  }

  const peakTimes = line(formData.get('peakTimes'), 200) || null;
  const updateSlug = line(formData.get('gym'), 200);

  let result;
  if (updateSlug) {
    result = await submitMemberInventory(db, { mode: 'update', slug: updateSlug, items, peakTimes });
  } else {
    const parsed = parseMapsLink(line(formData.get('mapsLink'), 2000));
    if (!parsed) {
      return {
        problems: [
          'Paste the Google Maps link for the gym. Open the gym in Google Maps, choose Share, then copy the link.',
        ],
      };
    }
    const link = await resolveMapsLink(parsed);
    const placeId = line(formData.get('placeId'), 300);
    result =await submitMemberInventory(db, {
      mode: 'create',
      name: line(formData.get('name'), 80),
      city: line(formData.get('city'), 60),
      address: line(formData.get('address'), 160),
      mapsUrl: link.url,
      placeId: /^[A-Za-z0-9_-]{10,300}$/.test(placeId) ? placeId : null,
      lat: link.lat,
      lng: link.lng,
      items,
      peakTimes,
    });
  }

  if (!result.ok) {
    if (result.code === 'invalid') return { problems: result.problems };
    if (result.code === 'exists') {
      return {
        problems: ['This gym is already listed.'],
        existsSlug: result.slug,
      };
    }
    return { problems: ['That gym is no longer listed. Add it as a new gym.'] };
  }

  redirect(`/gyms/${result.slug}?published`);
}
