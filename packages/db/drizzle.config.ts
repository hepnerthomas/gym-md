import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
  // Only commands that connect (migrate, push, studio) read this; `generate` does not.
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://gymmd:gymmd@localhost:5432/gymmd',
  },
  // Keep PostGIS's own tables (spatial_ref_sys and friends) out of schema diffs.
  extensionsFilters: ['postgis'],
});
