import { countExtractionRunsSince, getDb, parseMapsLink, recordExtractionRun, resolveMapsLink } from '@gymmd/db';
import {
  PlacesError,
  WebsiteError,
  anthropicCreateMessage,
  confirmBranch,
  extractFromWebsite,
  extractInventory,
  googlePlacePhotos,
  placeBranch,
  presenceOnly,
  readGymWebsite,
  systemResolveHost,
  type Photo,
} from '@gymmd/extract';
import { MAX_PHOTOS, MAX_PHOTO_BYTES, photoReading, type PretickResponse, type WebsiteOutcome } from '@/lib/photo-reading';

/** Reading ten photos can take the best part of a minute. */
export const maxDuration = 120;

const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

const problem = (status: number, error: string) => Response.json({ error }, { status });

/**
 * The link named one exact place and the search returned others: most likely
 * sister branches. Reading one of those would list the wrong gym's equipment.
 */
const WRONG_PLACE =
  'Google Maps search did not return the exact place in that link, only others with a similar name. Nothing was read, so that the wrong branch is not listed. Tick the list by hand.';
const text = (value: FormDataEntryValue | null, max: number): string =>
  (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Reads photos of a gym and returns the equipment seen, for the form to
 * pre-tick. Nothing is published here and no photo is stored: uploads and Maps
 * photos alike are held in memory for the one model call and then dropped.
 */
export async function POST(request: Request) {
  const enabled = photoReading();
  const form = await request.formData();
  const source = text(form.get('source'), 10);
  if (source !== 'upload' && source !== 'maps' && source !== 'website') return problem(400, 'Unknown photo source.');
  // The website is found through the gym's Google Maps listing, so it needs the same keys as Maps photos.
  if (!enabled[source === 'website' ? 'maps' : source]) return problem(503, 'Reading photos is not set up on this site yet.');

  const db = getDb();
  const cap = Number(process.env.PHOTO_READS_PER_DAY ?? 100);
  if ((await countExtractionRunsSince(db, new Date(Date.now() - 24 * 60 * 60 * 1000))) >= cap) {
    return problem(429, 'Photo reading has hit its daily limit. Tick the list by hand, or try again tomorrow.');
  }

  if (source === 'website') return readWebsite(form, db);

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
        { text: query, near: link.lat !== null && link.lng !== null ? { lat: link.lat, lng: link.lng } : null, cid: link.cid },
        process.env.GOOGLE_MAPS_API_KEY ?? '',
        fetch,
        process.env.PLACES_API_BASE,
      );
      if (!found) return problem(404, 'Google Maps has no place matching that link. Tick the list by hand.');
      if (found.exact === false) return problem(404, WRONG_PLACE);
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

/** Shown to the person: the page's host and path, without the scheme or tracking parameters. */
function pageLabel(address: string): string {
  try {
    const url = new URL(address);
    const host = url.hostname.startsWith('www.') ? url.hostname.slice(4) : url.hostname;
    const path = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
    return `${host}${path}`.slice(0, 120);
  } catch {
    return '';
  }
}

/**
 * Reads the gym's own website. The address comes from the gym's Google Maps
 * listing, which for a chain is normally that branch's own page; the pages
 * must then be shown to be about this branch before anything is ticked.
 * Neither the address nor the page text is stored.
 */
async function readWebsite(form: FormData, db: ReturnType<typeof getDb>): Promise<Response> {
  const parsed = parseMapsLink(text(form.get('mapsLink'), 2000));
  if (!parsed) return problem(400, 'Paste the Google Maps link for the gym first.');
  const link = await resolveMapsLink(parsed);
  const typed = [text(form.get('name'), 80), text(form.get('city'), 60)].filter(Boolean).join(' ');
  const query = link.placeName ?? typed;
  if (query.length < 3) return problem(400, 'Enter the gym name and city, so the gym can be found on Google Maps.');

  let found;
  try {
    found = await placeBranch(
      { text: query, near: link.lat !== null && link.lng !== null ? { lat: link.lat, lng: link.lng } : null, cid: link.cid },
      process.env.GOOGLE_MAPS_API_KEY ?? '',
      fetch,
      process.env.PLACES_API_BASE,
    );
  } catch (error) {
    console.error('[pretick] Places lookup failed:', error instanceof PlacesError ? error.message : error);
    return problem(502, 'Google Maps could not be reached. Tick the list by hand.');
  }
  if (!found) return problem(404, 'Google Maps has no place matching that link. Tick the list by hand.');
  if (found.exact === false) return problem(404, WRONG_PLACE);
  const branch = found;

  const answer = (website: WebsiteOutcome, rest: Partial<PretickResponse> = {}): Response => {
    const body: PretickResponse = {
      items: [],
      unknownItems: [],
      photosRead: 0,
      photosFailed: 0,
      source: 'website',
      placeId: branch.placeId,
      placeName: branch.name,
      website,
      ...rest,
    };
    return Response.json(body);
  };
  if (!branch.websiteUrl) return answer({ page: '', result: 'no_website', evidence: '' });
  const page = pageLabel(branch.websiteUrl);

  let pages;
  try {
    pages = await readGymWebsite(branch.websiteUrl, branch, { fetchImpl: fetch, resolveHost: systemResolveHost });
  } catch (error) {
    if (!(error instanceof WebsiteError)) throw error;
    console.error(`[pretick] website ${page}: ${error.message}`);
    return answer({ page, result: error.problem === 'robots' ? 'robots' : 'unreachable', evidence: '' });
  }

  const startedAt = new Date();
  let reading;
  try {
    reading = confirmBranch(await extractFromWebsite(pages, branch, { create: anthropicCreateMessage() }), pages, branch);
  } catch (error) {
    console.error('[pretick] website extraction failed:', error instanceof Error ? error.message : error);
    return problem(503, 'The website could not be read right now. Tick the list by hand.');
  }
  const { usage } = reading;
  if (reading.problem) {
    console.error(`[pretick] website ${page}: ${reading.problem}`);
    return answer({ page, result: 'failed', evidence: '' });
  }
  await recordExtractionRun(db, usage, startedAt);
  console.log(
    `[pretick] website ${page}: ${pages.length} pages, scope ${reading.scope}, matched [${reading.matched.join(', ')}], ` +
      `${usage.tokensIn} in, ${usage.tokensOut} out, $${usage.costUsd} (${usage.model})`,
  );

  if (reading.scope !== 'this_location') return answer({ page, result: reading.scope, evidence: reading.evidence });
  return answer(
    { page, result: 'read', evidence: reading.evidence },
    {
      // A website's claim is weaker than a look at the floor: never above 0.7.
      items: reading.items.map(({ equipmentId, count, attributes, confidence }) => ({
        equipmentId,
        count,
        attributes,
        confidence: Math.min(confidence, 0.7),
      })),
      unknownItems: reading.unknownItems,
      photosRead: pages.length,
    },
  );
}
