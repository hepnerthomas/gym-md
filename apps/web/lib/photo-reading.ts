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
  source: 'upload' | 'maps';
  /** Maps only: the matched place, shown so the person can confirm it is their gym. */
  placeId?: string;
  placeName?: string;
}
