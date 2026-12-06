/** Applies every pending migration in packages/db/migrations. Usage: pnpm db:migrate */
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb } from './client.ts';

const { db, close } = createDb({ max: 1 });
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) });
  console.log('Migrations applied.');
} finally {
  await close();
}
