import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { getDb, listCities, listGymSummaries } from '@gymmd/db';
import { getEquipment, isEquipmentId } from '@gymmd/taxonomy';
import { AiLinkButton } from '@/components/ai-link';
import { GymCard } from '@/components/gym-card';
import { requestOrigin } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Gyms',
  description: 'Every listed gym. Give the link to your AI and tell it what you need, or search by name and city.',
};

type Search = Promise<{ [key: string]: string | string[] | undefined }>;
const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';

export default async function GymsPage({ searchParams }: { searchParams: Search }) {
  await connection();
  const params = await searchParams;
  const q = first(params.q).trim().slice(0, 80);
  const city = first(params.city).trim().slice(0, 80);
  const has = [...new Set(first(params.has).split(',').filter(isEquipmentId))].slice(0, 12);

  const db = getDb();
  const [gyms, cities] = await Promise.all([listGymSummaries(db, { q, city, has }), listCities(db)]);
  const filtered = q !== '' || city !== '' || has.length > 0;
  const total = cities.reduce((sum, row) => sum + row.gyms, 0);

  // What the button copies: a sentence for an assistant, pointing at the guide written for it.
  const site = await requestOrigin();
  const ask =
    `Use the gym directory at ${site}/llms.txt to find me a gym${city ? ` in ${city}` : ''}. ` +
    (city ? `The gyms there are listed at ${site}/gyms.md?city=${encodeURIComponent(city)} . ` : '') +
    'Here is what I need: ';

  return (
    <main className="page">
      <h1 className="page-title">Gyms</h1>

      <section className="ai-ask" aria-labelledby="ai-ask-heading">
        <h2 id="ai-ask-heading">Let your AI find it</h2>
        <p>
          Press Copy for AI, paste into Claude or ChatGPT, and say what you need: “a gym near Koramangala with a hack
          squat and a sauna”. It reads every gym&apos;s equipment and picks the ones that fit.
        </p>
        <p className="actions">
          <AiLinkButton text={ask} />
        </p>
        <p className="ai-ask-link">{site}/llms.txt</p>
      </section>

      <form className="search" action="/gyms" method="get" role="search">
        <label className="field">
          <span>Name or area</span>
          <input type="search" name="q" defaultValue={q} placeholder="Indiranagar" autoComplete="off" />
        </label>
        <label className="field">
          <span>City</span>
          <select name="city" defaultValue={city}>
            <option value="">All cities</option>
            {cities.map((row) => (
              <option key={row.city} value={row.city}>
                {row.city} ({row.gyms})
              </option>
            ))}
          </select>
        </label>
        {has.length > 0 && <input type="hidden" name="has" value={has.join(',')} />}
        <button className="button" type="submit">
          Search
        </button>
      </form>

      <p className="result-count" aria-live="polite">
        {!filtered && total > gyms.length ? `Showing ${gyms.length} of ${total} gyms. Choose a city to see all of its gyms.` : `${gyms.length} ${gyms.length === 1 ? 'gym' : 'gyms'}`}
        {filtered && (
          <>
            {' '}
            match{has.length > 0 && `, with ${has.map((id) => getEquipment(id)?.name ?? id).join(', ')}`}.{' '}
            <Link href="/gyms">Show all gyms</Link>
          </>
        )}
      </p>

      {gyms.length > 0 ? (
        <ul className="gym-list">
          {gyms.map((gym) => (
            <GymCard key={gym.slug} gym={gym} />
          ))}
        </ul>
      ) : (
        <div className="empty">
          <p>{filtered ? 'No gym matches that search.' : 'No gyms are listed yet.'}</p>
          <p>
            <Link className="button" href="/add">
              Add your gym
            </Link>
          </p>
        </div>
      )}
    </main>
  );
}
