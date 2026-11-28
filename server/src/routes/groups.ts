import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { HttpError, requireUser, type User } from '../http.js'
import type { Db } from '../db/index.js'
import { groups, invitations, memberships, users } from '../db/schema.js'

const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}, 'Invalid IANA time zone')

const email = z.string().trim().toLowerCase().pipe(z.email())
const role = z.enum(['admin', 'walker'])
const idParam = z.object({ groupId: z.uuid() })

export const groupRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  async function loadGroup(groupId: string) {
    const [group] = await db.select().from(groups).where(eq(groups.id, groupId))
    if (!group) throw new HttpError(404, 'Group not found')
    return group
  }

  async function membershipOf(user: User, groupId: string) {
    const [m] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, user.id), eq(memberships.groupId, groupId)))
    return m ?? null
  }

  // Any member (or an app admin) may view a group. Non-members get a 404 so
  // group existence isn't leaked.
  async function requireView(user: User, groupId: string) {
    const group = await loadGroup(groupId)
    const m = await membershipOf(user, groupId)
    if (!m && !user.isAppAdmin) throw new HttpError(404, 'Group not found')
    return { group, membership: m }
  }

  async function requireManage(user: User, groupId: string) {
    const ctx = await requireView(user, groupId)
    if (!user.isAppAdmin && ctx.membership?.role !== 'admin') {
      throw new HttpError(403, 'Group admin access required')
    }
    return ctx
  }

  async function adminCount(groupId: string) {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(memberships)
      .where(and(eq(memberships.groupId, groupId), eq(memberships.role, 'admin')))
    return row.n
  }

  app.get('/api/me', async (req) => {
    const user = requireUser(req)
    const mine = await db
      .select({ groupId: memberships.groupId, role: memberships.role, name: groups.name })
      .from(memberships)
      .innerJoin(groups, eq(groups.id, memberships.groupId))
      .where(eq(memberships.userId, user.id))
      .orderBy(asc(groups.name))
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        isAppAdmin: user.isAppAdmin,
        timezone: user.timezone,
      },
      memberships: mine,
    }
  })

  app.patch('/api/me', async (req) => {
    const user = requireUser(req)
    const body = z.object({ timezone: timezone.nullable() }).parse(req.body)
    await db.update(users).set({ timezone: body.timezone }).where(eq(users.id, user.id))
    return { ok: true }
  })

  app.get('/api/groups', async (req) => {
    const user = requireUser(req)
    if (user.isAppAdmin) return db.select().from(groups).orderBy(asc(groups.name))
    const ids = (
      await db.select({ id: memberships.groupId }).from(memberships).where(eq(memberships.userId, user.id))
    ).map((r) => r.id)
    if (ids.length === 0) return []
    return db.select().from(groups).where(inArray(groups.id, ids)).orderBy(asc(groups.name))
  })

  app.post('/api/groups', async (req, reply) => {
    const user = requireUser(req)
    if (!user.isAppAdmin) throw new HttpError(403, 'App admin access required')
    const body = z.object({ name: z.string().trim().min(1).max(100), timezone }).parse(req.body)
    const [group] = await db.insert(groups).values(body).returning()
    return reply.code(201).send(group)
  })

  app.get('/api/groups/:groupId', async (req) => {
    const user = requireUser(req)
    const { groupId } = idParam.parse(req.params)
    const { group, membership } = await requireView(user, groupId)
    return { ...group, role: membership?.role ?? null }
  })

  app.patch('/api/groups/:groupId', async (req) => {
    const user = requireUser(req)
    const { groupId } = idParam.parse(req.params)
    await requireManage(user, groupId)
    const body = z
      .object({
        name: z.string().trim().min(1).max(100),
        timezone,
        requireTradeApproval: z.boolean(),
      })
      .partial()
      .parse(req.body)
    if (Object.keys(body).length === 0) throw new HttpError(400, 'Nothing to update')
    const [group] = await db.update(groups).set(body).where(eq(groups.id, groupId)).returning()
    return group
  })

  app.get('/api/groups/:groupId/members', async (req) => {
    const user = requireUser(req)
    const { groupId } = idParam.parse(req.params)
    await requireView(user, groupId)
    return db
      .select({ userId: users.id, name: users.name, email: users.email, role: memberships.role })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.groupId, groupId))
      .orderBy(asc(users.name))
  })

  app.patch('/api/groups/:groupId/members/:userId', async (req) => {
    const user = requireUser(req)
    const { groupId, userId } = idParam.extend({ userId: z.uuid() }).parse(req.params)
    await requireManage(user, groupId)
    const body = z.object({ role }).parse(req.body)
    const [target] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.groupId, groupId)))
    if (!target) throw new HttpError(404, 'Member not found')
    if (target.role === 'admin' && body.role !== 'admin' && (await adminCount(groupId)) <= 1) {
      throw new HttpError(409, 'A group needs at least one admin')
    }
    await db
      .update(memberships)
      .set({ role: body.role })
      .where(and(eq(memberships.userId, userId), eq(memberships.groupId, groupId)))
    return { ok: true }
  })

  // Group admins (and app admins) can remove anyone; members can leave.
  app.delete('/api/groups/:groupId/members/:userId', async (req) => {
    const user = requireUser(req)
    const { groupId, userId } = idParam.extend({ userId: z.uuid() }).parse(req.params)
    if (userId === user.id) await requireView(user, groupId)
    else await requireManage(user, groupId)
    const [target] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.groupId, groupId)))
    if (!target) throw new HttpError(404, 'Member not found')
    if (target.role === 'admin' && (await adminCount(groupId)) <= 1) {
      throw new HttpError(409, 'A group needs at least one admin')
    }
    await db
      .delete(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.groupId, groupId)))
    return { ok: true }
  })

  app.get('/api/groups/:groupId/invitations', async (req) => {
    const user = requireUser(req)
    const { groupId } = idParam.parse(req.params)
    await requireManage(user, groupId)
    return db
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        createdAt: invitations.createdAt,
      })
      .from(invitations)
      .where(eq(invitations.groupId, groupId))
      .orderBy(asc(invitations.createdAt))
  })

  app.post('/api/groups/:groupId/invitations', async (req, reply) => {
    const user = requireUser(req)
    const { groupId } = idParam.parse(req.params)
    await requireManage(user, groupId)
    const body = z.object({ email, role }).parse(req.body)

    const [existing] = await db.select().from(users).where(eq(users.email, body.email))
    if (existing) {
      // Known users are added immediately; there's nothing to wait for.
      const [added] = await db
        .insert(memberships)
        .values({ userId: existing.id, groupId, role: body.role })
        .onConflictDoNothing()
        .returning()
      if (!added) throw new HttpError(409, 'User is already a member')
      return reply.code(201).send({ status: 'added', userId: existing.id })
    }

    const [invite] = await db
      .insert(invitations)
      .values({ email: body.email, groupId, role: body.role, invitedBy: user.id })
      .onConflictDoUpdate({
        target: [invitations.email, invitations.groupId],
        targetWhere: sql`${invitations.groupId} is not null`,
        set: { role: body.role, invitedBy: user.id },
      })
      .returning()
    return reply.code(201).send({ status: 'invited', id: invite.id })
  })

  app.delete('/api/groups/:groupId/invitations/:invitationId', async (req) => {
    const user = requireUser(req)
    const { groupId, invitationId } = idParam.extend({ invitationId: z.uuid() }).parse(req.params)
    await requireManage(user, groupId)
    const deleted = await db
      .delete(invitations)
      .where(and(eq(invitations.id, invitationId), eq(invitations.groupId, groupId)))
      .returning()
    if (deleted.length === 0) throw new HttpError(404, 'Invitation not found')
    return { ok: true }
  })
}
