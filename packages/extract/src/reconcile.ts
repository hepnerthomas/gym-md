import type { Attributes, RangeValue } from '@gymmd/taxonomy';
import type { DraftItem, FrameItem, FrameResult } from './types.ts';

const isRange = (value: Attributes[string] | undefined): value is RangeValue => typeof value === 'object';

/**
 * Merges per-frame sightings into one draft inventory, following the PRD:
 * the same rack shows up in many frames, so the count is the most seen in any
 * single frame (never the sum); ranges take the widest span seen; confidence
 * is the mean of the top 3 frame confidences; evidence is those top frames.
 */
export function reconcile(frames: FrameResult[]): { items: DraftItem[]; unknownItems: string[] } {
  const sightings = new Map<string, { frameIndex: number; item: FrameItem }[]>();
  for (const frame of frames) {
    for (const item of frame.items) {
      const list = sightings.get(item.equipmentId) ?? [];
      list.push({ frameIndex: frame.frameIndex, item });
      sightings.set(item.equipmentId, list);
    }
  }

  const items: DraftItem[] = [];
  for (const [equipmentId, list] of sightings) {
    const best = [...list].sort((a, b) => b.item.confidence - a.item.confidence);
    const top = best.slice(0, 3);

    const attributes: Attributes = {};
    for (const { item } of best) {
      for (const [key, value] of Object.entries(item.attributes)) {
        const current = attributes[key];
        if (isRange(value)) {
          attributes[key] = isRange(current)
            ? { min: Math.min(current.min, value.min), max: Math.max(current.max, value.max) }
            : value;
        } else if (current === undefined) {
          attributes[key] = value; // the most confident frame's reading wins
        }
      }
    }

    items.push({
      equipmentId,
      count: Math.max(...list.map(({ item }) => item.count)),
      attributes,
      confidence: Number((top.reduce((sum, { item }) => sum + item.confidence, 0) / top.length).toFixed(3)),
      evidenceFrames: top.map(({ frameIndex }) => frameIndex),
    });
  }
  items.sort((a, b) => b.confidence - a.confidence || a.equipmentId.localeCompare(b.equipmentId));

  const seen = new Set<string>();
  const unknownItems: string[] = [];
  for (const frame of frames) {
    for (const text of frame.unknownItems) {
      const key = text.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unknownItems.push(text);
      }
    }
  }
  return { items, unknownItems: unknownItems.slice(0, 20) };
}
