/**
 * Inserts the 3 fictional gyms from seed-data.ts, each with one confirmed
 * submission and its merged inventory. Safe to re-run: it replaces the seed
 * gyms and touches nothing else. Usage: pnpm db:seed
 */
import { inArray } from 'drizzle-orm';
import { createDb } from './client.ts';
import { freshnessFor, gymSlug } from './rules.ts';
import { gymEquipment, gyms, submissionItems, submissions } from './schema.ts';
import { seedGyms } from './seed-data.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const { db, close } = createDb({ max: 1 });

try {
  const now = new Date();
  await db.transaction(async (tx) => {
    const slugs = seedGyms.map((g) => gymSlug(g.city, g.name));
    await tx.delete(gyms).where(inArray(gyms.slug, slugs));

    for (const seed of seedGyms) {
      const confirmedAt = new Date(now.getTime() - seed.verifiedDaysAgo * DAY_MS);
      const bootstrap = seed.source === 'maps_bootstrap';

      const [gym] = await tx
        .insert(gyms)
        .values({
          slug: gymSlug(seed.city, seed.name),
          name: seed.name,
          address: seed.address,
          lat: seed.lat,
          lng: seed.lng,
          city: seed.city,
          hoursJson: seed.hours,
          freshness: freshnessFor(confirmedAt, now),
          verification: seed.verification,
          createdAt: confirmedAt,
        })
        .returning({ id: gyms.id, slug: gyms.slug });
      if (!gym) throw new Error(`insert returned no row for ${seed.name}`);

      const [submission] = await tx
        .insert(submissions)
        .values({
          gymId: gym.id,
          contributorEmail: seed.contributorEmail,
          status: 'confirmed',
          source: seed.source,
          notes: seed.notes,
          hoursJson: seed.hours,
          createdAt: confirmedAt,
          confirmedAt,
        })
        .returning({ id: submissions.id });
      if (!submission) throw new Error(`insert returned no submission for ${seed.name}`);

      const items = seed.items.map((item) => ({
        equipmentId: item.equipmentId,
        count: item.count ?? 1,
        countUnknown: bootstrap,
        attributesJson: item.attributes ?? {},
        confidence: item.confidence,
      }));

      await tx.insert(submissionItems).values(
        items.map((item) => ({
          ...item,
          submissionId: submission.id,
          source: bootstrap ? ('model' as const) : ('user_edited' as const),
        })),
      );
      await tx.insert(gymEquipment).values(
        items.map((item) => ({
          ...item,
          gymId: gym.id,
          lastVerified: confirmedAt,
          verification: seed.verification,
        })),
      );

      console.log(`Seeded ${gym.slug}: ${items.length} items, ${seed.verification}`);
    }
  });
} finally {
  await close();
}
