/** Checklist validation with no database dependency, so the browser can run it too. */
import { checkAttributes, getEquipment, type Attributes } from '@gymmd/taxonomy';

export const MIN_ITEMS_PER_SUBMISSION = 3;
export const MAX_COUNT = 200;

export interface InventoryItemInput {
  equipmentId: string;
  count: number;
  attributes: Attributes;
  /** Only for a list nobody has checked yet: how sure the reader was, from 0 to 1. */
  confidence?: number;
  /** Only for a list nobody has checked yet: the item was seen, but not how many. */
  countUnknown?: boolean;
}

/** Checks a checklist against the taxonomy. Empty means valid. */
export function checkInventory(items: InventoryItemInput[]): string[] {
  const problems: string[] = [];
  if (items.length < MIN_ITEMS_PER_SUBMISSION) {
    problems.push(`Tick at least ${MIN_ITEMS_PER_SUBMISSION} pieces of equipment.`);
  }
  const seen = new Set<string>();
  for (const item of items) {
    const equipment = getEquipment(item.equipmentId);
    if (!equipment) {
      problems.push(`Unknown equipment "${item.equipmentId}".`);
      continue;
    }
    if (seen.has(item.equipmentId)) problems.push(`${equipment.name} is listed twice.`);
    seen.add(item.equipmentId);
    if (!Number.isInteger(item.count) || item.count < 1 || item.count > MAX_COUNT) {
      problems.push(`${equipment.name}: the count must be between 1 and ${MAX_COUNT}.`);
    } else if (!equipment.countable && item.count !== 1) {
      problems.push(`${equipment.name} does not take a count.`);
    }
    problems.push(...checkAttributes(item.equipmentId, item.attributes));
  }
  return problems;
}
