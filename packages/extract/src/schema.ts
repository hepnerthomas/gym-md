import { checkAttributes, equipment, getEquipment, type Attributes } from '@gymmd/taxonomy';
import type { FrameItem, FrameResult } from './types.ts';

const nullable = (type: string) => ({ anyOf: [{ type }, { type: 'null' }] });

/** One reported item. Shared by every reader, whatever it read. */
export const ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['equipment_id', 'count', 'range_kg_min', 'range_kg_max', 'type', 'confidence', 'reason'],
  properties: {
    equipment_id: { type: 'string', enum: equipment.map((item) => item.id) },
    count: { type: 'integer' },
    range_kg_min: nullable('number'),
    range_kg_max: nullable('number'),
    type: nullable('string'),
    confidence: { type: 'number' },
    reason: { type: 'string' },
  },
};

/**
 * The JSON the model must return (the PRD's ExtractionBatchResult). Attributes
 * are flattened to fixed fields because the output format allows no open-ended
 * objects; `parseBatchResult` folds them back into the taxonomy's shape.
 */
export const BATCH_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['frames'],
  properties: {
    frames: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['frame_index', 'items', 'unknown_items'],
        properties: {
          frame_index: { type: 'integer' },
          items: { type: 'array', items: ITEM_SCHEMA },
          unknown_items: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Checks one reported item against the taxonomy; null for anything not on the list. */
export function parseItem(raw: unknown): FrameItem | null {
  if (!isRecord(raw) || typeof raw.equipment_id !== 'string') return null;
  const item = getEquipment(raw.equipment_id);
  if (!item) return null; // an id outside the taxonomy is dropped, not trusted

  const count = typeof raw.count === 'number' && Number.isFinite(raw.count) ? Math.round(raw.count) : 1;
  const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? raw.confidence : 0;

  const attributes: Attributes = {};
  for (const def of item.attributes) {
    if (def.kind === 'range') {
      const { range_kg_min: min, range_kg_max: max } = raw;
      // One readable label is not a range: "2.5 to 2.5 kg" would say the gym stops at 2.5.
      if (typeof min === 'number' && typeof max === 'number' && min < max) attributes[def.key] = { min, max };
    } else if (typeof raw.type === 'string') {
      attributes[def.key] = raw.type;
    }
  }
  // An unreadable or off-list attribute is dropped; the item itself stays.
  for (const key of Object.keys(attributes)) {
    if (checkAttributes(item.id, { [key]: attributes[key]! }).length > 0) delete attributes[key];
  }

  return {
    equipmentId: item.id,
    count: item.countable ? Math.min(200, Math.max(1, count)) : 1,
    attributes,
    confidence: Math.min(1, Math.max(0, confidence)),
    reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 200) : '',
  };
}

/**
 * Validates one batch response. Returns null when the JSON is not the expected
 * shape at all (the caller retries); otherwise keeps every frame it asked for.
 */
export function parseBatchResult(text: string, expectedFrames: number[]): FrameResult[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || !Array.isArray(data.frames)) return null;

  const expected = new Set(expectedFrames);
  const byIndex = new Map<number, FrameResult>();
  for (const frame of data.frames) {
    if (!isRecord(frame) || typeof frame.frame_index !== 'number' || !Array.isArray(frame.items)) return null;
    if (!expected.has(frame.frame_index) || byIndex.has(frame.frame_index)) continue;
    const items = frame.items.map(parseItem).filter((item): item is FrameItem => item !== null);
    const unknownItems = Array.isArray(frame.unknown_items)
      ? frame.unknown_items.filter((u): u is string => typeof u === 'string' && u.trim() !== '').map((u) => u.trim().slice(0, 120))
      : [];
    byIndex.set(frame.frame_index, { frameIndex: frame.frame_index, items, unknownItems });
  }
  // A frame the model skipped is treated as "nothing seen" rather than a failure.
  return expectedFrames.map((frameIndex) => byIndex.get(frameIndex) ?? { frameIndex, items: [], unknownItems: [] });
}
