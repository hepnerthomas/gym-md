import {
  countExtractionRunsSince,
  findGymSlugByPlaceId,
  getDb,
  parseMapsLink,
  recordExtractionRun,
  resolveMapsLink,
} from '@gymmd/db';
import {
  PlacesError,
  WebsiteError,
  anthropicCreateMessage,
  confirmBranch,
  extractFromWebsite,
  extractInventory,
  fetchPlacePhotos,
  fetchWebsiteImages,
  placeBranch,
  presenceOnly,
  readGymWebsite,
  systemResolveHost,
  tidyPlaceName,
  type Branch,
  type Photo,
} from '@gymmd/extract';
import { getEquipment } from '@gymmd/taxonomy';
import {
  MAX_MAPS_PHOTOS,
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  MAX_WEBSITE_PHOTOS,
  photoReading,
  type AutoItem,
  type AutoReadResponse,
  type PretickResponse,
  type ReadItem,
  type WebsiteOutcome,
} from '@/lib/photo-reading';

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
 * The model for public photos: a gym's Google Maps photos and the pictures on
 * its website. They are poor material whichever model reads them, the list
 * they give is flagged as limited, and they are most of what gets read, so the
 * cheapest model does it. A contributor's own photos keep the main model.
 */
const publicPhotoModel = (): string => process.env.PUBLIC_PHOTO_MODEL ?? 'claude-haiku-5-5';

interface PhotoReadResult {
  items: ReadItem[];
  unknownItems: string[];
  read: number;
  failed: number;
}

/** One model pass over the photos. Records the run; never throws. */
async function readPhotos(db: Db, photos: Photo[], label: string, model?: string): Promise<PhotoReadResult> {
  const nothing = { items: [], unknownItems: [], read: 0, failed: photos.length };
  const startedAt = new Date();
  let result;
  try {
    result = await extractInventory(photos, { create: anthropicCreateMessage(), model });
  } catch (error) {
    console.error(`[pretick] ${label}: extraction failed:`, error instanceof Error ? error.message : error);
    return nothing;
  }
  const { usage } = result;
  for (const reason of result.problems) console.error(`[pretick] ${label}: batch failed: ${reason}`);
  // Nothing was read at all: do not count a run that cost nothing against the daily cap.
  if (usage.framesFailed === usage.framesSent) return nothing;
  await recordExtractionRun(db, usage, startedAt);
  console.log(
    `[pretick] ${label}: ${usage.framesSent} photos, ${usage.tokensIn} in, ${usage.tokensOut} out, $${usage.costUsd} (${usage.model})`,
  );
  return {
    items: result.items.map(({ equipmentId, count, attributes, confidence }) => ({ equipmentId, count, attributes, confidence })),
    unknownItems: result.unknownItems,
    read: usage.framesSent - usage.framesFailed,
    failed: usage.framesFailed,
  };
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

interface WebsiteReadResult {
  outcome: WebsiteOutcome;
  items: (ReadItem & { countStated: boolean })[];
  unknownItems: string[];
}

/**
 * Reads the gym's own website. The address comes from the gym's Google Maps
 * listing, which for a chain is normally that branch's own page; the pages
 * must then be shown to be about this branch before anything is taken.
 */
async function readWebsite(db: Db, branch: Branch): Promise<WebsiteReadResult> {
  const none = (outcome: WebsiteOutcome): WebsiteReadResult => ({ outcome, items: [], unknownItems: [] });
  if (!branch.websiteUrl) return none({ page: '', result: 'no_website', evidence: '' });
  const page = pageLabel(branch.websiteUrl);

  const web = { fetchImpl: fetch, resolveHost: systemResolveHost };
  let pages;
  try {
    pages = await readGymWebsite(branch.websiteUrl, branch, web);
  } catch (error) {
    if (!(error instanceof WebsiteError)) throw error;
    console.error(`[pretick] website ${page}: ${error.message}`);
    return none({ page, result: error.problem === 'robots' ? 'robots' : 'unreachable', evidence: '' });
  }

  // The pictures are fetched while the text is being read, and only looked at if the pages turn out to be this branch's.
  const pictures = fetchWebsiteImages(pages, branch, web, MAX_WEBSITE_PHOTOS).catch(() => [] as Photo[]);
  const startedAt = new Date();
  const reading = confirmBranch(await extractFromWebsite(pages, branch, { create: anthropicCreateMessage() }), pages, branch);
  const { usage } = reading;
  if (reading.problem) {
    console.error(`[pretick] website ${page}: ${reading.problem}`);
    return none({ page, result: 'failed', evidence: '' });
  }
  await recordExtractionRun(db, usage, startedAt);
  console.log(
    `[pretick] website ${page}: ${pages.length} pages, scope ${reading.scope}, matched [${reading.matched.join(', ')}], ` +
      `${usage.tokensIn} in, ${usage.tokensOut} out, $${usage.costUsd} (${usage.model})`,
  );
  if (reading.scope !== 'this_location') return none({ page, result: reading.scope, evidence: reading.evidence });

  // A website's claim is weaker than a look at the floor: never above 0.7.
  const items = reading.items.map(({ equipmentId, count, attributes, confidence, countStated }) => ({
    equipmentId,
    count,
    attributes,
    confidence: Math.min(confidence, 0.7),
    countStated,
  }));

  // The site's own photos of this branch. Like any public photo they show that something is there, not how many.
  const photos = await pictures;
  const seen = photos.length > 0 ? await readPhotos(db, photos, `website photos ${page}`, publicPhotoModel()) : null;
  const named = new Set(items.map((item) => item.equipmentId));
  for (const item of presenceOnly((seen?.items ?? []).map((entry) => ({ ...entry, evidenceFrames: [] })))) {
    if (named.has(item.equipmentId)) continue;
    items.push({ equipmentId: item.equipmentId, count: 1, attributes: item.attributes, confidence: item.confidence, countStated: false });
  }

  return {
    outcome: { page, result: 'read', evidence: reading.evidence, photosRead: seen?.read ?? 0 },
    items,
    unknownItems: [...reading.unknownItems, ...(seen?.unknownItems ?? [])],
  };
}

/**
 * One list from up to two readings. The contributor's own photos come first
 * and the website second, so a count somebody could see or the gym stated
 * beats "it is there, number unknown". Confidence is the highest any source gave.
 */
function mergeReadings(lists: AutoItem[][]): AutoItem[] {
  const merged = new Map<string, AutoItem>();
  for (const item of lists.flat()) {
    const countable = getEquipment(item.equipmentId)?.countable ?? false;
    const next: AutoItem = { ...item, countUnknown: countable && item.countUnknown, count: countable ? item.count : 1 };
    const kept = merged.get(item.equipmentId);
    if (!kept) {
      merged.set(item.equipmentId, next);
    } else {
      const better = kept.countUnknown && !next.countUnknown ? next : kept;
      merged.set(item.equipmentId, {
        ...better,
        attributes: { ...next.attributes, ...kept.attributes, ...better.attributes },
        confidence: Math.max(kept.confidence, next.confidence),
      });
    }
  }
  return [...merged.values()];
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

  // The contributor's photos if there are any; otherwise the gym's public ones.
  const photosTask = (async () => {
    if (uploads.length > 0) return { source: 'upload' as const, ...(await readPhotos(db, uploads, 'auto upload')) };
    const photos = await fetchPlacePhotos(branch.photoNames, MAX_MAPS_PHOTOS, apiKey, fetch, process.env.PLACES_API_BASE).catch(
      () => [] as Photo[],
    );
    if (photos.length === 0) return { source: 'none' as const, items: [], unknownItems: [], read: 0, failed: 0 };
    const read = await readPhotos(db, photos, 'auto maps', publicPhotoModel());
    // Public listing photos only establish that something is there, never how many.
    return { source: 'maps' as const, ...read, items: presenceOnly(read.items.map((item) => ({ ...item, evidenceFrames: [] }))) };
  })();
  const websiteTask = readWebsite(db, branch).catch((error): WebsiteReadResult => {
    console.error('[pretick] website read failed:', error instanceof Error ? error.message : error);
    return { outcome: { page: pageLabel(branch.websiteUrl ?? ''), result: 'failed', evidence: '' }, items: [], unknownItems: [] };
  });
  const [photos, website] = await Promise.all([photosTask, websiteTask]);

  const fromPhotos: AutoItem[] = photos.items.map(({ equipmentId, count, attributes, confidence }) => ({
    equipmentId,
    count,
    attributes,
    confidence,
    countUnknown: photos.source === 'maps',
    from: photos.source === 'maps' ? 'maps' : 'upload',
  }));
  const fromWebsite: AutoItem[] = website.items.map(({ equipmentId, count, attributes, confidence, countStated }) => ({
    equipmentId,
    count,
    attributes,
    confidence,
    countUnknown: !countStated,
    from: 'website',
  }));

  const body: AutoReadResponse = {
    place,
    items: mergeReadings(photos.source === 'upload' ? [fromPhotos, fromWebsite] : [fromWebsite, fromPhotos]),
    unknownItems: [...new Set([...photos.unknownItems, ...website.unknownItems])].slice(0, 20),
    photos: { source: photos.source, read: photos.read, failed: photos.failed },
    website: website.outcome,
  };
  return Response.json(body);
}
