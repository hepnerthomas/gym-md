/** What this deployment has keys for. */
export interface PhotoReading {
  /** Read photos and videos the contributor adds. Needs ANTHROPIC_API_KEY. */
  upload: boolean;
  /**
   * Publish a new gym from its name and Maps link alone: its website and its
   * public Google Maps photos are found and read. Needs GOOGLE_MAPS_API_KEY as well.
   */
  auto: boolean;
}

export function photoReading(): PhotoReading {
  const upload = Boolean(process.env.ANTHROPIC_API_KEY);
  return { upload, auto: upload && Boolean(process.env.GOOGLE_MAPS_API_KEY) };
}

/** Images sent for one read: photos as they are, videos as still frames taken in the browser. */
export const MAX_PHOTOS = 12;
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
/** Google returns at most ten photos for a place. */
export const MAX_MAPS_PHOTOS = 10;
/** Pictures read from the gym's own website, on top of the text. */
export const MAX_WEBSITE_PHOTOS = 6;

export interface ReadItem {
  equipmentId: string;
  count: number;
  attributes: Record<string, string | { min: number; max: number }>;
  confidence: number;
}

/** What reading a contributor's own photos sends back, for the checklist to pre-tick. */
export interface PretickResponse {
  items: ReadItem[];
  unknownItems: string[];
  photosRead: number;
  photosFailed: number;
}

export interface WebsiteOutcome {
  /** The page read, without its scheme or query string; empty when Google lists no website. */
  page: string;
  /**
   * `read`: the pages are about this branch and were read. `whole_chain`,
   * `other_location` and `unclear` mean the site was reached but nothing was
   * taken from it, because it could not be tied to this branch.
   */
  result: 'read' | 'no_website' | 'whole_chain' | 'other_location' | 'unclear' | 'robots' | 'unreachable' | 'failed';
  /** What on the page tied it to this branch, for the person to check. */
  evidence: string;
  /** How many of the site's own photos were read as well as its text. */
  photosRead?: number;
}

/** One item from the read behind "Publish gym", with where it came from. */
export interface AutoItem extends ReadItem {
  /** Seen or named, but not how many. */
  countUnknown: boolean;
  from: 'upload' | 'maps' | 'website';
}

/** Everything found about a new gym from its Maps link: the place, its website and its photos. */
export interface AutoReadResponse {
  /** Set when this place is already listed. Nothing was read. */
  existsSlug?: string;
  place: {
    placeId: string;
    name: string;
    /** From the gym's Google Maps listing, for a form that left the city or area blank. */
    city: string | null;
    area: string | null;
  };
  items: AutoItem[];
  unknownItems: string[];
  photos: { source: 'upload' | 'maps' | 'none'; read: number; failed: number };
  website: WebsiteOutcome;
}
