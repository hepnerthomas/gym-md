/**
 * Runs the website reader against real gyms, for checking by hand.
 *
 *   node eval/website-live.ts "PureGym London Waterloo" "Anytime Fitness Koramangala Bangalore"
 *
 * Needs GOOGLE_MAPS_API_KEY. With ANTHROPIC_API_KEY as well it also asks the
 * model what the pages say; without it, it stops after showing which pages
 * were fetched and what ties them to the branch. Prints to the terminal and
 * stores nothing.
 */
import {
  WebsiteError,
  anthropicCreateMessage,
  branchEvidence,
  branchImages,
  confirmBranch,
  extractFromWebsite,
  fetchWebsiteImages,
  placeBranch,
  readGymWebsite,
  systemResolveHost,
} from '../packages/extract/src/index.ts';
import { parseMapsLink, resolveMapsLink } from '../packages/db/src/maps-link.ts';

const queries = process.argv.slice(2);
if (queries.length === 0) {
  console.error('Give one or more gyms to look up, each in quotes, or the word "fixtures".');
  process.exit(1);
}

/**
 * Made-up pages for the cases real sites rarely serve on demand: a chain's
 * front door, another branch's page, and a single-site gym. `node
 * eval/website-live.ts fixtures` shows how the model and the branch check
 * judge each. Needs ANTHROPIC_API_KEY only.
 */
if (queries[0] === 'fixtures') {
  const branch = {
    placeId: 'FIXTURE',
    exact: null,
    city: 'Bengaluru',
    photoNames: [],
    name: 'Ironhouse Gym Koramangala',
    address: '13, 80 Feet Rd, 4th Block, Koramangala, Bengaluru, Karnataka 560034, India',
    websiteUrl: 'https://ironhouse.example.org/',
    postalCode: '560034',
    areas: ['Koramangala'],
    streets: ['80 Feet Road', '80 Feet Rd'],
    phoneDigits: '08147475647',
  };
  const cases: Record<string, { url: string; text: string }[]> = {
    'chain front door (expect whole_chain, nothing kept)': [
      {
        url: 'https://ironhouse.example.org/',
        text: 'Ironhouse Gyms. 42 clubs across India. Every Ironhouse club has squat racks, a sauna, a 25 m pool and Olympic lifting platforms. Find your nearest club: Indiranagar, Koramangala, HSR Layout, Whitefield, Andheri, Bandra. Call 1800 123 456.',
      },
    ],
    'another branch (expect other_location, nothing kept)': [
      {
        url: 'https://ironhouse.example.org/gyms/indiranagar',
        text: 'Ironhouse Indiranagar. 100 Feet Road, Indiranagar, Bengaluru 560038. Phone 080 4000 1234. This club has 6 squat racks, 2 deadlift platforms, a sauna and a sled track.',
      },
    ],
    'this branch on a chain site (expect this_location, items from the branch page only)': [
      {
        url: 'https://ironhouse.example.org/gyms/koramangala',
        text: 'Ironhouse Koramangala. 13, 80 Feet Road, 4th Block, Koramangala, Bengaluru 560034. Phone 081474 75647. At this club: 4 squat racks, a hack squat machine, dumbbells up to 50 kg, 2 leg press machines, a sled track and showers. State-of-the-art cardio zone.',
      },
      {
        url: 'https://ironhouse.example.org/equipment',
        text: 'Ironhouse equipment. Across our 42 clubs you will find swimming pools, saunas, boxing rings and climbing walls.',
      },
    ],
    'single-site gym, address only in the footer (expect this_location, items kept)': [
      {
        url: 'https://ironhouse.example.org/',
        text: 'Ironhouse Gym. The strongest gym in Bengaluru. We have 3 power racks, a monolift, a belt squat, kettlebells from 4 to 48 kg and a reverse hyper. Yoga on Sundays. Visit us: 13, 80 Feet Rd, Koramangala 560034.',
      },
    ],
    'no address anywhere (expect unclear after the check, nothing kept)': [
      {
        url: 'https://ironhouse.example.org/',
        text: 'Welcome to Ironhouse Gym, your neighbourhood gym. We have 3 power racks, a sauna and a smoothie bar. Open 6 am to 10 pm.',
      },
    ],
  };
  for (const [label, pages] of Object.entries(cases)) {
    const reading = confirmBranch(await extractFromWebsite(pages, branch, { create: anthropicCreateMessage() }), pages, branch);
    console.log(`\n=== ${label}`);
    console.log(`scope:    ${reading.scope}${reading.problem ? ` (${reading.problem})` : ''} | matched: ${reading.matched.join(', ') || '(nothing)'}`);
    console.log(`evidence: ${reading.evidence}`);
    console.log(`items:    ${reading.items.map((item) => `${item.equipmentId}${item.countStated ? ` x${item.count}` : ''} (${item.confidence.toFixed(2)})`).join(', ') || '(none)'}`);
    console.log(`cost:     $${reading.usage.costUsd}`);
  }
  process.exit(0);
}

/** Behind an outbound proxy there may be no DNS at all; the proxy resolves names itself. */
const resolveHost = async (hostname: string): Promise<string[]> => {
  try {
    return await systemResolveHost(hostname);
  } catch (error) {
    if (!process.env.HTTPS_PROXY) throw error;
    return ['93.184.216.34'];
  }
};

for (const query of queries) {
  console.log(`\n=== ${query.slice(0, 110)}`);
  // A Google Maps link is handled the way the Add form handles it; anything else is searched as typed.
  const parsed = /^https?:\/\//i.test(query) ? parseMapsLink(query) : null;
  const link = parsed ? await resolveMapsLink(parsed) : null;
  if (/^https?:\/\//i.test(query)) {
    if (!link) {
      console.log('Not a Google Maps link.');
      continue;
    }
    console.log(`link:     name "${link.placeName ?? ''}" | point ${link.lat ?? '-'},${link.lng ?? '-'} | place number ${link.cid ?? '(none)'}`);
    if (!link.placeName) {
      console.log('The link carries no name; the form would use the typed gym name and city.');
      continue;
    }
  }
  const branch = await placeBranch(
    link
      ? { text: link.placeName ?? '', near: link.lat !== null && link.lng !== null ? { lat: link.lat, lng: link.lng } : null, cid: link.cid }
      : { text: query },
    process.env.GOOGLE_MAPS_API_KEY ?? '',
  );
  if (!branch) {
    console.log('Google Maps has no match.');
    continue;
  }
  console.log(`place:    ${branch.name} | ${branch.address}`);
  console.log(`exact:    ${branch.exact === null ? 'not checked (the link carries no place number)' : branch.exact ? 'yes, this is the place the link points at' : 'NO: the search did not return the place in the link'}`);
  if (branch.exact === false) continue;
  console.log(`website:  ${branch.websiteUrl ?? '(none listed)'}`);
  if (!branch.websiteUrl) continue;

  let pages;
  try {
    pages = await readGymWebsite(branch.websiteUrl, branch, { fetchImpl: fetch, resolveHost });
  } catch (error) {
    console.log(`not read: ${error instanceof WebsiteError ? `${error.problem}: ${error.message}` : String(error)}`);
    continue;
  }
  for (const page of pages) console.log(`page:     ${page.url} (${page.text.length} characters)`);
  console.log(`matched:  ${branchEvidence(pages, branch).join(', ') || '(nothing ties these pages to the branch)'}`);
  const onPages = pages.flatMap((page) => page.images ?? []).length;
  const candidates = branchImages(pages, branch);
  const pictures = await fetchWebsiteImages(pages, branch, { fetchImpl: fetch, resolveHost }, 6);
  console.log(`pictures: ${onPages} on the pages, ${candidates.length} tied to this branch (${[...new Set(candidates.map((address) => new URL(address).hostname))].join(', ') || '-'}); ${pictures.length} downloaded`);
  if (process.env.SHOW_IMAGES) console.log(candidates.slice(0, Number(process.env.SHOW_IMAGES)).join('\n'));
  if (process.env.SHOW_TEXT) console.log(pages.map((page) => page.text.slice(0, Number(process.env.SHOW_TEXT))).join('\n---\n'));

  if (!process.env.ANTHROPIC_API_KEY) continue;
  const reading = confirmBranch(await extractFromWebsite(pages, branch, { create: anthropicCreateMessage() }), pages, branch);
  console.log(`scope:    ${reading.scope}${reading.problem ? ` (${reading.problem})` : ''}`);
  console.log(`evidence: ${reading.evidence}`);
  for (const item of reading.items) {
    console.log(`  ${item.confidence.toFixed(2)}  ${item.equipmentId}${item.countStated ? ` x${item.count}` : ''}  — ${item.reason}`);
  }
  if (reading.unknownItems.length > 0) console.log(`unknown:  ${reading.unknownItems.join('; ')}`);
  console.log(`cost:     $${reading.usage.costUsd} (${reading.usage.tokensIn} in, ${reading.usage.tokensOut} out, ${reading.usage.model})`);
}
