/**
 * Live details about a gym from the Google Places API: its rating, how many
 * reviews it has, and its opening hours. Google's terms allow only the place
 * id to be stored, so these are looked up for a page view and never written
 * anywhere.
 */
import { PlacesError, pickPlace, resultsWanted, type PlaceQuery } from './sources.ts';

export interface PlaceLookup extends PlaceQuery {
  /** Google's place id when it is known; the text search is the fallback. */
  placeId?: string | null;
  /** The gym's name here. A search result that looks like a different gym is dropped. */
  name?: string;
}

export interface PlaceSummary {
  placeId: string;
  /** The name Google has for the place, shown so a wrong match is easy to spot. */
  name: string;
  /** Average rating out of 5; null for a place nobody has rated. */
  rating: number | null;
  ratingCount: number | null;
  /** Null when Google has no opening hours for the place. */
  openNow: boolean | null;
  /** Today's hours in the gym's own time zone, for example "5:30 AM – 10:30 PM". */
  todayHours: string | null;
  mapsUrl: string | null;
  reviewsUrl: string | null;
}

const PLACES = 'https://places.googleapis.com/v1';

const FIELDS = [
  'id',
  'displayName',
  'rating',
  'userRatingCount',
  'currentOpeningHours.openNow',
  'regularOpeningHours.weekdayDescriptions',
  'utcOffsetMinutes',
  'googleMapsUri',
  'googleMapsLinks.reviewsUri',
];

interface PlaceJson {
  id?: string;
  displayName?: { text?: string };
  rating?: number;
  userRatingCount?: number;
  currentOpeningHours?: { openNow?: boolean };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  utcOffsetMinutes?: number;
  googleMapsUri?: string;
  googleMapsLinks?: { reviewsUri?: string };
}

/**
 * Google lists the week Monday first, each entry prefixed with the day's name.
 * Picks the entry for the day it is at the gym, without the prefix.
 */
export function todayHours(weekdayDescriptions: string[] | undefined, utcOffsetMinutes: number | undefined, now: Date): string | null {
  if (!weekdayDescriptions || weekdayDescriptions.length !== 7 || utcOffsetMinutes === undefined) return null;
  const local = new Date(now.getTime() + utcOffsetMinutes * 60_000);
  const entry = weekdayDescriptions[(local.getUTCDay() + 6) % 7];
  const hours = entry?.replace(/^[^:]+:\s*/, '').trim();
  return hours ? hours : null;
}

/** Words too common in gym names to show that two names mean the same place. */
const GENERIC = new Set(['gym', 'gyms', 'fitness', 'the', 'and', 'club', 'studio', 'centre', 'center', 'health']);

const words = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/[\p{M}'’]/gu, '') // accents and apostrophes: "Gold's" and "Golds" are one word
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1);

/**
 * A text search always returns its best guess, which for an unlisted gym is a
 * different gym nearby. Two names count as the same place when Google's name
 * contains the first distinctive word of ours, which is nearly always the
 * brand ("Aurum", "Golds"). Later words are too often shared by neighbours
 * ("Barbell", an area name). A name made only of generic words must share any word.
 */
export function sameGym(ours: string, googles: string): boolean {
  const theirs = new Set(words(googles));
  const mine = words(ours);
  const brand = mine.find((word) => !GENERIC.has(word));
  return brand ? theirs.has(brand) : mine.some((word) => theirs.has(word));
}

const httpsUrl = (value: string | undefined): string | null => (value?.startsWith('https://') ? value : null);

function summarise(place: PlaceJson | undefined, now: Date): PlaceSummary | null {
  if (!place?.id) return null;
  return {
    placeId: place.id,
    name: place.displayName?.text ?? '',
    rating: typeof place.rating === 'number' ? place.rating : null,
    ratingCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : null,
    openNow: typeof place.currentOpeningHours?.openNow === 'boolean' ? place.currentOpeningHours.openNow : null,
    todayHours: todayHours(place.regularOpeningHours?.weekdayDescriptions, place.utcOffsetMinutes, now),
    mapsUrl: httpsUrl(place.googleMapsUri),
    reviewsUrl: httpsUrl(place.googleMapsLinks?.reviewsUri),
  };
}

/**
 * One Places request per call: Place Details when the place id is known,
 * otherwise a Text Search for the gym's name and address. A stored place id
 * Google no longer recognises falls back to the search. Returns null when
 * nothing matches, or when the search turns up a differently named place.
 */
export async function placeSummary(
  lookup: PlaceLookup,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  /** Override for tests that run a stand-in Places server. */
  baseUrl: string = PLACES,
  now: Date = new Date(),
): Promise<PlaceSummary | null> {
  const api = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;

  if (lookup.placeId) {
    const details = await fetchImpl(`${api}/places/${encodeURIComponent(lookup.placeId)}?languageCode=en`, {
      headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': FIELDS.join(',') },
      signal: AbortSignal.timeout(10_000),
    });
    if (details.ok) return summarise((await details.json()) as PlaceJson, now);
    // 400 and 404 mean the id is stale or malformed; anything else is a real failure.
    if (details.status !== 400 && details.status !== 404) {
      throw new PlacesError(details.status, `Place details failed with HTTP ${details.status}`);
    }
  }

  const body: Record<string, unknown> = { textQuery: lookup.text, pageSize: resultsWanted(lookup), languageCode: 'en' };
  if (lookup.near) {
    body.locationBias = {
      circle: { center: { latitude: lookup.near.lat, longitude: lookup.near.lng }, radius: 2000 },
    };
  }
  const search = await fetchImpl(`${api}/places:searchText`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELDS.map((field) => `places.${field}`).join(','),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!search.ok) throw new PlacesError(search.status, `Places search failed with HTTP ${search.status}`);
  const data = (await search.json()) as { places?: PlaceJson[] };
  const { place, exact } = pickPlace(data.places, lookup.cid);
  const found = summarise(place, now);
  // A result matched by Google's own number is the place, whatever it is called now.
  if (found && !exact && lookup.name && !sameGym(lookup.name, found.name)) return null;
  return found;
}

const SLOGAN = /^(the\s+)?(best|top|good|nearby|no\.?\s*1|#\s*1|number\s+one|premium|leading|luxury|largest|biggest|affordable|cheapest|available\s+on|24\s*[/x]?\s*7|open\s+24|unisex|ladies|gym\s+(in|near)|fitness\s+(cent(er|re)|club|studio)\s+(in|near))\b/i;
/** Words that only turn up in a boast, wherever they sit in it ("Europe's best fitness studio"). */
const BOAST = /\b(best|largest|biggest|no\.?\s*1)\b/i;

/**
 * A listing's name as people would say it. Businesses pad their Google names
 * for search ("Cult Gym Koramangala | Best Gym in Koramangala, Bengaluru");
 * everything from a "|" on is dropped, and so are a trailing "- Best ...",
 * ", Best gym in ..." and a run-on "... BEST GYM IN ...".
 */
export function tidyPlaceName(name: string): string {
  let tidy = (name.split('|')[0] ?? '').replace(/\s+/g, ' ').trim();
  // A dash with a space on at least one side separates; one inside a word ("Fitness Empire-Aecs") does not.
  const dash = /\s+[-–—]\s*|\s*[-–—]\s+/.exec(tidy);
  if (dash) {
    const rest = tidy.slice(dash.index + dash[0].length);
    if (SLOGAN.test(rest) || BOAST.test(rest)) tidy = tidy.slice(0, dash.index).trim();
  }
  const parts = tidy.split(/,\s+/);
  const boast = parts.findIndex((part, index) => index > 0 && SLOGAN.test(part));
  if (boast > 0) tidy = parts.slice(0, boast).join(', ');
  const runOn = /\s+(the\s+)?best\s+(premium\s+)?gym\b/i.exec(tidy);
  if (runOn && runOn.index >= 4) tidy = tidy.slice(0, runOn.index).trim();
  return (tidy || name.replace(/\s+/g, ' ').trim()).slice(0, 80);
}

/** What identifies one branch: enough to tell its page from another branch's. Used for one request and not stored. */
export interface Branch {
  placeId: string;
  /**
   * True when this is provably the place the pasted link pointed at (Google's
   * number matched), false when the link named a place the search did not
   * return, and null when the link carried no number to check.
   */
  exact: boolean | null;
  name: string;
  address: string;
  /** The website Google lists for this place. For a chain this is usually the branch's own page. */
  websiteUrl: string | null;
  postalCode: string | null;
  /** Neighbourhood names, most local useful name first; the city only when there is nothing finer. */
  areas: string[];
  /** The street's name, long and short forms ("80 Feet Road", "80 Feet Rd"). */
  streets: string[];
  /** The town or city the place is in, when Google names one. */
  city: string | null;
  /** Resource names of the place's public photos, for `fetchPlacePhotos`. */
  photoNames: string[];
  /** The phone number's digits, without spaces or country prefix handling. */
  phoneDigits: string | null;
  /** Where the place is. Absent on a branch built by hand. */
  lat?: number | null;
  lng?: number | null;
  /** Google's own link to the place, which carries its number. */
  mapsUri?: string | null;
  /** How many people have reviewed it on Google Maps: the nearest thing to a measure of how well known it is. */
  ratingCount?: number | null;
  /** What Google says the place mainly is ("gym", "yoga_studio", "sporting_goods_store"). */
  kind?: string | null;
}

interface AddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface BranchJson {
  id?: string;
  displayName?: { text?: string };
  websiteUri?: string;
  formattedAddress?: string;
  addressComponents?: AddressComponent[];
  nationalPhoneNumber?: string;
  googleMapsUri?: string;
  photos?: { name?: string }[];
  location?: { latitude?: number; longitude?: number };
  userRatingCount?: number;
  businessStatus?: string;
  primaryType?: string;
}

/** Everything `toBranch` reads, as a field mask for a search. */
const BRANCH_FIELDS = [
  'id',
  'displayName',
  'websiteUri',
  'formattedAddress',
  'addressComponents',
  'nationalPhoneNumber',
  'googleMapsUri',
  'photos',
  'location',
  'userRatingCount',
  'businessStatus',
  'primaryType',
]
  .map((field) => `places.${field}`)
  .join(',');

function toBranch(place: BranchJson & { id: string }, exact: boolean | null): Branch {
  const parts = place.addressComponents ?? [];
  const named = (type: string): string[] =>
    parts
      .filter((part) => part.types?.includes(type))
      .flatMap((part) => [part.longText, part.shortText])
      .filter((text): text is string => !!text);
  const unique = (values: string[]): string[] => [...new Set(values)];

  const neighbourhoods = unique([...named('sublocality_level_1'), ...named('neighborhood')]);
  const website = place.websiteUri && /^https?:\/\//i.test(place.websiteUri) ? place.websiteUri : null;
  const phone = (place.nationalPhoneNumber ?? '').replace(/\D+/g, '');
  const { latitude, longitude } = place.location ?? {};
  return {
    placeId: place.id,
    exact,
    name: place.displayName?.text ?? '',
    address: place.formattedAddress ?? '',
    websiteUrl: website,
    postalCode: named('postal_code')[0] ?? null,
    areas: neighbourhoods.length > 0 ? neighbourhoods : unique(named('locality')),
    city: named('locality')[0] ?? named('postal_town')[0] ?? named('administrative_area_level_2')[0] ?? null,
    photoNames: (place.photos ?? []).map((photo) => photo.name).filter((name): name is string => !!name),
    streets: unique(named('route')),
    phoneDigits: phone.length >= 8 ? phone : null,
    lat: typeof latitude === 'number' ? latitude : null,
    lng: typeof longitude === 'number' ? longitude : null,
    mapsUri: place.googleMapsUri?.startsWith('https://') ? place.googleMapsUri : null,
    ratingCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : null,
    kind: place.primaryType ?? null,
  };
}

/**
 * Finds a gym with a Text Search and returns what identifies that branch,
 * including the website Google lists for it. Returns null when nothing matches.
 */
export async function placeBranch(
  query: PlaceQuery,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  /** Override for tests that run a stand-in Places server. */
  baseUrl: string = PLACES,
): Promise<Branch | null> {
  const api = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const body: Record<string, unknown> = { textQuery: query.text, pageSize: resultsWanted(query), languageCode: 'en' };
  if (query.near) {
    body.locationBias = {
      circle: { center: { latitude: query.near.lat, longitude: query.near.lng }, radius: 2000 },
    };
  }
  const search = await fetchImpl(`${api}/places:searchText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': BRANCH_FIELDS },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!search.ok) throw new PlacesError(search.status, `Places search failed with HTTP ${search.status}`);
  const data = (await search.json()) as { places?: BranchJson[] };
  const { place, exact } = pickPlace(data.places, query.cid);
  return place?.id ? toBranch({ ...place, id: place.id }, exact) : null;
}

/** One place by Google's id, for a gym already known that needs looking up again. Null when Google no longer has it. */
export async function branchById(
  placeId: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  /** Override for tests that run a stand-in Places server. */
  baseUrl: string = PLACES,
): Promise<Branch | null> {
  const api = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const details = await fetchImpl(`${api}/places/${encodeURIComponent(placeId)}?languageCode=en`, {
    headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': BRANCH_FIELDS.replaceAll('places.', '') },
    signal: AbortSignal.timeout(10_000),
  });
  if (details.status === 404) return null;
  if (!details.ok) throw new PlacesError(details.status, `Place lookup failed with HTTP ${details.status}`);
  const place = (await details.json()) as BranchJson;
  return toBranch({ ...place, id: place.id ?? placeId }, true);
}

/** What Google calls a place that is mainly a gym. "health" is its catch-all for small training studios. */
const GYM_KINDS = new Set(['gym', 'fitness_center', 'health']);

/**
 * The gyms a city is known for, most reviewed first: one search for the city
 * as a whole and one for each area named, twenty results apiece, with repeats
 * removed. "Most reviewed" stands in for "top": Google publishes no ranking,
 * and a gym many people have reviewed is one many people use.
 */
export async function discoverGyms(
  where: { city: string; areas?: string[] },
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  /** Override for tests that run a stand-in Places server. */
  baseUrl: string = PLACES,
): Promise<{ gyms: Branch[]; searches: number; failed: number }> {
  const api = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const queries = [`gyms in ${where.city}`, ...(where.areas ?? []).map((area) => `gyms in ${area}, ${where.city}`)];
  const found = new Map<string, Branch>();
  let failed = 0;

  // A few at a time: enough to be quick, few enough not to trip a rate limit.
  for (let start = 0; start < queries.length; start += 5) {
    const pages = await Promise.all(
      queries.slice(start, start + 5).map(async (textQuery): Promise<BranchJson[] | null> => {
        try {
          const search = await fetchImpl(`${api}/places:searchText`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': BRANCH_FIELDS },
            body: JSON.stringify({ textQuery, includedType: 'gym', strictTypeFiltering: true, pageSize: 20, languageCode: 'en' }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!search.ok) return null;
          return ((await search.json()) as { places?: BranchJson[] }).places ?? [];
        } catch {
          return null;
        }
      }),
    );
    for (const places of pages) {
      if (!places) {
        failed++;
        continue;
      }
      for (const place of places) {
        // A place Google marks as closed, for now or for good, is not worth listing.
        if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') continue;
        // The search also turns up equipment shops and members' clubs; only places that are mainly gyms are kept.
        if (place.primaryType && !GYM_KINDS.has(place.primaryType)) continue;
        if (place.id && !found.has(place.id)) found.set(place.id, toBranch({ ...place, id: place.id }, null));
      }
    }
  }

  const gyms = [...found.values()].sort((a, b) => (b.ratingCount ?? 0) - (a.ratingCount ?? 0));
  return { gyms, searches: queries.length, failed };
}
