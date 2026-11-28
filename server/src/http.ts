import type { FastifyRequest } from 'fastify'
import type { users } from './db/schema.js'

export type User = typeof users.$inferSelect

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null
  }
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

export function requireUser(req: FastifyRequest): User {
  if (!req.user) throw new HttpError(401, 'Not logged in')
  return req.user
}
