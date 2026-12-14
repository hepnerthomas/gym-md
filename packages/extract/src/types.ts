import type { Attributes } from '@gymmd/taxonomy';

/** One photo to read: a URL the model fetches itself, or bytes held in memory. */
export type Photo =
  | { kind: 'url'; url: string }
  | { kind: 'bytes'; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; base64: string };

/** What the model reported for one frame, after validation against the taxonomy. */
export interface FrameItem {
  equipmentId: string;
  count: number;
  attributes: Attributes;
  confidence: number;
  reason: string;
}

export interface FrameResult {
  frameIndex: number;
  items: FrameItem[];
  unknownItems: string[];
}

/** One equipment item after reconciling every frame it was seen in. */
export interface DraftItem {
  equipmentId: string;
  count: number;
  attributes: Attributes;
  confidence: number;
  /** Up to 3 frame indexes, highest confidence first. */
  evidenceFrames: number[];
}

export interface ExtractionUsage {
  model: string;
  promptVersion: string;
  framesSent: number;
  framesFailed: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface ExtractionResult {
  items: DraftItem[];
  unknownItems: string[];
  usage: ExtractionUsage;
  /** Why batches failed, one line per distinct cause. Empty when every frame was read. */
  problems: string[];
}
