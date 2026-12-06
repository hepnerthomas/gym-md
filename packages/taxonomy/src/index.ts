import raw from '../equipment.json' with { type: 'json' };
import {
  CATEGORIES,
  type Attributes,
  type Category,
  type EquipmentItem,
} from './types.ts';
import { normalizeTerm, validateTaxonomy } from './validate.ts';

export * from './types.ts';
export { MIN_ITEMS, normalizeTerm, validateTaxonomy } from './validate.ts';
export type { ValidationOptions, ValidationResult } from './validate.ts';

const result = validateTaxonomy(raw);
if (result.errors.length > 0) {
  throw new Error(`equipment.json is invalid:\n  ${result.errors.join('\n  ')}`);
}

/** Every equipment item, in file order. */
export const equipment: readonly EquipmentItem[] = result.items;

const byId = new Map<string, EquipmentItem>(equipment.map((item) => [item.id, item]));

const byTerm = new Map<string, EquipmentItem>();
for (const item of equipment) {
  for (const term of [item.id, item.name, ...item.aliases]) {
    byTerm.set(normalizeTerm(term), item);
  }
}

export function getEquipment(id: string): EquipmentItem | undefined {
  return byId.get(id);
}

export function isEquipmentId(id: string): boolean {
  return byId.has(id);
}

/** Exact match on an id, name or alias, ignoring case and punctuation. */
export function resolveEquipment(text: string): EquipmentItem | undefined {
  return byTerm.get(normalizeTerm(text));
}

/** Items grouped by category, categories in display order. */
export function equipmentByCategory(): Map<Category, EquipmentItem[]> {
  const groups = new Map<Category, EquipmentItem[]>(CATEGORIES.map((c) => [c, []]));
  for (const item of equipment) groups.get(item.category)?.push(item);
  return groups;
}

/**
 * Checks an `attributes_json` value against an item's attribute definitions.
 * Returns a list of problems; empty means valid. Attributes are optional, so
 * a missing key is fine and an unknown key is not.
 */
export function checkAttributes(equipmentId: string, attributes: Attributes): string[] {
  const item = byId.get(equipmentId);
  if (!item) return [`unknown equipment id "${equipmentId}"`];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(attributes)) {
    const def = item.attributes.find((a) => a.key === key);
    if (!def) {
      problems.push(`${equipmentId}: no attribute "${key}"`);
    } else if (def.kind === 'enum') {
      if (typeof value !== 'string' || !def.options.includes(value)) {
        problems.push(`${equipmentId}.${key}: expected one of ${def.options.join(', ')}`);
      }
    } else if (
      typeof value !== 'object' ||
      !Number.isFinite(value.min) ||
      !Number.isFinite(value.max) ||
      value.min < 0 ||
      value.min > value.max
    ) {
      problems.push(`${equipmentId}.${key}: expected { min, max } with 0 <= min <= max`);
    }
  }
  return problems;
}
