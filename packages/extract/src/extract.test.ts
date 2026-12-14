import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { extractInventory, presenceOnly, type CreateMessage } from './extract.ts';
import { reconcile } from './reconcile.ts';
import { BATCH_RESULT_SCHEMA, parseBatchResult } from './schema.ts';
import { placeSummary, sameGym, todayHours } from './places.ts';
import { googlePlacePhotos, PlacesError } from './sources.ts';
import type { Photo } from './types.ts';

const item = (equipment_id: string, extra: Record<string, unknown> = {}) => ({
  equipment_id,
  count: 1,
  range_kg_min: null,
  range_kg_max: null,
  type: null,
  confidence: 0.8,
  reason: 'seen',
  ...extra,
});

const usage = { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } as Anthropic.Usage;
const reply = (frames: unknown, stop_reason: Anthropic.Message['stop_reason'] = 'end_turn') => ({
  content: [{ type: 'text', text: JSON.stringify({ frames }) }] as Anthropic.ContentBlock[],
  stop_reason,
  usage,
});

const photos = (n: number): Photo[] =>
  Array.from({ length: n }, (_, i) => ({ kind: 'url' as const, url: `https://photos.example/${i}.jpg` }));

test('the output schema lists every taxonomy id and closes every object', () => {
  const frame = BATCH_RESULT_SCHEMA.properties.frames.items;
  assert.ok(frame.properties.items.items.properties.equipment_id.enum.includes('hack_squat'));
  assert.equal(BATCH_RESULT_SCHEMA.additionalProperties, false);
  assert.equal(frame.additionalProperties, false);
  assert.equal(frame.properties.items.items.additionalProperties, false);
});

test('parseBatchResult folds attributes back and drops what the taxonomy does not allow', () => {
  const frames = parseBatchResult(
    JSON.stringify({
      frames: [
        {
          frame_index: 3,
          items: [
            item('dumbbells', { count: 7, range_kg_min: 2.5, range_kg_max: 50 }), // not countable: count 1
            item('hack_squat', { count: 2, type: 'plate_loaded', confidence: 1.7 }),
            item('leg_press', { type: 'wooden' }), // off-list type: attribute dropped
            item('treadmill', { count: 0, type: 'fast' }), // no attributes at all, count floor 1
            item('kettlebells', { range_kg_min: 8, range_kg_max: 8 }), // one label read: not a range
            item('teleporter'),
          ],
          unknown_items: ['  blue sled thing ', ''],
        },
        { frame_index: 99, items: [item('sled')], unknown_items: [] }, // not asked for
      ],
    }),
    [3, 4],
  );
  assert.ok(frames);
  assert.equal(frames.length, 2);
  const [first, second] = frames;
  assert.deepEqual(first?.items.map((i) => i.equipmentId), ['dumbbells', 'hack_squat', 'leg_press', 'treadmill', 'kettlebells']);
  assert.deepEqual(first?.items[4]?.attributes, {});
  assert.deepEqual(first?.items[0]?.attributes, { range_kg: { min: 2.5, max: 50 } });
  assert.equal(first?.items[0]?.count, 1);
  assert.deepEqual(first?.items[1], { equipmentId: 'hack_squat', count: 2, attributes: { type: 'plate_loaded' }, confidence: 1, reason: 'seen' });
  assert.deepEqual(first?.items[2]?.attributes, {});
  assert.equal(first?.items[3]?.count, 1);
  assert.deepEqual(first?.unknownItems, ['blue sled thing']);
  assert.deepEqual(second, { frameIndex: 4, items: [], unknownItems: [] });

  assert.equal(parseBatchResult('not json', [0]), null);
  assert.equal(parseBatchResult('{"frames": "none"}', [0]), null);
});

test('reconcile takes the highest single-frame count, the widest range and the top-3 mean confidence', () => {
  const frame = (frameIndex: number, items: ReturnType<typeof item>[]) =>
    parseBatchResult(JSON.stringify({ frames: [{ frame_index: frameIndex, items, unknown_items: ['Pendulum squat'] }] }), [frameIndex])![0]!;
  const { items, unknownItems } = reconcile([
    frame(0, [item('squat_rack', { count: 2, confidence: 0.9 }), item('dumbbells', { range_kg_min: 5, range_kg_max: 30, confidence: 0.5 })]),
    frame(1, [item('squat_rack', { count: 4, confidence: 0.6, type: 'power_rack' })]),
    frame(2, [item('squat_rack', { count: 1, confidence: 0.3 }), item('dumbbells', { range_kg_min: 2.5, range_kg_max: 20, confidence: 0.7 })]),
    frame(3, [item('squat_rack', { count: 3, confidence: 0.1 })]),
  ]);
  const rack = items.find((i) => i.equipmentId === 'squat_rack');
  assert.equal(rack?.count, 4); // not 2 + 4 + 1 + 3
  assert.equal(rack?.confidence, 0.6); // mean of 0.9, 0.6, 0.3
  assert.deepEqual(rack?.evidenceFrames, [0, 1, 2]);
  assert.deepEqual(rack?.attributes, { type: 'power_rack' });
  assert.deepEqual(items.find((i) => i.equipmentId === 'dumbbells')?.attributes, { range_kg: { min: 2.5, max: 30 } });
  assert.deepEqual(unknownItems, ['Pendulum squat']); // de-duplicated
});

test('extractInventory sends batches of 8 with labelled frames and adds up usage', async () => {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const create: CreateMessage = async (params) => {
    calls.push(params);
    const content = params.messages[0]?.content as Anthropic.ContentBlockParam[];
    const labels = content.filter((b) => b.type === 'text' && b.text.startsWith('Frame ')).map((b) => Number((b as Anthropic.TextBlockParam).text.slice(6, -1)));
    return reply(labels.map((frame_index) => ({ frame_index, items: [item('treadmill', { count: frame_index + 1 })], unknown_items: [] })));
  };
  const result = await extractInventory(photos(9), { create, model: 'claude-opus-5-5' });

  assert.equal(calls.length, 2);
  const sizes = calls.map((c) => (c.messages[0]?.content as Anthropic.ContentBlockParam[]).filter((b) => b.type === 'image').length).sort();
  assert.deepEqual(sizes, [1, 8]);
  assert.equal(calls[0]?.model, 'claude-opus-5-5');
  assert.equal(calls[0]?.output_config?.format?.type, 'json_schema');
  assert.equal((calls[0]?.system as Anthropic.TextBlockParam[])[0]?.cache_control?.type, 'ephemeral');
  assert.deepEqual(result.items, [{ equipmentId: 'treadmill', count: 9, attributes: {}, confidence: 0.8, evidenceFrames: [0, 1, 2] }]);
  assert.deepEqual(result.usage, {
    model: 'claude-opus-5-5',
    promptVersion: result.usage.promptVersion,
    framesSent: 9,
    framesFailed: 0,
    tokensIn: 2000,
    tokensOut: 200,
    costUsd: 0.012,
  });
});

test('a bad answer is retried once, then its frames are marked failed and the rest continue', async () => {
  let calls = 0;
  const flaky: CreateMessage = async () => {
    calls++;
    return calls === 1 ? reply('garbage') : reply([{ frame_index: 0, items: [item('sled')], unknown_items: [] }]);
  };
  const recovered = await extractInventory(photos(1), { create: flaky });
  assert.equal(calls, 2);
  assert.equal(recovered.usage.framesFailed, 0);
  assert.deepEqual(recovered.items.map((i) => i.equipmentId), ['sled']);
  assert.equal(recovered.usage.tokensIn, 2000); // both attempts are paid for

  let attempts = 0;
  const refusing: CreateMessage = async () => {
    attempts++;
    return reply([], 'refusal');
  };
  const failed = await extractInventory(photos(3), { create: refusing });
  assert.equal(attempts, 2);
  assert.equal(failed.usage.framesFailed, 3);
  assert.deepEqual(failed.items, []);
  assert.deepEqual(failed.problems, ['the model stopped with "refusal"']);
  assert.deepEqual(recovered.problems, []);
});

test('a request the API rejects is reported with its reason and not retried', async () => {
  let calls = 0;
  const create: CreateMessage = async () => {
    calls++;
    throw new Anthropic.BadRequestError(400, undefined, 'Your credit balance is too low', new Headers());
  };
  const result = await extractInventory(photos(9), { create });
  assert.equal(calls, 2); // one per batch, no retries
  assert.equal(result.usage.framesFailed, 9);
  assert.equal(result.problems.length, 1);
  assert.match(result.problems[0] ?? '', /^HTTP 400: .*credit balance is too low/);
});

test('a rejected API key stops the run instead of being swallowed', async () => {
  const create: CreateMessage = async () => {
    throw new Anthropic.AuthenticationError(401, undefined, 'invalid x-api-key', new Headers());
  };
  await assert.rejects(extractInventory(photos(1), { create }), Anthropic.AuthenticationError);
});

test('presenceOnly applies the bootstrap rule: count 1, confidence capped at 0.6', () => {
  assert.deepEqual(
    presenceOnly([
      { equipmentId: 'squat_rack', count: 5, attributes: {}, confidence: 0.95, evidenceFrames: [0] },
      { equipmentId: 'sled', count: 1, attributes: {}, confidence: 0.3, evidenceFrames: [1] },
    ]).map((i) => [i.count, i.confidence]),
    [
      [1, 0.6],
      [1, 0.3],
    ],
  );
});

test('googlePlacePhotos searches once, then loads each photo into memory without sending the key to the image host', async () => {
  const requests: { url: string; init?: RequestInit }[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.endsWith('/places:searchText')) {
      return Response.json({
        places: [{ id: 'PLACE123', displayName: { text: 'Some Gym' }, photos: [{ name: 'places/PLACE123/photos/A' }, { name: 'places/PLACE123/photos/B' }, { name: 'places/PLACE123/photos/C' }] }],
      });
    }
    if (url.includes('/photos/B/')) return new Response('gone', { status: 400 });
    if (url.startsWith('https://lh3.googleusercontent.com/')) {
      if (url.endsWith('/c')) return new Response('<html>', { headers: { 'content-type': 'text/html' } });
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
    }
    return Response.json({ name: 'x', photoUri: `https://lh3.googleusercontent.com/${url.includes('/photos/A/') ? 'a' : 'c'}` });
  }) as typeof fetch;

  const place = await googlePlacePhotos({ text: 'Some Gym Bangalore', near: { lat: 12.9, lng: 77.6 } }, 'KEY', fakeFetch);
  assert.ok(place);
  assert.equal(place.placeId, 'PLACE123');
  const search = requests[0];
  const headers = search?.init?.headers as Record<string, string>;
  assert.equal(headers['X-Goog-Api-Key'], 'KEY');
  assert.equal(headers['X-Goog-FieldMask'], 'places.id,places.displayName,places.photos,places.googleMapsUri');
  assert.deepEqual(JSON.parse(String(search?.init?.body)), {
    textQuery: 'Some Gym Bangalore',
    pageSize: 1,
    locationBias: { circle: { center: { latitude: 12.9, longitude: 77.6 }, radius: 2000 } },
  });

  const found = await place.photos(3);
  // A is read; B's link lookup fails; C's link does not return an image.
  assert.deepEqual(found, [{ kind: 'bytes', mediaType: 'image/jpeg', base64: 'AQID' }]);
  const media = requests.filter((r) => r.url.includes('/media?'));
  assert.equal(media.length, 3);
  assert.ok(media.every((r) => r.url.includes('skipHttpRedirect=true') && r.url.includes('maxWidthPx=1568') && !r.url.includes('KEY')));
  const images = requests.filter((r) => r.url.startsWith('https://lh3.googleusercontent.com/'));
  assert.equal(images.length, 2);
  assert.ok(images.every((r) => !JSON.stringify(r.init?.headers ?? {}).includes('KEY')));

  const none = (async () => Response.json({})) as typeof fetch;
  assert.equal(await googlePlacePhotos({ text: 'nowhere' }, 'KEY', none), null);
  const denied = (async () => new Response('no', { status: 403 })) as typeof fetch;
  await assert.rejects(googlePlacePhotos({ text: 'x' }, 'KEY', denied), PlacesError);
});

const WEEK = [
  'Monday: 5:30 AM – 10:30 PM',
  'Tuesday: 5:30 AM – 10:30 PM',
  'Wednesday: 5:30 AM – 10:30 PM',
  'Thursday: 5:30 AM – 10:30 PM',
  'Friday: 5:30 AM – 10:30 PM',
  'Saturday: 6:00 AM – 9:00 PM',
  'Sunday: Closed',
];

test('todayHours picks the day it is at the gym, not the day it is in UTC', () => {
  // Saturday 20:00 UTC is already Sunday 01:30 in India (UTC+5:30).
  const saturdayEvening = new Date('2026-12-12T20:00:00Z');
  assert.equal(todayHours(WEEK, 330, saturdayEvening), 'Closed');
  assert.equal(todayHours(WEEK, 0, saturdayEvening), '6:00 AM – 9:00 PM');
  // Saturday 03:00 UTC is still Friday evening in Los Angeles (UTC-8).
  assert.equal(todayHours(WEEK, -480, new Date('2026-12-12T03:00:00Z')), '5:30 AM – 10:30 PM');
  assert.equal(todayHours(undefined, 330, saturdayEvening), null);
  assert.equal(todayHours(WEEK, undefined, saturdayEvening), null);
  assert.equal(todayHours(WEEK.slice(0, 3), 330, saturdayEvening), null);
});

test('placeSummary asks for details by place id, and searches by name when there is no usable id', async () => {
  const requests: { url: string; init?: RequestInit }[] = [];
  const place = {
    id: 'PLACE123',
    displayName: { text: 'Some Gym' },
    rating: 4.6,
    userRatingCount: 154,
    currentOpeningHours: { openNow: true },
    regularOpeningHours: { weekdayDescriptions: WEEK },
    utcOffsetMinutes: 330,
    googleMapsUri: 'https://maps.google.com/?cid=1',
    googleMapsLinks: { reviewsUri: 'https://www.google.com/maps/place//data=reviews' },
  };
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.includes('/places/STALE')) return new Response('gone', { status: 404 });
    if (url.includes('/places/DOWN')) return new Response('busy', { status: 503 });
    if (url.endsWith('/places:searchText')) return Response.json({ places: [place] });
    return Response.json(place);
  }) as typeof fetch;
  const now = new Date('2026-12-12T06:00:00Z'); // Saturday 11:30 in India

  const expected = {
    placeId: 'PLACE123',
    name: 'Some Gym',
    rating: 4.6,
    ratingCount: 154,
    openNow: true,
    todayHours: '6:00 AM – 9:00 PM',
    mapsUrl: 'https://maps.google.com/?cid=1',
    reviewsUrl: 'https://www.google.com/maps/place//data=reviews',
  };

  // A known id: one Place Details request, nothing else.
  assert.deepEqual(await placeSummary({ placeId: 'PLACE123', text: 'Some Gym' }, 'KEY', fakeFetch, undefined, now), expected);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, 'https://places.googleapis.com/v1/places/PLACE123?languageCode=en');
  const detailHeaders = requests[0]?.init?.headers as Record<string, string>;
  assert.equal(detailHeaders['X-Goog-Api-Key'], 'KEY');
  assert.ok(detailHeaders['X-Goog-FieldMask']?.startsWith('id,displayName,rating,userRatingCount'));
  assert.ok(!detailHeaders['X-Goog-FieldMask']?.includes('reviews,'), 'review text is not requested');

  // No id: one Text Search request, biased to the gym's location.
  requests.length = 0;
  assert.deepEqual(
    await placeSummary({ text: 'Some Gym Bangalore', near: { lat: 12.9, lng: 77.6 } }, 'KEY', fakeFetch, undefined, now),
    expected,
  );
  assert.equal(requests.length, 1);
  const searchHeaders = requests[0]?.init?.headers as Record<string, string>;
  assert.ok(searchHeaders['X-Goog-FieldMask']?.split(',').every((field) => field.startsWith('places.')));
  assert.deepEqual(JSON.parse(String(requests[0]?.init?.body)), {
    textQuery: 'Some Gym Bangalore',
    pageSize: 1,
    languageCode: 'en',
    locationBias: { circle: { center: { latitude: 12.9, longitude: 77.6 }, radius: 2000 } },
  });

  // An id Google no longer knows falls back to the search; an outage does not.
  requests.length = 0;
  assert.deepEqual(await placeSummary({ placeId: 'STALE', text: 'Some Gym' }, 'KEY', fakeFetch, undefined, now), expected);
  assert.equal(requests.length, 2);
  await assert.rejects(placeSummary({ placeId: 'DOWN', text: 'Some Gym' }, 'KEY', fakeFetch, undefined, now), PlacesError);

  // Missing pieces come back as null, and only https links are passed on.
  const bare = (async () => Response.json({ places: [{ id: 'P2', googleMapsUri: 'javascript:alert(1)' }] })) as typeof fetch;
  assert.deepEqual(await placeSummary({ text: 'Bare Gym' }, 'KEY', bare, undefined, now), {
    placeId: 'P2',
    name: '',
    rating: null,
    ratingCount: null,
    openNow: null,
    todayHours: null,
    mapsUrl: null,
    reviewsUrl: null,
  });
  const none = (async () => Response.json({})) as typeof fetch;
  assert.equal(await placeSummary({ text: 'nowhere' }, 'KEY', none), null);

  // A search that finds a differently named gym nearby is no match; a known id is trusted.
  requests.length = 0;
  assert.equal(await placeSummary({ text: 'Ironworks Barbell Club', name: 'Ironworks Barbell Club' }, 'KEY', fakeFetch, undefined, now), null);
  assert.deepEqual(await placeSummary({ text: 'Some Gym', name: 'Some Gym Koramangala' }, 'KEY', fakeFetch, undefined, now), expected);
  assert.deepEqual(await placeSummary({ placeId: 'PLACE123', text: 'x', name: 'Renamed Since' }, 'KEY', fakeFetch, undefined, now), expected);
});

test('sameGym needs the brand word in common, and ignores case, accents and apostrophes', () => {
  assert.ok(sameGym('Aurum Fitness', 'Aurum Fitness Kormangala'));
  assert.ok(sameGym("Gold's Gym - Indiranagar", 'GOLDS GYM'));
  assert.ok(sameGym('Café Athlétique', 'Cafe Athletique Paris'));
  assert.ok(sameGym('The Iron Yard', 'Iron Yard Gym & Fitness'));
  assert.ok(!sameGym('Pulse Fitness', 'Anytime Fitness'));
  assert.ok(!sameGym('Ironworks Barbell Club', 'Iron Barbell Strength GYM'), 'a shared later word is not enough');
  assert.ok(!sameGym('Ironworks Barbell Club', 'The Fitness Club'));
  assert.ok(sameGym('The Gym', 'The Gym Group'), 'names made only of generic words fall back to any shared word');
  assert.ok(!sameGym('The Gym', 'Anytime Fitness'));
});
