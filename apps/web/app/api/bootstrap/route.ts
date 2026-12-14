/**
 * The bulk import: lists a city's best-known gyms from what is public about
 * them, without anybody filling in the form. It is switched off unless
 * BOOTSTRAP_TOKEN is set, and every request must carry that token.
 *
 *   ?action=discover&city=Bengaluru&areas=Koramangala,Indiranagar&limit=120
 *     searches Google Maps for gyms in the city and each area, and puts the
 *     most reviewed ones that are not listed yet on the city's work list.
 *   ?action=run&city=Bengaluru&n=8&target=100
 *     takes the next few gyms off the list and reads them. It answers at once
 *     and carries on working, so a slow gym cannot time the request out. With
 *     chain=1 it keeps taking gyms until the target is reached or none are left.
 *   ?action=add&city=Bengaluru&names=Aurum+Fitness+Koramangala|Another+Gym
 *     lists gyms asked for by name, however few reviews they have.
 *   ?action=status&city=Bengaluru
 *     how far the list has got, what was listed, and what the reading cost.
 *   ?action=requeue&city=Bengaluru
 *     puts gyms back on the list that an earlier run could not read at all.
 *   ?action=gather&city=Bengaluru
 *     puts gyms an earlier version filed under a village's name back under the city.
 *   ?action=rename&city=Bengaluru&slug=...&name=...&area=...
 *     corrects the name (and area) of a gym the import listed.
 *   ?action=remove&city=Bengaluru&slug=...&why=not+a+gym
 *     takes down a listing the import made by mistake, if nobody has checked it since.
 *
 * Every gym it lists is "unverified" and flagged as limited to what is public,
 * exactly like one published from the form with only a Maps link.
 */
import { timingSafeEqual } from 'node:crypto';
import { after } from 'next/server';
import {
  bootstrapProgress,
  bootstrapResults,
  bootstrapSpendSince,
  candidatesToRetry,
  claimCandidates,
  claimNamed,
  enqueueCandidates,
  findGymSlugByPlaceId,
  gatherUnderCity,
  finishCandidate,
  getDb,
  gymSlug,
  prunePending,
  releaseCandidate,
  removeImported,
  renameImported,
  submitMemberInventory,
  type BootstrapCandidate,
  type InventoryItemInput,
} from '@gymmd/db';
import { branchById, discoverGyms, placeBranch, tidyPlaceName, type Branch } from '@gymmd/extract';
import { photoReading } from '@/lib/photo-reading';
import { ENOUGH_TO_PUBLISH, TICK_CONFIDENCE, readGym } from '@/lib/public-read';

/** Several gyms are read side by side, each with its photos and website. */
export const maxDuration = 300;

type Db = ReturnType<typeof getDb>;

const answer = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function allowed(given: string | null): boolean {
  const expected = process.env.BOOTSTRAP_TOKEN ?? '';
  if (expected.length < 20 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const tidy = (value: string | null, max: number): string => (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const whole = (value: string | null, fallback: number, min: number, max: number): number => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** A row's saved search result, back as the place it describes. Null if it has lost its shape. */
function asBranch(candidate: BootstrapCandidate): Branch | null {
  const saved = candidate.payload as Partial<Branch>;
  if (typeof saved.name !== 'string' || !Array.isArray(saved.photoNames) || !Array.isArray(saved.areas)) return null;
  return { ...(saved as Branch), placeId: candidate.placeId, exact: null };
}

/**
 * Whether Google's neighbourhood field names a place people would recognise.
 * It sometimes holds a stray word ("post", "Street", "Phường", which is just
 * "ward"), the city itself in the local language, a village number ("Moo 5"),
 * or a name in a script the site's addresses cannot carry.
 */
function usableArea(value: string, city: string): boolean {
  const plain = gymSlug('', value);
  if (plain.length < 4 || plain === gymSlug('', city)) return false;
  return !/^(post|road|street|layout|india|phuong|ward|district|moo-\d+|thanh-pho-.*|khu-(do-thi|chung-cu)-.*)$/.test(plain);
}

/** How many times a gym is tried before the import gives up on reading it. */
const TRIES = 3;

/** The database refused a row because another request had just taken the same address. */
const clashed = (error: unknown): boolean =>
  (error as { cause?: { code?: string } } | null)?.cause?.code === '23505' ||
  (error instanceof Error && /insert into "gyms"/.test(error.message));

/**
 * Reads one gym and lists it if enough was found. Never throws: the row always
 * ends in a state. Returns false when the gym could not be read at all, which
 * is the model or Google not answering rather than anything about the gym; it
 * goes back on the list for another try.
 */
async function importGym(db: Db, city: string, candidate: BootstrapCandidate): Promise<boolean> {
  const done = async (outcome: Parameters<typeof finishCandidate>[2]) => {
    await finishCandidate(db, candidate.placeId, outcome);
    return true;
  };
  try {
    const branch = asBranch(candidate);
    if (!branch) return await done({ status: 'failed', note: 'the saved search result is incomplete' });
    const listed = await findGymSlugByPlaceId(db, branch.placeId);
    if (listed) return await done({ status: 'exists', slug: listed });

    const reading = await readGym(db, branch, [], 'bootstrap');
    const items: InventoryItemInput[] = reading.items
      .filter((item) => item.confidence >= TICK_CONFIDENCE)
      .map(({ equipmentId, count, attributes, confidence, countUnknown }) => ({ equipmentId, count, attributes, confidence, countUnknown }));
    const sources = `photos ${reading.photos.read}/${reading.photos.read + reading.photos.failed}, website ${reading.website.result}`;
    if (items.length < ENOUGH_TO_PUBLISH) {
      // Not one of the gym's photos was read: that is a failure to read, not a gym with little to show.
      const unread = reading.photos.read === 0 && branch.photoNames.length > 0;
      const tries = Number(candidate.payload.tries ?? 0) + 1;
      if (unread && tries < TRIES) {
        await releaseCandidate(db, candidate.placeId, { ...candidate.payload, tries }, `could not be read (try ${tries}): ${sources}`);
        return false;
      }
      await finishCandidate(db, candidate.placeId, { status: unread ? 'failed' : 'too_little', items: items.length, note: unread ? `could not be read: ${sources}` : sources });
      return !unread;
    }

    const name = tidyPlaceName(branch.name);
    // A gym's address on the site is built from its name, so a name with no Latin letters cannot be listed yet.
    if (gymSlug('', name).length < 3) return await done({ status: 'failed', note: 'the name has no Latin letters' });
    const area = branch.areas.find((value) => usableArea(value, city)) ?? '';
    // Two branches of a chain can carry the same name; the later ones are told apart by area, then street, then postcode.
    const street = branch.streets[0] ?? '';
    const names = [
      name,
      area && !name.toLowerCase().includes(area.toLowerCase()) ? `${name} ${area}` : '',
      street ? `${name} ${street}` : '',
      branch.postalCode ? `${name} ${branch.postalCode}` : '',
      area && street ? `${name} ${area} ${street}` : '',
    ];
    for (const attempt of names.filter(Boolean)) {
      let result;
      try {
        result = await submitMemberInventory(db, {
          mode: 'create',
          unreviewed: 'maps_bootstrap',
          name: attempt,
          // The city that was searched, not Google's locality: it files some outlying neighbourhoods under a village's name.
          city,
          address: area,
          mapsUrl: branch.mapsUri ?? `https://www.google.com/maps/place/?q=place_id:${branch.placeId}`,
          placeId: branch.placeId,
          lat: branch.lat ?? null,
          lng: branch.lng ?? null,
          items,
        });
      } catch (error) {
        // Two same-named branches read side by side can both find the address free; the slower one takes the next name.
        if (clashed(error)) continue;
        throw error;
      }
      if (result.ok) return await done({ status: 'published', slug: result.slug, items: items.length, note: sources });
      if (result.code === 'invalid') return await done({ status: 'failed', items: items.length, note: result.problems.join(' ') });
      if (result.code !== 'exists') break;
    }
    return await done({ status: 'failed', items: items.length, note: 'another gym already has this name' });
  } catch (error) {
    console.error(`[bootstrap] ${candidate.placeId} failed:`, error instanceof Error ? error.message : error);
    await finishCandidate(db, candidate.placeId, { status: 'failed', note: error instanceof Error ? error.message : 'unknown error' }).catch(() => undefined);
    return true;
  }
}

/**
 * Works through the claimed rows, a few side by side. If three gyms in a row
 * cannot be read at all, whatever reads them is down (out of credit, over a
 * quota): the rest go back on the list untouched and `false` comes back, so
 * the caller stops instead of burning through the city.
 */
async function importAll(db: Db, city: string, candidates: BootstrapCandidate[], together: number): Promise<boolean> {
  const waiting = [...candidates];
  let unreadInARow = 0;
  const worker = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      if (unreadInARow >= 3) {
        await releaseCandidate(db, next.placeId, next.payload, 'put back: reading had stopped working').catch(() => undefined);
        continue;
      }
      unreadInARow = (await importGym(db, city, next)) ? 0 : unreadInARow + 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(together, candidates.length) }, worker));
  if (unreadInARow >= 3) console.error(`[bootstrap] ${city}: stopped, gyms could not be read`);
  return unreadInARow < 3;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  // Without the token this address looks like any other that does not exist.
  if (!allowed(url.searchParams.get('token'))) return answer(404, { error: 'Not found.' });
  if (!photoReading().auto) return answer(503, { error: 'The model and Google Maps keys are not both set.' });

  const action = url.searchParams.get('action');
  const city = tidy(url.searchParams.get('city'), 60);
  if (city.length < 2) return answer(400, { error: 'Name the city.' });
  const db = getDb();

  if (action === 'discover') {
    const areas = tidy(url.searchParams.get('areas'), 1500)
      .split(',')
      .map((area) => area.trim())
      .filter((area) => area.length > 1)
      .slice(0, 40);
    const limit = whole(url.searchParams.get('limit'), 120, 1, 300);
    const found = await discoverGyms({ city, areas }, process.env.GOOGLE_MAPS_API_KEY ?? '', fetch, process.env.PLACES_API_BASE);
    // A place nobody has photographed has nothing to read.
    const worth = found.gyms.filter((gym) => gym.photoNames.length > 0);
    // After the search has been made stricter: waiting gyms it no longer returns come off the list.
    const pruned =
      url.searchParams.get('prune') === '1' && found.failed === 0
        ? await prunePending(db, city, worth.map((gym) => gym.placeId))
        : 0;
    const added = await enqueueCandidates(
      db,
      city,
      worth.slice(0, limit).map((gym) => ({ placeId: gym.placeId, payload: { ...gym } })),
    );
    return answer(200, {
      city,
      searches: found.searches,
      searchesFailed: found.failed,
      found: found.gyms.length,
      withPhotos: worth.length,
      added,
      pruned,
      top: worth.slice(0, 10).map((gym) => ({ name: gym.name, reviews: gym.ratingCount ?? 0, area: gym.areas[0] ?? null })),
      progress: (await bootstrapProgress(db, city)).counts,
    });
  }

  if (action === 'run') {
    const target = whole(url.searchParams.get('target'), 100, 1, 1000);
    const size = whole(url.searchParams.get('n'), 6, 1, 12);
    const together = whole(url.searchParams.get('together'), 4, 1, 6);
    const chain = url.searchParams.get('chain') === '1';
    const hop = whole(url.searchParams.get('hop'), 0, 0, 100);
    // Gyms still being read count towards the target, so two requests cannot overshoot it together.
    const take = async () => {
      const now = await bootstrapProgress(db, city);
      const room = target - now.counts.published - now.counts.working;
      return room > 0 ? claimCandidates(db, city, Math.min(room, size)) : [];
    };
    const batch = await take();
    if (batch.length > 0) {
      const started = Date.now();
      after(async () => {
        if (!(await importAll(db, city, batch, together)) || !chain) return;
        // Keep going by itself: more batches while this request has time left, then hand over to a fresh one.
        while (Date.now() - started < 170_000) {
          const next = await take();
          if (next.length === 0) return;
          if (!(await importAll(db, city, next, together))) return;
        }
        if (hop >= 30) return;
        const onward = new URL(url);
        onward.searchParams.set('hop', String(hop + 1));
        await fetch(onward, { signal: AbortSignal.timeout(20_000) }).catch((error) => {
          console.error(`[bootstrap] ${city}: could not hand over:`, error instanceof Error ? error.message : error);
        });
      });
    }
    return answer(200, {
      city,
      claimed: batch.length,
      reason: batch.length === 0 ? 'nothing waiting, or the target is reached' : chain ? 'reading, and carrying on until done' : 'reading',
      gyms: batch.map((candidate) => (candidate.payload as { name?: string }).name ?? candidate.placeId),
      progress: (await bootstrapProgress(db, city)).counts,
    });
  }

  if (action === 'add') {
    // Gyms asked for by name, whatever their review count: "names=Aurum Fitness Koramangala|Another Gym".
    const names = tidy(url.searchParams.get('names'), 800)
      .split('|')
      .map((name) => name.trim())
      .filter((name) => name.length > 2)
      .slice(0, 8);
    const outcomes: { asked: string; found: string | null; address?: string; reviews?: number | null; state: string }[] = [];
    const batch: BootstrapCandidate[] = [];
    for (const asked of names) {
      const branch = await placeBranch({ text: `${asked}, ${city}`, near: null, cid: null }, process.env.GOOGLE_MAPS_API_KEY ?? '', fetch, process.env.PLACES_API_BASE).catch(() => null);
      if (!branch) {
        outcomes.push({ asked, found: null, state: 'not found on Google Maps' });
        continue;
      }
      const candidate = { placeId: branch.placeId, payload: { ...branch } };
      const taken = await claimNamed(db, city, candidate);
      if (taken) batch.push(candidate);
      outcomes.push({ asked, found: branch.name, address: branch.address, reviews: branch.ratingCount, state: taken ? 'reading' : 'already listed or on the list' });
    }
    if (batch.length > 0) after(() => importAll(db, city, batch, 4));
    return answer(200, { city, gyms: outcomes });
  }

  if (action === 'status') {
    const progress = await bootstrapProgress(db, city);
    const [results, spend] = await Promise.all([
      bootstrapResults(db, city),
      bootstrapSpendSince(db, progress.startedAt ?? new Date()),
    ]);
    return answer(200, { city, progress: progress.counts, modelSpend: spend, results });
  }

  if (action === 'requeue') {
    // Gyms an earlier run gave up on because reading was down: each is looked up again and put back on the list.
    const ids = (await candidatesToRetry(db, city)).slice(0, whole(url.searchParams.get('limit'), 80, 1, 80));
    let back = 0;
    let gone = 0;
    for (let start = 0; start < ids.length; start += 8) {
      await Promise.all(
        ids.slice(start, start + 8).map(async (placeId) => {
          const branch = await branchById(placeId, process.env.GOOGLE_MAPS_API_KEY ?? '', fetch, process.env.PLACES_API_BASE).catch(() => undefined);
          if (branch === undefined) return;
          if (branch === null) {
            gone++;
            return;
          }
          await releaseCandidate(db, placeId, { ...branch }, 'put back for another try');
          back++;
        }),
      );
    }
    return answer(200, { city, wanted: ids.length, back, gone, progress: (await bootstrapProgress(db, city)).counts });
  }

  if (action === 'gather') return answer(200, { city, moved: await gatherUnderCity(db, city) });

  if (action === 'rename') {
    const slug = tidy(url.searchParams.get('slug'), 120);
    const area = url.searchParams.get('area');
    const renamed = await renameImported(db, slug, tidy(url.searchParams.get('name'), 80), area === null ? undefined : tidy(area, 80));
    return answer(renamed ? 200 : 404, { from: slug, to: renamed });
  }

  if (action === 'remove') {
    const slug = tidy(url.searchParams.get('slug'), 120);
    const removed = await removeImported(db, slug, tidy(url.searchParams.get('why'), 100) || 'not a gym');
    return answer(removed ? 200 : 404, { slug, removed });
  }

  return answer(400, { error: 'Unknown action.' });
}
