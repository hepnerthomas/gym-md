import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getDb, getGymRecord } from '@gymmd/db';
import { photoReading } from '@/lib/photo-reading';
import { AddGymForm, type Ticked } from './add-form';

export const metadata: Metadata = {
  title: 'Add your gym',
  description: 'Paste a gym’s Google Maps link and publish its equipment file.',
};

type Search = Promise<{ [key: string]: string | string[] | undefined }>;

export default async function AddPage({ searchParams }: { searchParams: Search }) {
  await connection();
  const raw = (await searchParams).gym;
  const slug = Array.isArray(raw) ? raw[0] : raw;

  const reading = photoReading();
  if (!slug) {
    return (
      <main className="page">
        <h1 className="page-title">Add your gym</h1>
        <p className="lead">
          {reading.auto
            ? 'Paste the gym’s Google Maps link and publish. Its name, its website and its photos are read for you.'
            : 'Takes about two minutes. Paste the gym’s Google Maps link, tick what it has, and its file is live.'}
        </p>
        <AddGymForm key="new" initial={{}} initialPeakTimes="" photoReading={reading} />
      </main>
    );
  }

  const record = await getGymRecord(getDb(), slug);
  if (!record) notFound();

  const initial: Record<string, Ticked> = {};
  for (const item of record.equipment) {
    initial[item.equipmentId] = { count: item.count, attributes: item.attributes };
  }

  return (
    <main className="page">
      <h1 className="page-title">Update {record.gym.name}</h1>
      <p className="lead">
        This is the gym&apos;s current list. Tick what is new, untick what is gone, fix any counts, then publish.
      </p>
      <AddGymForm
        key={record.gym.slug}
        gym={{ slug: record.gym.slug, name: record.gym.name, city: record.gym.city, address: record.gym.address }}
        initial={initial}
        initialPeakTimes={record.gym.peakTimes ?? ''}
        photoReading={reading}
      />
    </main>
  );
}
