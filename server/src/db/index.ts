import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import type { Config } from '../config.js'
import * as schema from './schema.js'

// Works with node-postgres in production and PGlite in tests.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

export const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url))

export function createDb(config: Config) {
  const pool = new Pool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
  })
  return { db: drizzle(pool, { schema }) as Db, pool }
}

export async function runMigrations(pool: Pool) {
  await migrate(drizzle(pool), { migrationsFolder })
}

export { schema }
