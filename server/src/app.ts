import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import { ZodError } from 'zod'
import {
  createSession,
  deleteSession,
  findSessionUser,
  resolveLogin,
  type OAuthProvider,
} from './auth.js'
import type { Config } from './config.js'
import type { Db } from './db/index.js'
import { HttpError, type User } from './http.js'
import { groupRoutes } from './routes/groups.js'
import { scheduleRoutes } from './routes/schedule.js'

export interface AppDeps {
  db: Db
  config: Config
  oauth: OAuthProvider
  // Injectable clock, for tests.
  now?: () => Date
}

// The built web app, served when present (production builds and Docker).
const WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url))

const SESSION_COOKIE = 'session'
const OAUTH_COOKIE = 'oauth'

export function buildApp({ db, config, oauth, now = () => new Date() }: AppDeps) {
  const app = Fastify({ logger: false })
  const secure = config.BASE_URL.startsWith('https:')
  app.register(cookie)
  app.decorateRequest('user', null)

  app.addHook('onRequest', async (req) => {
    const token = req.cookies[SESSION_COOKIE]
    req.user = token ? await findSessionUser(db, token) : null
  })

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'Invalid request', issues: err.issues })
    }
    if (err instanceof HttpError || (err.statusCode && err.statusCode < 500)) {
      return reply.code(err.statusCode ?? 400).send({ error: err.message })
    }
    app.log.error(err)
    return reply.code(500).send({ error: 'Internal server error' })
  })

  const setSession = (reply: FastifyReply, token: string, expires: Date) =>
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      expires,
    })

  app.get('/api/auth/google', async (_req, reply) => {
    const { url, state, codeVerifier } = oauth.createAuthorization()
    reply.setCookie(OAUTH_COOKIE, JSON.stringify({ state, codeVerifier }), {
      path: '/api/auth',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: 600,
    })
    return reply.redirect(url.toString())
  })

  app.get('/api/auth/google/callback', async (req, reply) => {
    const { code, state } = req.query as { code?: string; state?: string }
    const saved = req.cookies[OAUTH_COOKIE]
    reply.clearCookie(OAUTH_COOKIE, { path: '/api/auth' })
    if (!code || !state || !saved) return reply.redirect('/?error=login_failed')

    let stored: { state: string; codeVerifier: string }
    try {
      stored = JSON.parse(saved)
    } catch {
      return reply.redirect('/?error=login_failed')
    }
    if (stored.state !== state) return reply.redirect('/?error=login_failed')

    let user: User | null
    try {
      const profile = await oauth.exchange(code, stored.codeVerifier)
      user = await resolveLogin(db, profile)
    } catch {
      return reply.redirect('/?error=login_failed')
    }
    if (!user) return reply.redirect('/?error=not_invited')

    const session = await createSession(db, user.id)
    setSession(reply, session.token, session.expiresAt)
    return reply.redirect('/')
  })

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    if (token) await deleteSession(db, token)
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return { ok: true }
  })

  app.register(groupRoutes, { db, now })
  app.register(scheduleRoutes, { db, now })

  if (existsSync(WEB_DIST)) {
    app.register(fastifyStatic, { root: WEB_DIST })
    app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' })
      return reply.sendFile('index.html')
    })
  }

  return app
}
