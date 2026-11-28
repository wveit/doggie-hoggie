import { drizzle } from 'drizzle-orm/node-postgres'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import * as schema from './schema.js'

// Works with node-postgres in production and PGlite in tests.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

export const migrationsFolder = new URL('../../drizzle', import.meta.url).pathname

export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString })
  return { db: drizzle(pool, { schema }) as Db, close: () => pool.end(), pool }
}

export async function runMigrations(connectionString: string) {
  const pool = new Pool({ connectionString })
  try {
    await migrate(drizzle(pool, { schema }), { migrationsFolder })
  } finally {
    await pool.end()
  }
}

export { schema }
