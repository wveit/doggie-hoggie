import { buildApp } from './app.js'
import { googleProvider, seedInitialAdmin } from './auth.js'
import { loadConfig } from './config.js'
import { createDb, runMigrations } from './db/index.js'

const config = loadConfig()
await runMigrations(config.DATABASE_URL)
const { db } = createDb(config.DATABASE_URL)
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

await app.listen({ port: config.PORT, host: '0.0.0.0' })
console.log(`doggie-hoggie listening on :${config.PORT}`)
