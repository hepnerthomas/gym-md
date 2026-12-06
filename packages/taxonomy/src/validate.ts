import {
  CATEGORIES,
  MUSCLE_GROUPS,
  type AttributeDef,
  type Category,
  type EquipmentItem,
  type MuscleGroup,
} from './types.ts';

/** The PRD's floor for v0. The validator fails below it. */
export const MIN_ITEMS = 120;

const ID_PATTERN = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const ITEM_KEYS = ['id', 'name', 'category', 'aliases', 'countable', 'attributes', 'muscle_groups'];

export interface ValidationResult {
  /** The entries that passed every per-item check, in file order. */
  items: EquipmentItem[];
  /** Empty when the taxonomy is valid. */
  errors: string[];
}

export interface ValidationOptions {
  /** Overrides MIN_ITEMS; tests use small fixtures. */
  minItems?: number;
  /** When false, categories may be empty; tests use small fixtures. */
  requireAllCategories?: boolean;
}

/**
 * Canonical form used to compare ids, names and aliases: lower case, with
 * hyphens, underscores and slashes read as spaces and other punctuation
 * dropped. "T-Bar Row", "t_bar_row" and "t bar row" all compare equal.
 */
export function normalizeTerm(term: string): string {
  return term
    .toLowerCase()
    .replace(/[-_/]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim();
}

function parseAttributes(raw: unknown, where: string, errors: string[]): AttributeDef[] | null {
  if (!Array.isArray(raw)) {
    errors.push(`${where}: "attributes" must be an array`);
    return null;
  }
  const attributes: AttributeDef[] = [];
  const keys = new Set<string>();
  let ok = true;
  raw.forEach((entry: unknown, i) => {
    const at = `${where}: attributes[${i}]`;
    if (!isRecord(entry) || typeof entry.key !== 'string' || !ID_PATTERN.test(entry.key)) {
      errors.push(`${at} needs a snake_case "key"`);
      ok = false;
      return;
    }
    if (keys.has(entry.key)) {
      errors.push(`${at} repeats the key "${entry.key}"`);
      ok = false;
      return;
    }
    keys.add(entry.key);
    if (entry.kind === 'range') {
      if (Object.keys(entry).length !== 2) {
        errors.push(`${at} (range) takes only "key" and "kind"`);
        ok = false;
        return;
      }
      attributes.push({ key: entry.key, kind: 'range' });
    } else if (entry.kind === 'enum') {
      const options = entry.options;
      if (
        !Array.isArray(options) ||
        options.length < 2 ||
        !options.every((o): o is string => typeof o === 'string' && ID_PATTERN.test(o)) ||
        new Set(options).size !== options.length
      ) {
        errors.push(`${at} (enum) needs "options": two or more distinct snake_case strings`);
        ok = false;
        return;
      }
      attributes.push({ key: entry.key, kind: 'enum', options: [...options] });
    } else {
      errors.push(`${at} has unknown kind ${JSON.stringify(entry.kind)}; use "enum" or "range"`);
      ok = false;
    }
  });
  return ok ? attributes : null;
}

function parseItem(raw: unknown, index: number, errors: string[]): EquipmentItem | null {
  if (!isRecord(raw)) {
    errors.push(`item ${index}: must be an object`);
    return null;
  }
  const where = `item ${index} (${typeof raw.id === 'string' ? raw.id : 'no id'})`;
  const before = errors.length;

  for (const key of Object.keys(raw)) {
    if (!ITEM_KEYS.includes(key)) errors.push(`${where}: unknown field "${key}"`);
  }
  for (const key of ITEM_KEYS) {
    if (!(key in raw)) errors.push(`${where}: missing field "${key}"`);
  }
  if (errors.length > before) return null;

  const { id, name, category, aliases, countable, muscle_groups } = raw;

  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    errors.push(`${where}: "id" must be snake_case (a-z, 0-9, underscores)`);
  }
  if (!isNonEmptyString(name)) {
    errors.push(`${where}: "name" must be a non-empty, trimmed string`);
  }
  if (typeof category !== 'string' || !(CATEGORIES as readonly string[]).includes(category)) {
    errors.push(`${where}: unknown category ${JSON.stringify(category)}`);
  }
  if (!Array.isArray(aliases) || !aliases.every(isNonEmptyString)) {
    errors.push(`${where}: "aliases" must be an array of non-empty, trimmed strings`);
  }
  if (typeof countable !== 'boolean') {
    errors.push(`${where}: "countable" must be true or false`);
  }
  if (
    !Array.isArray(muscle_groups) ||
    !muscle_groups.every((m) => (MUSCLE_GROUPS as readonly unknown[]).includes(m)) ||
    new Set(muscle_groups).size !== muscle_groups.length
  ) {
    errors.push(`${where}: "muscle_groups" must be distinct values from ${MUSCLE_GROUPS.join(', ')}`);
  }
  const attributes = parseAttributes(raw.attributes, where, errors);

  if (errors.length > before || attributes === null) return null;
  return {
    id: id as string,
    name: name as string,
    category: category as Category,
    aliases: [...(aliases as string[])],
    countable: countable as boolean,
    attributes,
    muscle_groups: [...(muscle_groups as MuscleGroup[])],
  };
}

/**
 * Checks a parsed equipment.json. Fails on duplicate ids, duplicate aliases,
 * and on any id, name or alias that would resolve to two different items.
 */
export function validateTaxonomy(raw: unknown, options: ValidationOptions = {}): ValidationResult {
  const minItems = options.minItems ?? MIN_ITEMS;
  const requireAllCategories = options.requireAllCategories ?? true;
  const errors: string[] = [];

  if (!Array.isArray(raw)) {
    return { items: [], errors: ['taxonomy must be a JSON array of equipment items'] };
  }

  const items: EquipmentItem[] = [];
  raw.forEach((entry: unknown, index) => {
    const item = parseItem(entry, index, errors);
    if (item) items.push(item);
  });

  // Duplicate ids.
  const seenIds = new Set<string>();
  for (const item of items) {
    if (seenIds.has(item.id)) errors.push(`duplicate id "${item.id}"`);
    seenIds.add(item.id);
  }

  // Every id, name and alias must resolve to exactly one item.
  const owners = new Map<string, { id: string; as: string }>();
  const claim = (term: string, id: string, as: string): void => {
    const key = normalizeTerm(term);
    if (key === '') {
      errors.push(`${id}: ${as} "${term}" is empty once normalised`);
      return;
    }
    const owner = owners.get(key);
    if (owner && owner.id !== id) {
      const kind = as === 'alias' && owner.as === 'alias' ? 'duplicate alias' : 'ambiguous term';
      errors.push(`${kind} "${term}": ${as} of "${id}" and ${owner.as} of "${owner.id}"`);
      return;
    }
    if (!owner) owners.set(key, { id, as });
  };
  for (const item of new Map(items.map((i) => [i.id, i])).values()) {
    claim(item.id, item.id, 'id');
    claim(item.name, item.id, 'name');
    const own = new Set<string>();
    for (const alias of item.aliases) {
      const key = normalizeTerm(alias);
      if (own.has(key)) errors.push(`duplicate alias "${alias}" within "${item.id}"`);
      own.add(key);
      claim(alias, item.id, 'alias');
    }
  }

  if (items.length < minItems) {
    errors.push(`taxonomy has ${items.length} valid items; at least ${minItems} are required`);
  }
  if (requireAllCategories) {
    for (const category of CATEGORIES) {
      if (!items.some((i) => i.category === category)) {
        errors.push(`category "${category}" has no items`);
      }
    }
  }

  return { items, errors };
}
