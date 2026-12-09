/**
 * Google Maps links, as people paste them. The link identifies the gym for
 * humans; nothing here calls a Google API or reads a Maps page.
 */

export interface MapsLink {
  /** The link, trimmed and normalised to https. */
  url: string;
  /** True for share links (maps.app.goo.gl, goo.gl/maps) that only redirect. */
  short: boolean;
  /** Coordinates, when the link carries them. */
  lat: number | null;
  lng: number | null;
}

const GOOGLE_HOST = /^(www\.|maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/;

function classify(url: URL): 'short' | 'full' | null {
  const host = url.hostname.toLowerCase();
  if (host === 'maps.app.goo.gl') return 'short';
  if (host === 'goo.gl' && url.pathname.startsWith('/maps')) return 'short';
  if (GOOGLE_HOST.test(host)) {
    if (host.startsWith('maps.') || url.pathname.startsWith('/maps')) return 'full';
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
  return { url: url.toString(), short: kind === 'short', lat: point?.lat ?? null, lng: point?.lng ?? null };
}

/**
 * Follows a share link's redirects to find coordinates. Only ever requests
 * Google Maps hosts, never reads a response body, and gives up quietly: the
 * coordinates are a bonus, not a requirement.
 */
export async function resolveMapsLink(
  link: MapsLink,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = 4000,
): Promise<MapsLink> {
  if (!link.short || link.lat !== null) return link;
  let current = link.url;
  try {
    for (let hop = 0; hop < 3; hop++) {
      const response = await fetchImpl(current, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const location = response.headers.get('location');
      if (!location) break;
      const next = parseMapsLink(new URL(location, current).toString());
      if (!next) break;
      if (next.lat !== null) return { ...link, lat: next.lat, lng: next.lng };
      current = next.url;
    }
  } catch {
    // Offline, blocked or slow: keep the link without coordinates.
  }
  return link;
}
