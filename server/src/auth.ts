import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt } from 'drizzle-orm'
import * as arctic from 'arctic'
import type { Db } from './db/index.js'
import { invitations, memberships, sessions, users } from './db/schema.js'

export interface OAuthProfile {
  sub: string
  email: string
  emailVerified: boolean
  name: string
}

// Abstracted so tests can substitute a fake provider.
export interface OAuthProvider {
  createAuthorization(): { url: URL; state: string; codeVerifier: string }
  exchange(code: string, codeVerifier: string): Promise<OAuthProfile>
}

export function googleProvider(opts: {
  clientId: string
  clientSecret: string
  redirectUri: string
}): OAuthProvider {
  const google = new arctic.Google(opts.clientId, opts.clientSecret, opts.redirectUri)
  return {
    createAuthorization() {
      const state = arctic.generateState()
      const codeVerifier = arctic.generateCodeVerifier()
      const url = google.createAuthorizationURL(state, codeVerifier, ['openid', 'profile', 'email'])
      return { url, state, codeVerifier }
    },
    async exchange(code, codeVerifier) {
      const tokens = await google.validateAuthorizationCode(code, codeVerifier)
      const claims = arctic.decodeIdToken(tokens.idToken()) as Record<string, unknown>
      return {
        sub: String(claims.sub),
        email: String(claims.email ?? ''),
        emailVerified: claims.email_verified === true,
        name: String(claims.name ?? claims.email ?? ''),
      }
    },
  }
}

const SESSION_DAYS = 30

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export async function createSession(db: Db, userId: string) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000)
  await db.insert(sessions).values({ id: hashToken(token), userId, expiresAt })
  return { token, expiresAt }
}

export async function findSessionUser(db: Db, token: string) {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, hashToken(token)), gt(sessions.expiresAt, new Date())))
  return row?.user ?? null
}

export async function deleteSession(db: Db, token: string) {
  await db.delete(sessions).where(eq(sessions.id, hashToken(token)))
}

// Ensures the configured first app admin can log in on a fresh install.
export async function seedInitialAdmin(db: Db, email: string) {
  const [existing] = await db.select().from(users).where(eq(users.email, email))
  if (existing) return
  await db
    .insert(invitations)
    .values({ email, groupId: null, role: null })
    .onConflictDoNothing()
}

// Returns null when the person was never invited.
export async function resolveLogin(db: Db, profile: OAuthProfile) {
  if (!profile.emailVerified || !profile.email) return null
  const email = profile.email.toLowerCase()

  return db.transaction(async (tx) => {
    const [bySub] = await tx.select().from(users).where(eq(users.googleSub, profile.sub))
    const [byEmail] = bySub ? [bySub] : await tx.select().from(users).where(eq(users.email, email))
    let user = bySub ?? byEmail

    const pending = await tx.select().from(invitations).where(eq(invitations.email, email))
    if (!user && pending.length === 0) return null

    if (!user) {
      ;[user] = await tx
        .insert(users)
        .values({ email, name: profile.name, googleSub: profile.sub })
        .returning()
    } else if (!user.googleSub) {
      ;[user] = await tx
        .update(users)
        .set({ googleSub: profile.sub })
        .where(eq(users.id, user.id))
        .returning()
    }

    for (const inv of pending) {
      if (inv.groupId === null) {
        await tx.update(users).set({ isAppAdmin: true }).where(eq(users.id, user.id))
        user = { ...user, isAppAdmin: true }
      } else if (inv.role) {
        await tx
          .insert(memberships)
          .values({ userId: user.id, groupId: inv.groupId, role: inv.role })
          .onConflictDoNothing()
      }
      await tx.delete(invitations).where(eq(invitations.id, inv.id))
    }
    return user
  })
}
