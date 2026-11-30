import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { buildApp } from '../src/app.js'
import { seedInitialAdmin, type OAuthProfile, type OAuthProvider } from '../src/auth.js'
import type { Config } from '../src/config.js'
import { migrationsFolder, schema, type Db } from '../src/db/index.js'

export const ADMIN_EMAIL = 'root@example.com'

// Tests start at Monday 2026-03-02 05:00 in America/Denver; DST starts Sunday 03-08.
export const START = new Date('2026-03-02T12:00:00Z')

export async function setup() {
  const clock = { now: START }
  const client = new PGlite()
  const db = drizzle(client, { schema }) as unknown as Db
  await migrate(drizzle(client), { migrationsFolder })
  await seedInitialAdmin(db, ADMIN_EMAIL)

  // The fake provider treats the authorization code as the profile's email.
  const oauth: OAuthProvider = {
    createAuthorization: () => ({
      url: new URL('https://accounts.example/auth'),
      state: 'state123',
      codeVerifier: 'verifier123',
    }),
    async exchange(code): Promise<OAuthProfile> {
      const [email, verified] = code.split('|')
      return { sub: `sub-${email}`, email, emailVerified: verified !== 'unverified', name: email.split('@')[0] }
    },
  }
  const config: Config = {
    BASE_URL: 'http://localhost:5173',
    SERVER_PORT: 0,
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret',
    INITIAL_ADMIN_EMAIL: ADMIN_EMAIL,
    DB_HOST: '',
    DB_PORT: 5432,
    DB_USER: '',
    DB_PASSWORD: '',
    DB_NAME: '',
  }
  const app = buildApp({ db, config, oauth, now: () => clock.now })

  async function login(code: string) {
    const start = await app.inject({ method: 'GET', url: '/api/auth/google' })
    const oauthCookie = start.cookies.find((c) => c.name === 'oauth')!
    const cb = await app.inject({
      method: 'GET',
      url: `/api/auth/google/callback?code=${encodeURIComponent(code)}&state=state123`,
      cookies: { oauth: oauthCookie.value },
    })
    const session = cb.cookies.find((c) => c.name === 'session')
    return { response: cb, cookies: session ? { session: session.value } : undefined }
  }

  // Logs in and returns an authenticated request helper.
  async function as(email: string) {
    const { cookies } = await login(email)
    if (!cookies) throw new Error(`login failed for ${email}`)
    return (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
      app.inject({ method, url, cookies, payload })
  }

  return { app, db, login, as, clock }
}
