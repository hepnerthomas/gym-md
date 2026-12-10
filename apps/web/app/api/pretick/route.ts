import { countExtractionRunsSince, getDb, parseMapsLink, recordExtractionRun, resolveMapsLink } from '@gymmd/db';
import {
  PlacesError,
  anthropicCreateMessage,
  extractInventory,
  googlePlacePhotos,
  presenceOnly,
  type Photo,
} from '@gymmd/extract';
import { MAX_PHOTOS, MAX_PHOTO_BYTES, photoReading, type PretickResponse } from '@/lib/photo-reading';

/** Reading ten photos can take the best part of a minute. */
export const maxDuration = 120;

const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

const problem = (status: number, error: string) => Response.json({ error }, { status });
const text = (value: FormDataEntryValue | null, max: number): string =>
  (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Reads photos of a gym and returns the equipment seen, for the form to
 * pre-tick. Nothing is published here and no photo is stored: uploads are held
 * in memory for the one model call, and Maps photos are passed to the model as
 * links without being downloaded.
 */
export async function POST(request: Request) {
  const enabled = photoReading();
  const form = await request.formData();
  const source = text(form.get('source'), 10);
  if (source !== 'upload' && source !== 'maps') return problem(400, 'Unknown photo source.');
  if (!enabled[source]) return problem(503, 'Reading photos is not set up on this site yet.');

  const db = getDb();
  const cap = Number(process.env.PHOTO_READS_PER_DAY ?? 100);
  if ((await countExtractionRunsSince(db, new Date(Date.now() - 24 * 60 * 60 * 1000))) >= cap) {
    return problem(429, 'Photo reading has hit its daily limit. Tick the list by hand, or try again tomorrow.');
  }

  let photos: Photo[] = [];
  let place: { placeId: string; placeName: string } | undefined;

  if (source === 'upload') {
    const files = form.getAll('photos').filter((entry): entry is File => entry instanceof File);
    if (files.length === 0) return problem(400, 'Choose at least one photo.');
    if (files.length > MAX_PHOTOS) return problem(400, `Choose up to ${MAX_PHOTOS} photos.`);
    for (const file of files) {
      if (!MEDIA_TYPES.includes(file.type as MediaType)) return problem(400, 'Photos must be JPEG, PNG or WebP.');
      if (file.size > MAX_PHOTO_BYTES) return problem(400, 'One of the photos is too large.');
      photos.push({
        kind: 'bytes',
        mediaType: file.type as MediaType,
        base64: Buffer.from(await file.arrayBuffer()).toString('base64'),
      });
    }
  } else {
    const parsed = parseMapsLink(text(form.get('mapsLink'), 2000));
    if (!parsed) return problem(400, 'Paste the Google Maps link for the gym first.');
    const link = await resolveMapsLink(parsed);
    const typed = [text(form.get('name'), 80), text(form.get('city'), 60)].filter(Boolean).join(' ');
    const query = link.placeName ?? typed;
    if (query.length < 3) return problem(400, 'Enter the gym name and city, so the gym can be found on Google Maps.');
    try {
      const found = await googlePlacePhotos(
        { text: query, near: link.lat !== null && link.lng !== null ? { lat: link.lat, lng: link.lng } : null },
        process.env.GOOGLE_MAPS_API_KEY ?? '',
        fetch,
        process.env.PLACES_API_BASE,
      );
      if (!found) return problem(404, 'Google Maps has no place matching that link. Tick the list by hand.');
      place = { placeId: found.placeId, placeName: found.displayName };
      photos = await found.photos(MAX_PHOTOS);
    } catch (error) {
      console.error('[pretick] Places lookup failed:', error instanceof PlacesError ? error.message : error);
      return problem(502, 'Google Maps could not be reached. Tick the list by hand.');
    }
    if (photos.length === 0) {
      const empty: PretickResponse = { items: [], unknownItems: [], photosRead: 0, photosFailed: 0, source, ...place };
      return Response.json(empty);
    }
  }

  const startedAt = new Date();
  let result;
  try {
    result = await extractInventory(photos, { create: anthropicCreateMessage() });
  } catch (error) {
    console.error('[pretick] extraction failed:', error instanceof Error ? error.message : error);
    return problem(503, 'The photos could not be read right now. Tick the list by hand.');
  }
  const { usage } = result;
  for (const reason of result.problems) console.error(`[pretick] batch failed: ${reason}`);
  // Nothing was read at all: say so, and do not count a run that cost nothing against the daily cap.
  if (usage.framesFailed === usage.framesSent) {
    return problem(503, 'The photos could not be read right now. Tick the list by hand.');
  }
  await recordExtractionRun(db, usage, startedAt);
  console.log(
    `[pretick] ${source}: ${usage.framesSent} photos, ${usage.tokensIn} in, ${usage.tokensOut} out, $${usage.costUsd} (${usage.model})`,
  );

  // Public listing photos only establish that something is there, never how many.
  const items = source === 'maps' ? presenceOnly(result.items) : result.items;
  const body: PretickResponse = {
    items: items.map(({ equipmentId, count, attributes, confidence }) => ({ equipmentId, count, attributes, confidence })),
    unknownItems: result.unknownItems,
    photosRead: usage.framesSent - usage.framesFailed,
    photosFailed: usage.framesFailed,
    source,
    ...place,
  };
  return Response.json(body);
}
