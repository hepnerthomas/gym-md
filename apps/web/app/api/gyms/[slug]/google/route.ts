import { bumpDailyCounter, getDb, getGymPlace, parseMapsLink } from '@gymmd/db';
import { PlacesError, placeSummary, tidyPlaceName } from '@gymmd/extract';

const problem = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

/**
 * A gym's live rating and opening hours from Google Maps, for its page. Each
 * call is a paid Places request, so only the site's own pages may ask and the
 * day's total is capped. Nothing from the answer is stored: Google's terms
 * allow keeping the place id and nothing else.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return problem(404, 'Google Maps details are not set up on this site.');

  // Browsers say where a request came from; other sites embedding this address are turned away.
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return problem(403, 'This address is for the gym page only.');

  const { slug } = await params;
  const db = getDb();
  const gym = await getGymPlace(db, slug);
  if (!gym) return problem(404, 'No gym with that slug.');

  const cap = Number(process.env.PLACE_LOOKUPS_PER_DAY ?? 100);
  if ((await bumpDailyCounter(db, 'place_lookup')) > cap) {
    return problem(429, 'Google Maps details have hit their daily limit.');
  }

  try {
    const summary = await placeSummary(
      {
        placeId: gym.placeId,
        name: gym.name,
        // The link the contributor pasted may name the exact place; that beats a match by name.
        cid: gym.mapsUrl ? (parseMapsLink(gym.mapsUrl)?.cid ?? null) : null,
        text: [gym.name, gym.address, gym.city].filter(Boolean).join(', '),
        near: gym.lat !== null && gym.lng !== null ? { lat: gym.lat, lng: gym.lng } : null,
      },
      apiKey,
      fetch,
      process.env.PLACES_API_BASE,
    );
    if (!summary) return problem(404, 'Google Maps has no place matching this gym.');
    // Shown beside the rating, so without the search padding businesses add to their names.
    return Response.json({ ...summary, name: tidyPlaceName(summary.name) }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('[google] Places lookup failed:', error instanceof PlacesError ? error.message : error);
    return problem(502, 'Google Maps could not be reached.');
  }
}
