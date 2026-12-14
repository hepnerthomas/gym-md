/**
 * Reading a gym from what is public about it, plus any photos a contributor
 * supplied. Shared by the Add form's "Publish gym" and the bulk import, so the
 * two cannot drift apart. Nothing here publishes or stores what it fetched:
 * every photo and page is held in memory for one model call and then dropped.
 */
import { recordExtractionRun, type getDb } from '@gymmd/db';
import {
  WebsiteError,
  anthropicCreateMessage,
  confirmBranch,
  extractFromWebsite,
  extractInventory,
  fetchPlacePhotos,
  fetchWebsiteImages,
  presenceOnly,
  readGymWebsite,
  systemResolveHost,
  type Branch,
  type Photo,
} from '@gymmd/extract';
import { getEquipment } from '@gymmd/taxonomy';
import { MAX_MAPS_PHOTOS, MAX_WEBSITE_PHOTOS, type AutoItem, type AutoReadResponse, type ReadItem, type WebsiteOutcome } from '@/lib/photo-reading';

type Db = ReturnType<typeof getDb>;

/** Who asked for the read. A bulk import's runs are recorded apart, so they do not use up the form's daily allowance. */
export type ReadOrigin = 'form' | 'bootstrap';

/** Below this the reader only thinks it sees the item, so it is left out of a published list. */
export const TICK_CONFIDENCE = 0.4;
/** A list shorter than this is not worth publishing unchecked. */
export const ENOUGH_TO_PUBLISH = 3;

/**
 * The model for public photos: a gym's Google Maps photos and the pictures on
 * its website. They are poor material whichever model reads them, the list
 * they give is flagged as limited, and they are most of what gets read, so the
 * cheapest model does it. A contributor's own photos keep the main model.
 */
export const publicPhotoModel = (): string => process.env.PUBLIC_PHOTO_MODEL ?? 'claude-haiku-5-5';

/**
 * The model for a website's text. The form uses the main model unless
 * WEBSITE_TEXT_MODEL says otherwise. A bulk import reads hundreds of sites, so
 * it uses the cheap one: on the test pages it told a branch's own page from a
 * chain's front door as well as the main model did, and `confirmBranch`
 * checks its answer against the address either way.
 */
const websiteTextModel = (origin: ReadOrigin): string | undefined =>
  process.env.WEBSITE_TEXT_MODEL || (origin === 'bootstrap' ? publicPhotoModel() : undefined);

export interface PhotoReadResult {
  items: ReadItem[];
  unknownItems: string[];
  read: number;
  failed: number;
}

const record = (origin: ReadOrigin): 'bootstrap' | undefined => (origin === 'bootstrap' ? 'bootstrap' : undefined);

/** One model pass over the photos. Records the run; never throws. */
export async function readPhotos(db: Db, photos: Photo[], label: string, options: { model?: string; origin?: ReadOrigin } = {}): Promise<PhotoReadResult> {
  const nothing = { items: [], unknownItems: [], read: 0, failed: photos.length };
  const startedAt = new Date();
  let result;
  try {
    result = await extractInventory(photos, { create: anthropicCreateMessage(), model: options.model });
  } catch (error) {
    console.error(`[read] ${label}: extraction failed:`, error instanceof Error ? error.message : error);
    return nothing;
  }
  const { usage } = result;
  for (const reason of result.problems) console.error(`[read] ${label}: batch failed: ${reason}`);
  // Nothing was read at all: do not count a run that cost nothing against the daily cap.
  if (usage.framesFailed === usage.framesSent) return nothing;
  await recordExtractionRun(db, usage, startedAt, record(options.origin ?? 'form'));
  console.log(`[read] ${label}: ${usage.framesSent} photos, ${usage.tokensIn} in, ${usage.tokensOut} out, $${usage.costUsd} (${usage.model})`);
  return {
    items: result.items.map(({ equipmentId, count, attributes, confidence }) => ({ equipmentId, count, attributes, confidence })),
    unknownItems: result.unknownItems,
    read: usage.framesSent - usage.framesFailed,
    failed: usage.framesFailed,
  };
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
async function readWebsite(db: Db, branch: Branch, origin: ReadOrigin): Promise<WebsiteReadResult> {
  const none = (outcome: WebsiteOutcome): WebsiteReadResult => ({ outcome, items: [], unknownItems: [] });
  if (!branch.websiteUrl) return none({ page: '', result: 'no_website', evidence: '' });
  const page = pageLabel(branch.websiteUrl);

  const web = { fetchImpl: fetch, resolveHost: systemResolveHost };
  let pages;
  try {
    pages = await readGymWebsite(branch.websiteUrl, branch, web);
  } catch (error) {
    if (!(error instanceof WebsiteError)) throw error;
    console.error(`[read] website ${page}: ${error.message}`);
    return none({ page, result: error.problem === 'robots' ? 'robots' : 'unreachable', evidence: '' });
  }

  // The pictures are fetched while the text is being read, and only looked at if the pages turn out to be this branch's.
  const pictures = fetchWebsiteImages(pages, branch, web, MAX_WEBSITE_PHOTOS).catch(() => [] as Photo[]);
  const startedAt = new Date();
  const reading = confirmBranch(
    await extractFromWebsite(pages, branch, { create: anthropicCreateMessage(), model: websiteTextModel(origin) }),
    pages,
    branch,
  );
  const { usage } = reading;
  if (reading.problem) {
    console.error(`[read] website ${page}: ${reading.problem}`);
    return none({ page, result: 'failed', evidence: '' });
  }
  await recordExtractionRun(db, usage, startedAt, record(origin));
  console.log(
    `[read] website ${page}: ${pages.length} pages, scope ${reading.scope}, matched [${reading.matched.join(', ')}], ` +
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
  const seen = photos.length > 0 ? await readPhotos(db, photos, `website photos ${page}`, { model: publicPhotoModel(), origin }) : null;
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

export type GymReading = Pick<AutoReadResponse, 'items' | 'unknownItems' | 'photos' | 'website'>;

/**
 * Everything that can be learned about one gym: its website, text and
 * pictures, and photos. The photos are the contributor's if there are any,
 * and the gym's public Google Maps photos if not. The two readings run
 * together; either can fail without sinking the other.
 */
export async function readGym(db: Db, branch: Branch, uploads: Photo[], origin: ReadOrigin): Promise<GymReading> {
  const photosTask = (async () => {
    if (uploads.length > 0) return { source: 'upload' as const, ...(await readPhotos(db, uploads, 'upload', { origin })) };
    const photos = await fetchPlacePhotos(
      branch.photoNames,
      MAX_MAPS_PHOTOS,
      process.env.GOOGLE_MAPS_API_KEY ?? '',
      fetch,
      process.env.PLACES_API_BASE,
    ).catch(() => [] as Photo[]);
    if (photos.length === 0) return { source: 'none' as const, items: [], unknownItems: [], read: 0, failed: 0 };
    const read = await readPhotos(db, photos, `maps photos ${branch.name}`, { model: publicPhotoModel(), origin });
    // Public listing photos only establish that something is there, never how many.
    return { source: 'maps' as const, ...read, items: presenceOnly(read.items.map((item) => ({ ...item, evidenceFrames: [] }))) };
  })();
  const websiteTask = readWebsite(db, branch, origin).catch((error): WebsiteReadResult => {
    console.error('[read] website read failed:', error instanceof Error ? error.message : error);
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

  return {
    items: mergeReadings(photos.source === 'upload' ? [fromPhotos, fromWebsite] : [fromWebsite, fromPhotos]),
    unknownItems: [...new Set([...photos.unknownItems, ...website.unknownItems])].slice(0, 20),
    photos: { source: photos.source, read: photos.read, failed: photos.failed },
    website: website.outcome,
  };
}
