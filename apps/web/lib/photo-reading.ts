/** Which ways of pre-ticking the checklist from photos this deployment has keys for. */
export interface PhotoReading {
  /** Read photos the contributor uploads. Needs ANTHROPIC_API_KEY. */
  upload: boolean;
  /** Read the gym's public Google Maps photos. Needs GOOGLE_MAPS_API_KEY as well. */
  maps: boolean;
}

export function photoReading(): PhotoReading {
  const upload = Boolean(process.env.ANTHROPIC_API_KEY);
  return { upload, maps: upload && Boolean(process.env.GOOGLE_MAPS_API_KEY) };
}

export const MAX_PHOTOS = 10;
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

/** What the photo-reading endpoint sends back to the form. */
export interface PretickResponse {
  items: {
    equipmentId: string;
    count: number;
    attributes: Record<string, string | { min: number; max: number }>;
    confidence: number;
  }[];
  unknownItems: string[];
  photosRead: number;
  photosFailed: number;
  source: 'upload' | 'maps' | 'website';
  /** Maps and website: the matched place, shown so the person can confirm it is their gym. */
  placeId?: string;
  placeName?: string;
  /** Website only: which page was read and whether it turned out to be about this branch. */
  website?: WebsiteOutcome;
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
}
