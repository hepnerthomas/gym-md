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
  const url = databaseUrl();
  const client = postgres(url, {
    max: options.max ?? 10,
    onnotice: () => {},
    // A pooled address (Neon's "-pooler" hosts, PgBouncer) hands each query to any connection,
    // so statements prepared on one are not there on the next.
    prepare: !/-pooler\./.test(url),
  });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}

const globalForDb = globalThis as typeof globalThis & { __gymmdDb?: Db };

const onCloudflareWorkers = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

/**
 * The database for the current request. A long-running Node process shares one
 * pool (which also survives hot reloads in development). A Cloudflare Worker
 * may not reuse a connection that an earlier request opened, so there each
 * call gets its own small pool, which the runtime closes when the request ends.
 */
export function getDb(): Db {
  if (onCloudflareWorkers) return createDb({ max: 2 }).db;
  return (globalForDb.__gymmdDb ??= createDb().db);
}
