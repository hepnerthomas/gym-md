// Browser stand-in for apps/web/app/add/actions.ts: same checks, saved in this browser.
import { parseMapsLink } from '@repo/packages/db/src/maps-link.ts';
import type { InventoryItemInput } from '@repo/packages/db/src/inventory.ts';
import { submit } from '../store.ts';

export interface AddGymState {
  problems: string[];
  existsSlug?: string;
}

const line = (value: FormDataEntryValue | null, max: number): string =>
  (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max);

export async function publishGym(_previous: AddGymState, formData: FormData): Promise<AddGymState> {
  let items: InventoryItemInput[];
  try {
    items = JSON.parse(String(formData.get('items')));
  } catch {
    return { problems: ['The equipment list did not come through. Reload the page and try again.'] };
  }
  const peakTimes = line(formData.get('peakTimes'), 200) || null;
  const updateSlug = line(formData.get('gym'), 200);

  let result;
  if (updateSlug) {
    result = submit({ mode: 'update', slug: updateSlug, items, peakTimes });
  } else {
    const link = parseMapsLink(line(formData.get('mapsLink'), 2000));
    if (!link) {
      return {
        problems: [
          'Paste the Google Maps link for the gym. Open the gym in Google Maps, choose Share, then copy the link.',
        ],
      };
    }
    result = submit({
      mode: 'create',
      name: line(formData.get('name'), 80),
      city: line(formData.get('city'), 60),
      address: line(formData.get('address'), 160),
      mapsUrl: link.url,
      lat: link.lat,
      lng: link.lng,
      items,
      peakTimes,
    });
  }

  if (!result.ok) {
    if (result.code === 'invalid') return { problems: result.problems };
    if (result.code === 'exists') {
      return { problems: ['A gym with this name in this city is already listed.'], existsSlug: result.slug };
    }
    return { problems: ['That gym is no longer listed. Add it as a new gym.'] };
  }

  sessionFlag.published = result.slug;
  window.location.hash = `gym-${result.slug}`;
  return { problems: [] };
}

/** Lets the gym page show "Published" once after a successful submit. */
export const sessionFlag: { published: string | null } = { published: null };
