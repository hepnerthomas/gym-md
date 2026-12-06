import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.ts';

export type Db = PostgresJsDatabase<typeof schema>;

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env in the repo root.');
  }
  return url;
}

/** Opens a new connection pool. Scripts use this and call `close` when done. */
export function createDb(options: { max?: number } = {}): { db: Db; close: () => Promise<void> } {
  const client = postgres(databaseUrl(), { max: options.max ?? 10, onnotice: () => {} });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}

const globalForDb = globalThis as typeof globalThis & { __gymmdDb?: Db };

/** The shared pool for long-running processes. Survives hot reloads in development. */
export function getDb(): Db {
  return (globalForDb.__gymmdDb ??= createDb().db);
}
