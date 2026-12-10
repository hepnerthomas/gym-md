import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMapsLink, resolveMapsLink } from './maps-link.ts';

test('accepts full Google Maps links and reads the place coordinates', () => {
  const link = parseMapsLink(
    'https://www.google.com/maps/place/Some+Gym/@12.9700,77.6400,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d12.9784!4d77.6408',
  );
  assert.ok(link);
  assert.equal(link.short, false);
  assert.equal(link.lat, 12.9784); // the place, not the map centre
  assert.equal(link.lng, 77.6408);
  assert.equal(link.placeName, 'Some Gym');
});

test('falls back to the map centre and to q= coordinates', () => {
  assert.equal(parseMapsLink('https://www.google.co.in/maps/@-33.8688,151.2093,15z')?.lat, -33.8688);
  assert.equal(parseMapsLink('https://maps.google.com/?q=40.7128,-74.006')?.lng, -74.006);
  assert.equal(parseMapsLink('https://www.google.co.in/maps/@-33.8688,151.2093,15z')?.placeName, null);
  assert.equal(parseMapsLink('https://www.google.com/maps/place/12.97,77.64/@12.97,77.64,17z')?.placeName, null);
  assert.equal(
    parseMapsLink('https://www.google.com/maps/place/Iron+%26+Oak+Gym,+2nd+Main/data=!4m2!3m1!1s0x0:0x1')?.placeName,
    'Iron & Oak Gym, 2nd Main',
  );
});

test('accepts share links without coordinates', () => {
  for (const url of ['https://maps.app.goo.gl/AbCdEf123', 'goo.gl/maps/xyz', ' https://maps.app.goo.gl/x?g_st=ic ']) {
    const link = parseMapsLink(url);
    assert.ok(link, url);
    assert.equal(link.short, true);
    assert.equal(link.lat, null);
    assert.ok(link.url.startsWith('https://'));
  }
});

test('rejects everything that is not a Google Maps link', () => {
  for (const url of [
    '',
    'not a url',
    'https://example.com/maps/place/x',
    'https://google.com.evil.example/maps',
    'https://www.google.com/search?q=gym',
    'https://goo.gl/abc',
    'javascript:alert(1)',
    'ftp://maps.google.com/x',
  ]) {
    assert.equal(parseMapsLink(url), null, url);
  }
});

test('resolveMapsLink follows a share link to its coordinates', async () => {
  const link = parseMapsLink('https://maps.app.goo.gl/AbCdEf123');
  assert.ok(link);
  const requested: string[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requested.push(String(input));
    assert.equal(init?.redirect, 'manual');
    return new Response(null, {
      status: 302,
      headers: { location: 'https://www.google.com/maps/place/X+Gym/data=!3d12.5!4d77.5' },
    });
  }) as typeof fetch;
  const resolved = await resolveMapsLink(link, fakeFetch);
  assert.deepEqual([resolved.lat, resolved.lng], [12.5, 77.5]);
  assert.equal(resolved.placeName, 'X Gym');
  assert.equal(resolved.url, link.url); // the pasted link is what gets stored
  assert.deepEqual(requested, ['https://maps.app.goo.gl/AbCdEf123']);
});

test('resolveMapsLink follows a share.google link through to the place name', async () => {
  const link = parseMapsLink('https://share.google/AbCdEf123');
  assert.ok(link);
  assert.equal(link.short, true);
  const requested: string[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requested.push(url);
    assert.equal(init?.method, 'GET');
    const location = url.startsWith('https://share.google/')
      ? 'https://www.google.com/share.google?q=AbCdEf123'
      : 'https://www.google.com/search?cs=1&kgmid=/g/11abc&q=Some+Gym+Koramangala&source=sh/x';
    return new Response(null, { status: 302, headers: { location } });
  }) as typeof fetch;
  const resolved = await resolveMapsLink(link, fakeFetch);
  assert.equal(resolved.placeName, 'Some Gym Koramangala');
  assert.equal(resolved.lat, null);
  assert.equal(resolved.url, 'https://share.google/AbCdEf123');
  assert.equal(requested.length, 2);
  // An ordinary search link is not a place link.
  assert.equal(parseMapsLink('https://www.google.com/search?q=gyms+near+me'), null);
});

test('resolveMapsLink never follows a redirect off Google Maps and survives failures', async () => {
  const link = parseMapsLink('https://maps.app.goo.gl/AbCdEf123');
  assert.ok(link);
  let calls = 0;
  const offsite = (async () => {
    calls++;
    return new Response(null, { status: 302, headers: { location: 'https://internal.example/admin' } });
  }) as typeof fetch;
  assert.equal((await resolveMapsLink(link, offsite)).lat, null);
  assert.equal(calls, 1);

  const failing = (async () => {
    throw new Error('network down');
  }) as typeof fetch;
  assert.equal((await resolveMapsLink(link, failing)).lat, null);
});
