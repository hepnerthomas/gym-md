/**
 * Google Maps links, as people paste them. The link identifies the gym for
 * humans; nothing here calls a Google API or reads a Maps page.
 */

export interface MapsLink {
  /** The link, trimmed and normalised to https. */
  url: string;
  /** True for share links (maps.app.goo.gl, goo.gl/maps, share.google) that only redirect. */
  short: boolean;
  /** Coordinates, when the link carries them. */
  lat: number | null;
  lng: number | null;
  /** The place's name as written in the link's path or query, when it has one. */
  placeName: string | null;
  /**
   * Google's own number for the place, when the link carries it. A search by
   * name can return a sister branch; this says exactly which place was meant.
   */
  cid: string | null;
}

const GOOGLE_HOST = /^(www\.|maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/;

function classify(url: URL): 'short' | 'full' | null {
  const host = url.hostname.toLowerCase();
  if (host === 'maps.app.goo.gl' || host === 'share.google') return 'short';
  if (host === 'goo.gl' && url.pathname.startsWith('/maps')) return 'short';
  if (GOOGLE_HOST.test(host)) {
    if (host.startsWith('maps.') || url.pathname.startsWith('/maps')) return 'full';
    // The Google app's Share button: share.google hops through here to a place's search page.
    if (url.pathname === '/share.google') return 'short';
    if (url.pathname === '/search' && url.searchParams.has('kgmid') && url.searchParams.has('q')) return 'full';
  }
  return null;
}

function inRange(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

function coordinates(url: URL): { lat: number; lng: number } | null {
  const text = decodeURIComponent(url.pathname + url.search);
  // `!3d<lat>!4d<lng>` is the place itself; `@lat,lng` is only where the map was centred.
  const patterns = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/, /[?&](?:q|ll|query)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1] && match[2]) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (inRange(lat, lng)) return { lat, lng };
    }
  }
  return null;
}

const COORDINATES_ONLY = /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/;

/**
 * The place's number, from any of the three ways a link writes it: `cid=` in
 * decimal, or the second half of a `0x…:0x…` pair in `ftid=` or in the path's
 * `!1s` field.
 */
function placeCid(url: URL): string | null {
  const decimal = url.searchParams.get('cid');
  if (decimal && /^\d{5,20}$/.test(decimal)) return decimal;
  let text = url.pathname + url.search;
  try {
    text = decodeURIComponent(text);
  } catch {
    // keep the undecoded text
  }
  const pair = /(?:[?&]ftid=|!1s)0x[0-9a-f]{1,16}:0x([0-9a-f]{1,16})(?![0-9a-f])/i.exec(text);
  return pair?.[1] ? BigInt(`0x${pair[1]}`).toString() : null;
}

function placeName(url: URL): string | null {
  // A place's search page carries its name as the query, and so does a "?q=" Maps link.
  const query = (url.searchParams.get('q') ?? url.searchParams.get('query') ?? '').replace(/\s+/g, ' ').trim();
  if (url.pathname === '/search') return query.length >= 2 ? query.slice(0, 200) : null;
  const match = /\/maps\/place\/([^/@]+)/.exec(url.pathname);
  if (!match?.[1]) return query.length >= 2 && !COORDINATES_ONLY.test(query) ? query.slice(0, 200) : null;
  try {
    const name = decodeURIComponent(match[1]).replaceAll('+', ' ').replace(/\s+/g, ' ').trim();
    // A path that is only coordinates is not a name.
    return name.length >= 2 && !COORDINATES_ONLY.test(name) ? name.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/** Returns null unless the text is a Google Maps link. */
export function parseMapsLink(input: string): MapsLink | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.protocol = 'https:';
  const kind = classify(url);
  if (!kind) return null;
  const point = kind === 'full' ? coordinates(url) : null;
  return {
    url: url.toString(),
    short: kind === 'short',
    lat: point?.lat ?? null,
    lng: point?.lng ?? null,
    placeName: kind === 'full' ? placeName(url) : null,
    cid: kind === 'full' ? placeCid(url) : null,
  };
}

/**
 * Follows a share link's redirects to find coordinates and the place name. Only ever requests
 * Google Maps hosts, never reads a response body, and gives up quietly: the
 * coordinates are a bonus, not a requirement.
 */
export async function resolveMapsLink(
  link: MapsLink,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = 4000,
): Promise<MapsLink> {
  if (!link.short) return link;
  let current = link.url;
  let found = link;
  try {
    for (let hop = 0; hop < 3; hop++) {
      // GET, because Google answers HEAD on some hops with a page instead of the redirect.
      const response = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) break;
      const next = parseMapsLink(new URL(location, current).toString());
      if (!next) break;
      found = {
        ...link,
        lat: next.lat ?? found.lat,
        lng: next.lng ?? found.lng,
        placeName: next.placeName ?? found.placeName,
        cid: next.cid ?? found.cid,
      };
      if (!next.short) break; // a full link redirects no further
      current = next.url;
    }
  } catch {
    // Offline, blocked or slow: keep whatever was found so far.
  }
  return found;
}
