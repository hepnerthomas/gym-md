/**
 * Three fictional gyms, one per verification level, so the directory and the
 * MCP server have data before extraction works. Names and addresses are made
 * up. Dates are relative to the day the seed runs, so each gym stays in its
 * intended freshness bucket.
 */
import type { Attributes } from '@gymmd/taxonomy';
import type { HoursJson, SubmissionSource, Verification } from './schema.ts';

export interface SeedItem {
  equipmentId: string;
  /** Defaults to 1. */
  count?: number;
  attributes?: Attributes;
  confidence: number;
}

export interface SeedGym {
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  hours: HoursJson;
  source: SubmissionSource;
  verification: Verification;
  /** Age of the gym's one confirmed submission. */
  verifiedDaysAgo: number;
  contributorEmail: string | null;
  notes: string | null;
  items: SeedItem[];
}

const item = (
  equipmentId: string,
  count: number = 1,
  attributes: Attributes = {},
  confidence: number = 0.95,
): SeedItem => ({ equipmentId, count, attributes, confidence });

/** Bootstrap-style item: presence only, count 1, confidence capped at 0.6. */
const seen = (equipmentId: string, confidence: number): SeedItem => ({ equipmentId, confidence });

const weekdays = (open: string, close: string): HoursJson => ({
  mon: [{ open, close }],
  tue: [{ open, close }],
  wed: [{ open, close }],
  thu: [{ open, close }],
  fri: [{ open, close }],
});

export const seedGyms: SeedGym[] = [
  {
    name: 'Ironworks Barbell Club',
    city: 'Bangalore',
    address: '14 Sample Cross Road, Indiranagar, Bangalore 560038',
    lat: 12.9784,
    lng: 77.6408,
    hours: {
      ...weekdays('05:00', '23:00'),
      sat: [{ open: '06:00', close: '22:00' }],
      sun: [{ open: '07:00', close: '14:00' }],
    },
    source: 'owner',
    verification: 'owner_verified',
    verifiedDaysAgo: 12,
    contributorEmail: 'owner@ironworks.example',
    notes: 'Seed data: fictional strength gym. Chalk allowed everywhere.',
    items: [
      item('squat_rack', 4, { type: 'power_rack' }),
      item('combo_rack', 2),
      item('monolift'),
      item('deadlift_platform', 3),
      item('weightlifting_platform', 2),
      item('bench_press_station', 3),
      item('adjustable_bench', 4),
      item('flat_bench', 2),
      item('hyperextension_bench'),
      item('dip_station'),
      item('pull_up_bar', 4),
      item('landmine', 2),
      item('olympic_barbell', 12),
      item('womens_barbell', 2),
      item('deadlift_bar', 2),
      item('safety_squat_bar', 2),
      item('trap_bar', 2),
      item('swiss_bar'),
      item('cambered_bar'),
      item('ez_curl_bar', 2),
      item('weight_plates', 1, { type: 'calibrated' }),
      item('fractional_plates'),
      item('dumbbells', 1, { range_kg: { min: 2.5, max: 60 } }),
      item('kettlebells', 1, { range_kg: { min: 4, max: 40 } }),
      item('belt_squat'),
      item('hack_squat', 1, { type: 'plate_loaded' }),
      item('leg_press', 1, { type: 'plate_loaded' }),
      item('t_bar_row'),
      item('lat_pulldown', 1, { type: 'selectorized' }),
      item('seated_cable_row'),
      item('functional_trainer'),
      item('tricep_rope'),
      item('lat_pulldown_bar'),
      item('v_bar_handle'),
      item('d_handles'),
      item('ghd', 2),
      item('reverse_hyper'),
      item('sled', 2),
      item('yoke'),
      item('farmers_walk_handles'),
      item('plyo_boxes', 3),
      item('air_bike', 2),
      item('rowing_machine', 2),
      item('ski_erg'),
      item('lifting_chains'),
      item('resistance_bands'),
      item('dip_belt'),
      item('lifting_belts'),
      item('deadlift_jack'),
      item('chalk'),
      item('turf_area'),
      item('showers'),
      item('lockers'),
      item('changing_rooms'),
      item('drinking_water'),
      item('parking'),
    ],
  },
  {
    name: 'Pulse Fitness Koramangala',
    city: 'Bangalore',
    address: '27 Sample Main Road, Koramangala 5th Block, Bangalore 560095',
    lat: 12.9352,
    lng: 77.6245,
    hours: {
      ...weekdays('05:30', '22:30'),
      sat: [{ open: '05:30', close: '22:30' }],
      sun: [{ open: '07:00', close: '13:00' }],
    },
    source: 'member',
    verification: 'member_verified',
    verifiedDaysAgo: 120,
    contributorEmail: null,
    notes: 'Seed data: fictional commercial gym. Busy 6 to 9 pm on weekdays.',
    items: [
      item('treadmill', 12, {}, 0.97),
      item('elliptical', 6, {}, 0.93),
      item('upright_bike', 4, {}, 0.9),
      item('recumbent_bike', 2, {}, 0.88),
      item('spin_bike', 10, {}, 0.92),
      item('stair_climber', 2, {}, 0.9),
      item('rowing_machine', 2, {}, 0.94),
      item('dumbbells', 1, { range_kg: { min: 2.5, max: 40 } }, 0.96),
      item('fixed_barbells', 1, { range_kg: { min: 10, max: 45 } }, 0.85),
      item('kettlebells', 1, { range_kg: { min: 4, max: 24 } }, 0.9),
      item('olympic_barbell', 4, {}, 0.9),
      item('ez_curl_bar', 2, {}, 0.86),
      item('weight_plates', 1, { type: 'iron' }, 0.95),
      item('squat_rack', 2, { type: 'half_rack' }, 0.93),
      item('smith_machine', 2, {}, 0.96),
      item('bench_press_station', 2, {}, 0.94),
      item('incline_bench_press_station', 1, {}, 0.9),
      item('adjustable_bench', 6, {}, 0.92),
      item('flat_bench', 2, {}, 0.9),
      item('preacher_curl_bench', 1, {}, 0.88),
      item('ab_bench', 2, {}, 0.84),
      item('hyperextension_bench', 1, {}, 0.86),
      item('leg_press', 2, { type: 'plate_loaded' }, 0.95),
      item('hack_squat', 1, { type: 'plate_loaded' }, 0.91),
      item('leg_extension', 2, { type: 'selectorized' }, 0.94),
      item('seated_leg_curl', 1, { type: 'selectorized' }, 0.9),
      item('lying_leg_curl', 1, { type: 'selectorized' }, 0.89),
      item('hip_abductor', 1, {}, 0.87),
      item('hip_adductor', 1, {}, 0.87),
      item('seated_calf_raise', 1, { type: 'plate_loaded' }, 0.85),
      item('chest_press_machine', 2, { type: 'selectorized' }, 0.93),
      item('pec_deck', 2, { type: 'selectorized' }, 0.92),
      item('shoulder_press_machine', 1, { type: 'selectorized' }, 0.9),
      item('lateral_raise_machine', 1, { type: 'selectorized' }, 0.82),
      item('seated_row_machine', 1, { type: 'plate_loaded' }, 0.88),
      item('assisted_pull_up_machine', 1, {}, 0.93),
      item('ab_crunch_machine', 1, { type: 'selectorized' }, 0.86),
      item('bicep_curl_machine', 1, { type: 'selectorized' }, 0.84),
      item('tricep_extension_machine', 1, { type: 'selectorized' }, 0.83),
      item('cable_crossover', 2, {}, 0.96),
      item('lat_pulldown', 3, { type: 'selectorized' }, 0.95),
      item('seated_cable_row', 2, {}, 0.93),
      item('functional_trainer', 1, {}, 0.9),
      item('tricep_rope', 1, {}, 0.8),
      item('lat_pulldown_bar', 1, {}, 0.85),
      item('straight_bar_attachment', 1, {}, 0.78),
      item('d_handles', 1, {}, 0.8),
      item('battle_ropes', 1, {}, 0.88),
      item('suspension_trainer', 4, {}, 0.86),
      item('medicine_balls', 1, {}, 0.84),
      item('plyo_boxes', 2, {}, 0.87),
      item('punching_bag', 2, {}, 0.9),
      item('exercise_mats', 1, {}, 0.9),
      item('foam_rollers', 1, {}, 0.82),
      item('stability_balls', 1, {}, 0.85),
      item('resistance_bands', 1, {}, 0.75),
      item('aerobic_steps', 1, {}, 0.8),
      item('showers', 1, {}, 1),
      item('lockers', 1, {}, 1),
      item('changing_rooms', 1, {}, 1),
      item('steam_room', 1, {}, 1),
      item('group_class_studio', 1, {}, 1),
      item('spin_studio', 1, {}, 1),
      item('air_conditioning', 1, {}, 1),
      item('drinking_water', 1, {}, 1),
      item('personal_training', 1, {}, 1),
      item('parking', 1, {}, 1),
      item('cafe', 1, {}, 1),
    ],
  },
  {
    name: 'HSR Strength Studio',
    city: 'Bangalore',
    address: '8 Sample Sector Road, HSR Layout, Bangalore 560102',
    lat: 12.9116,
    lng: 77.6474,
    hours: {
      ...weekdays('06:00', '22:00'),
      sat: [{ open: '06:00', close: '22:00' }],
      sun: [],
    },
    source: 'maps_bootstrap',
    verification: 'unverified',
    verifiedDaysAgo: 200,
    contributorEmail: null,
    notes: null,
    items: [
      seen('treadmill', 0.6),
      seen('elliptical', 0.55),
      seen('spin_bike', 0.5),
      seen('dumbbells', 0.6),
      seen('kettlebells', 0.45),
      seen('olympic_barbell', 0.55),
      seen('weight_plates', 0.55),
      seen('squat_rack', 0.6),
      seen('deadlift_platform', 0.4),
      seen('adjustable_bench', 0.6),
      seen('smith_machine', 0.5),
      seen('leg_press', 0.5),
      seen('chest_press_machine', 0.45),
      seen('cable_crossover', 0.6),
      seen('lat_pulldown', 0.55),
      seen('battle_ropes', 0.4),
      seen('exercise_mats', 0.5),
      seen('air_conditioning', 0.35),
    ],
  },
];
