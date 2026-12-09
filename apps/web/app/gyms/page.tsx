import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { getDb, listCities, listGymSummaries } from '@gymmd/db';
import { getEquipment, isEquipmentId } from '@gymmd/taxonomy';
import { GymCard } from '@/components/gym-card';
import { FILTER_EQUIPMENT } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Gyms',
  description: 'Search gyms by name, city and the equipment they have.',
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

  const href = (nextHas: string[]): string => {
    const query = new URLSearchParams();
    if (q) query.set('q', q);
    if (city) query.set('city', city);
    if (nextHas.length > 0) query.set('has', nextHas.join(','));
    const text = query.toString();
    return text ? `/gyms?${text}` : '/gyms';
  };

  return (
    <main className="page">
      <h1 className="page-title">Gyms</h1>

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

      <div className="chips" role="group" aria-label="Must have">
        <span className="chips-label">Must have</span>
        {FILTER_EQUIPMENT.map((id) => {
          const on = has.includes(id);
          return (
            <Link
              key={id}
              href={href(on ? has.filter((x) => x !== id) : [...has, id])}
              className={on ? 'chip chip-on' : 'chip'}
              aria-pressed={on}
              role="button"
              scroll={false}
            >
              {getEquipment(id)?.name ?? id}
            </Link>
          );
        })}
      </div>

      <p className="result-count" aria-live="polite">
        {gyms.length} {gyms.length === 1 ? 'gym' : 'gyms'}
        {filtered && (
          <>
            {' '}
            match. <Link href="/gyms">Clear filters</Link>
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
