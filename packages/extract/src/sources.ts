/**
 * Where photos come from. Every source hands back the same `Photo` values, so
 * the choice of source can change without touching the pipeline.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Photo } from './types.ts';

export interface PhotoSource {
  /** Up to `limit` photos. */
  photos(limit: number): Promise<Photo[]>;
}

const MEDIA_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
} as const;

/** Image files in a folder on disk, in name order. */
export function folderPhotoSource(directory: string): PhotoSource {
  return {
    photos(limit) {
      const photos: Photo[] = [];
      for (const name of readdirSync(directory).sort()) {
        const mediaType = MEDIA_TYPES[extname(name).toLowerCase() as keyof typeof MEDIA_TYPES];
        if (!mediaType) continue;
        photos.push({ kind: 'bytes', mediaType, base64: readFileSync(join(directory, name)).toString('base64') });
        if (photos.length >= limit) break;
      }
      return Promise.resolve(photos);
    },
  };
}

export class PlacesError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'PlacesError';
    this.status = status;
  }
}

export interface PlaceQuery {
  /** What to search for, for example "Ironworks Barbell Club Indiranagar Bangalore". */
  text: string;
  /** Optional point to prefer results near. */
  near?: { lat: number; lng: number } | null;
}

export interface PlacePhotos extends PhotoSource {
  /** Google's place id: the one Places value that may be stored indefinitely. */
  placeId: string;
  /** Shown to the person to confirm the match. Not stored. */
  displayName: string;
}

const PLACES = 'https://places.googleapis.com/v1';
const LONGEST_EDGE = 1568;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

type MediaType = (typeof MEDIA_TYPES)[keyof typeof MEDIA_TYPES];
const isMediaType = (value: string | undefined): value is MediaType =>
  value !== undefined && (Object.values(MEDIA_TYPES) as string[]).includes(value);

/**
 * Finds a place with the Places API (Text Search) and offers its public
 * photos. Each photo is downloaded into memory, already sized for the model,
 * and handed on as bytes: nothing is written to disk, stored or served. (The
 * model cannot be given the photo links instead; it is not always able to
 * fetch them.) Returns null when nothing matches.
 */
export async function googlePlacePhotos(
  query: PlaceQuery,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  /** Override for tests that run a stand-in Places server. */
  baseUrl: string = PLACES,
): Promise<PlacePhotos | null> {
  const api = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const body: Record<string, unknown> = { textQuery: query.text, pageSize: 1 };
  if (query.near) {
    body.locationBias = {
      circle: { center: { latitude: query.near.lat, longitude: query.near.lng }, radius: 2000 },
    };
  }
  const search = await fetchImpl(`${api}/places:searchText`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.photos',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!search.ok) throw new PlacesError(search.status, `Places search failed with HTTP ${search.status}`);

  const data = (await search.json()) as {
    places?: { id?: string; displayName?: { text?: string }; photos?: { name?: string }[] }[];
  };
  const place = data.places?.[0];
  if (!place?.id) return null;
  const names = (place.photos ?? []).map((photo) => photo.name).filter((name): name is string => !!name);

  return {
    placeId: place.id,
    displayName: place.displayName?.text ?? '',
    async photos(limit) {
      const lookups = names.slice(0, limit).map(async (name): Promise<Photo | null> => {
        const url = `${api}/${name}/media?maxWidthPx=${LONGEST_EDGE}&maxHeightPx=${LONGEST_EDGE}&skipHttpRedirect=true`;
        const response = await fetchImpl(url, {
          headers: { 'X-Goog-Api-Key': apiKey },
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) return null;
        const media = (await response.json()) as { photoUri?: string };
        if (!media.photoUri) return null;
        // The link needs no key, so the key is not sent on to the image host.
        try {
          const image = await fetchImpl(media.photoUri, { signal: AbortSignal.timeout(20_000) });
          const mediaType = image.headers.get('content-type')?.split(';')[0]?.trim();
          if (!image.ok || !isMediaType(mediaType)) return null;
          const bytes = Buffer.from(await image.arrayBuffer());
          if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return null;
          return { kind: 'bytes', mediaType, base64: bytes.toString('base64') };
        } catch {
          return null; // one unreachable photo should not sink the rest
        }
      });
      return (await Promise.all(lookups)).filter((photo): photo is Photo => photo !== null);
    },
  };
}
