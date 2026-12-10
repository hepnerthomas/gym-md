import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { extractInventory, presenceOnly, type CreateMessage } from './extract.ts';
import { reconcile } from './reconcile.ts';
import { BATCH_RESULT_SCHEMA, parseBatchResult } from './schema.ts';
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
  assert.equal(headers['X-Goog-FieldMask'], 'places.id,places.displayName,places.photos');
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
