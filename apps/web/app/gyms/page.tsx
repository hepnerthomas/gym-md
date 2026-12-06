import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getDb, listGymSummaries, type Freshness, type Verification } from '@gymmd/db';

export const metadata: Metadata = { title: 'Gyms' };

const VERIFICATION_LABELS: Record<Verification, string> = {
  owner_verified: 'Owner verified',
  member_verified: 'Member verified',
  unverified: 'From public photos, unverified',
};

const FRESHNESS_LABELS: Record<Freshness, string> = {
  fresh: 'Fresh',
  aging: 'Aging',
  stale: 'Stale',
};

export default async function GymsPage() {
  await connection(); // read the database on each request, not at build time
  const gyms = await listGymSummaries(getDb());

  return (
    <main className="page">
      <h1>Gyms</h1>
      <p className="lead">
        {gyms.length} {gyms.length === 1 ? 'gym' : 'gyms'} with an equipment inventory.
      </p>

      {gyms.length === 0 ? (
        <p className="empty">
          No gyms yet. Run <code>pnpm db:seed</code> to add three sample gyms.
        </p>
      ) : (
        <ul className="cards">
          {gyms.map((gym) => (
            <li key={gym.slug} className="card">
              <h2>{gym.name}</h2>
              <p className="muted">{gym.address}</p>
              <p className="badges">
                <span className={`badge badge-${gym.verification}`}>
                  {VERIFICATION_LABELS[gym.verification]}
                </span>
                <span className={`badge badge-${gym.freshness}`}>{FRESHNESS_LABELS[gym.freshness]}</span>
                <span className="muted">{gym.itemCount} items</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
