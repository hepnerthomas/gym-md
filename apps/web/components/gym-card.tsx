import Link from 'next/link';
import type { GymSummary } from '@gymmd/db';
import { FRESHNESS_LABELS, VERIFICATION_LABELS } from '@/lib/site';

export function GymCard({ gym }: { gym: GymSummary }) {
  return (
    <li className="gym-card">
      <Link href={`/gyms/${gym.slug}`} className="gym-card-link">
        <span className="gym-card-file">{gym.slug}.md</span>
        <span className="gym-card-name">{gym.name}</span>
        <span className="gym-card-address">{[gym.address, gym.city].filter(Boolean).join(', ')}</span>
        <span className="tags">
          <span className={`tag tag-${gym.verification}`}>{VERIFICATION_LABELS[gym.verification]}</span>
          <span className={`tag tag-${gym.freshness}`}>{FRESHNESS_LABELS[gym.freshness]}</span>
          <span className="tag tag-plain">{gym.itemCount} items</span>
        </span>
      </Link>
    </li>
  );
}
