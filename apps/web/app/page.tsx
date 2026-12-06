import Link from 'next/link';
import { CATEGORY_LABELS, equipment, equipmentByCategory } from '@gymmd/taxonomy';

export default function HomePage() {
  const groups = [...equipmentByCategory()];
  return (
    <main className="page">
      <h1>GymMD</h1>
      <p className="lead">
        Every gym&apos;s equipment as a machine-readable inventory, so Claude can find you a gym and
        plan around what is actually there.
      </p>
      <p>
        <Link href="/gyms">Browse gyms</Link>
      </p>

      <section aria-labelledby="taxonomy-heading">
        <h2 id="taxonomy-heading">{equipment.length} kinds of equipment tracked</h2>
        <ul className="stats">
          {groups.map(([category, items]) => (
            <li key={category}>
              <span>{CATEGORY_LABELS[category]}</span>
              <strong>{items.length}</strong>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
