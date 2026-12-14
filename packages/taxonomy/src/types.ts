/** The eight categories every equipment item belongs to, in display order. */
export const CATEGORIES = [
  'free_weights',
  'racks_benches',
  'machines',
  'cables',
  'cardio',
  'specialty',
  'accessories',
  'facilities',
] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  free_weights: 'Free weights',
  racks_benches: 'Racks and benches',
  machines: 'Machines',
  cables: 'Cables',
  cardio: 'Cardio',
  specialty: 'Specialty',
  accessories: 'Accessories',
  facilities: 'Facilities',
};

/**
 * Controlled vocabulary for `muscle_groups`. `full_body` marks general-purpose
 * kit (a barbell, a rack); `cardio` marks conditioning equipment.
 */
export const MUSCLE_GROUPS = [
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'adductors',
  'abductors',
  'hip_flexors',
  'chest',
  'lats',
  'upper_back',
  'traps',
  'lower_back',
  'shoulders',
  'rear_delts',
  'biceps',
  'triceps',
  'forearms',
  'abs',
  'obliques',
  'full_body',
  'cardio',
] as const;

export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** One choice from a fixed list, for example plate type. */
export interface EnumAttributeDef {
  key: string;
  kind: 'enum';
  options: string[];
}

/** A min-max span, for example the dumbbell range in kg. */
export interface RangeAttributeDef {
  key: string;
  kind: 'range';
}

export type AttributeDef = EnumAttributeDef | RangeAttributeDef;

export interface EquipmentItem {
  /** Stable snake_case id, used in the database and the MCP tools. */
  id: string;
  name: string;
  category: Category;
  /** Other names people use for this item. Unique across the whole taxonomy. */
  aliases: string[];
  /** False when a count means nothing (a dumbbell set, showers). */
  countable: boolean;
  attributes: AttributeDef[];
  muscle_groups: MuscleGroup[];
}

export interface RangeValue {
  min: number;
  max: number;
}

export type AttributeValue = string | RangeValue;

/** The shape stored in `attributes_json`: attribute key to value. */
export type Attributes = Record<string, AttributeValue>;
