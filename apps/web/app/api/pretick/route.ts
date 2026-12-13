import { countExtractionRunsSince, findGymSlugByPlaceId, getDb, parseMapsLink, resolveMapsLink } from '@gymmd/db';
import { PlacesError, placeBranch, tidyPlaceName, type Photo } from '@gymmd/extract';
import { MAX_PHOTOS, MAX_PHOTO_BYTES, photoReading, type AutoReadResponse, type PretickResponse } from '@/lib/photo-reading';
import { readGym, readPhotos } from '@/lib/public-read';

/** A dozen photos and a website can take the best part of a minute. */
export const maxDuration = 120;

const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type MediaType = (typeof MEDIA_TYPES)[number];
type Db = ReturnType<typeof getDb>;

const problem = (status: number, error: string) => Response.json({ error }, { status });

/**
 * The link named one exact place and the search returned others: most likely
 * sister branches. Reading one of those would list the wrong gym's equipment.
 */
const WRONG_PLACE =
  'Google Maps search did not return the exact place in that link, only others with a similar name. Nothing was read, so that the wrong branch is not listed.';

const text = (value: FormDataEntryValue | null, max: number): string =>
  (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The photos sent with the request, held in memory. A string is what is wrong with them. */
async function uploadedPhotos(form: FormData): Promise<Photo[] | string> {
  const files = form.getAll('photos').filter((entry): entry is File => entry instanceof File);
  if (files.length > MAX_PHOTOS) return `Choose up to ${MAX_PHOTOS} photos.`;
  const photos: Photo[] = [];
  for (const file of files) {
    if (!MEDIA_TYPES.includes(file.type as MediaType)) return 'Photos must be JPEG, PNG or WebP.';
    if (file.size > MAX_PHOTO_BYTES) return 'One of the photos is too large.';
    photos.push({
      kind: 'bytes',
      mediaType: file.type as MediaType,
      base64: Buffer.from(await file.arrayBuffer()).toString('base64'),
    });
  }
  return photos;
}

/**
 * Two things are served here, and neither publishes or stores anything.
 *
 * `upload` reads photos a contributor added while filling in the checklist.
 *
 * `auto` is what "Publish gym" runs for a new gym: it finds the place the Maps
 * link points at, stops if that place is already listed, and otherwise reads
 * the gym's own website and its photos together. The photos are the
 * contributor's if they added any, and the gym's public Google Maps photos if
 * not. Every photo, and every page fetched, is held in memory for the one
 * model call and then dropped.
 */
export async function POST(request: Request) {
  const enabled = photoReading();
  const form = await request.formData();
  const source = text(form.get('source'), 10);
  if (source !== 'upload' && source !== 'auto') return problem(400, 'Unknown source.');
  if (!enabled[source]) return problem(503, 'Reading photos is not set up on this site yet.');

  const db = getDb();
  const cap = Number(process.env.PHOTO_READS_PER_DAY ?? 100);
  if ((await countExtractionRunsSince(db, new Date(Date.now() - 24 * 60 * 60 * 1000))) >= cap) {
    return problem(429, 'Reading has hit its daily limit. Tick the list by hand, or try again tomorrow.');
  }

  const photos = await uploadedPhotos(form);
  if (typeof photos === 'string') return problem(400, photos);
  if (source === 'auto') return autoRead(form, db, photos);

  if (photos.length === 0) return problem(400, 'Choose at least one photo.');
  const read = await readPhotos(db, photos, 'upload');
  if (read.read === 0) return problem(503, 'The photos could not be read right now. Tick the list by hand.');
  const body: PretickResponse = { items: read.items, unknownItems: read.unknownItems, photosRead: read.read, photosFailed: read.failed };
  return Response.json(body);
}

async function autoRead(form: FormData, db: Db, uploads: Photo[]): Promise<Response> {
  const parsed = parseMapsLink(text(form.get('mapsLink'), 2000));
  if (!parsed) {
    return problem(400, 'Paste the Google Maps link for the gym. Open the gym in Google Maps, choose Share, then copy the link.');
  }
  const link = await resolveMapsLink(parsed);
  // The link names the gym. One that carries only a point on the map does not say which business is meant.
  const query = link.placeName ?? '';
  if (query.length < 3) {
    return problem(
      400,
      'That link does not say which gym it is. Open the gym itself in Google Maps, choose Share, then copy that link.',
    );
  }

  const apiKey = process.env.GOOGLE_MAPS_API_KEY ?? '';
  let found;
  try {
    found = await placeBranch(
      { text: query, near: link.lat !== null && link.lng !== null ? { lat: link.lat, lng: link.lng } : null, cid: link.cid },
      apiKey,
      fetch,
      process.env.PLACES_API_BASE,
    );
  } catch (error) {
    console.error('[pretick] Places lookup failed:', error instanceof PlacesError ? error.message : error);
    return problem(502, 'Google Maps could not be reached.');
  }
  if (!found) return problem(404, 'Google Maps has no place matching that link. Check the link and try again.');
  if (found.exact === false) return problem(404, WRONG_PLACE);
  const branch = found;

  const place = { placeId: branch.placeId, name: tidyPlaceName(branch.name), city: branch.city, area: branch.areas[0] ?? null };
  const empty: AutoReadResponse = {
    place,
    items: [],
    unknownItems: [],
    photos: { source: 'none', read: 0, failed: 0 },
    website: { page: '', result: 'no_website', evidence: '' },
  };
  const existsSlug = await findGymSlugByPlaceId(db, branch.placeId);
  if (existsSlug) return Response.json({ ...empty, existsSlug } satisfies AutoReadResponse);

  return Response.json({ place, ...(await readGym(db, branch, uploads, 'form')) } satisfies AutoReadResponse);
}
