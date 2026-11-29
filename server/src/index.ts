import { buildApp } from './app.js'
import { googleProvider, seedInitialAdmin } from './auth.js'
import { loadConfig } from './config.js'
import { createDb, runMigrations } from './db/index.js'

let config
try {
  config = loadConfig()
} catch (err) {
  console.error((err as Error).message)
  process.exit(1)
}

const { db, pool } = createDb(config)
try {
  await pool.query('select 1')
} catch (err) {
  const e = err as Error & { code?: string }
  const { DB_HOST, DB_PORT, DB_USER, DB_NAME } = config
  console.error(
    `Can't connect to Postgres at ${DB_HOST}:${DB_PORT} (user ${DB_USER}, database ${DB_NAME}): ` +
      (e.message || e.code || String(err)),
  )
  process.exit(1)
}
await runMigrations(pool)
await seedInitialAdmin(db, config.INITIAL_ADMIN_EMAIL)

const app = buildApp({
  db,
  config,
  oauth: googleProvider({
    clientId: config.GOOGLE_CLIENT_ID,
    clientSecret: config.GOOGLE_CLIENT_SECRET,
    redirectUri: `${config.BASE_URL}/api/auth/google/callback`,
  }),
})

await app.listen({ port: config.SERVER_PORT, host: '0.0.0.0' })
console.log(`doggie-hoggie listening on :${config.SERVER_PORT}`)
