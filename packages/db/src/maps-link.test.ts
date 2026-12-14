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

test("reads Google's number for the place from every way a link writes it", () => {
  // The Maps app's share sheet: the name in q=, the place in ftid=.
  const shared = parseMapsLink(
    'https://maps.google.com?q=19,%20Cult%20Gym%20Koramangala%204th%20Block,%20Bengaluru%20560047&ftid=0x3bae1485028d01b5:0xe04334fc8cc89f3b&entry=gps&g_st=ic',
  );
  assert.equal(shared?.cid, '16159818147233832763');
  assert.equal(shared?.placeName, '19, Cult Gym Koramangala 4th Block, Bengaluru 560047');
  assert.equal(shared?.lat, null);

  // A browser's address bar: the same pair inside the path's data field.
  const full = parseMapsLink(
    'https://www.google.com/maps/place/Aurum+Fitness/@12.93,77.63,17z/data=!4m6!3m5!1s0x3bae15035e0d424f:0xe70233c9a9f95cab!8m2!3d12.9332342!4d77.6311246',
  );
  assert.equal(full?.cid, '16645924113947909291');
  assert.equal(full?.placeName, 'Aurum Fitness');

  assert.equal(parseMapsLink('https://maps.google.com/?cid=16645924113947909291')?.cid, '16645924113947909291');
  assert.equal(parseMapsLink('https://www.google.com/maps/place/Some+Gym/@12.9,77.6,17z')?.cid, null);
  assert.equal(parseMapsLink('https://maps.google.com/?q=12.93,77.63')?.placeName, null, 'coordinates are not a name');
  assert.equal(parseMapsLink('https://maps.app.goo.gl/abc')?.cid, null, 'a share link says nothing until it is followed');
});

test('resolveMapsLink carries the place number over from where a share link leads', async () => {
  const link = parseMapsLink('https://maps.app.goo.gl/abc123');
  assert.ok(link);
  const redirecting = (async () =>
    new Response(null, {
      status: 302,
      headers: {
        location:
          'https://www.google.com/maps/place/Aurum+Fitness/@12.93,77.63,17z/data=!4m6!3m5!1s0x3bae15035e0d424f:0xe70233c9a9f95cab!8m2!3d12.9332342!4d77.6311246',
      },
    })) as typeof fetch;
  const resolved = await resolveMapsLink(link, redirecting);
  assert.deepEqual([resolved.cid, resolved.placeName, resolved.lat], ['16645924113947909291', 'Aurum Fitness', 12.9332342]);
});

test('gym addresses keep letters that carry no strippable accent', async () => {
  const { gymSlug } = await import('./rules.ts');
  assert.equal(gymSlug('Da Nang', 'Đức Gym & Fitness'), 'da-nang-duc-gym-fitness');
  assert.equal(gymSlug('Hà Nội', 'Phòng tập Thể Hình'), 'ha-noi-phong-tap-the-hinh');
  assert.equal(gymSlug('', 'ฟิตเนส'), '', 'a name with no Latin letters gives nothing to build on');
});
