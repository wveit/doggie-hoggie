import { and, asc, eq, gte, lte, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { access } from '../access.js'
import type { Db } from '../db/index.js'
import { occurrences, slots, users } from '../db/schema.js'
import { HttpError, requireUser } from '../http.js'
import {
  daysBetween,
  ensureOccurrences,
  localDateOf,
  nextOccurrenceDate,
  resetUpcoming,
  rotationAssignee,
  type Slot,
} from '../schedule.js'

const MAX_RANGE_DAYS = 62

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM')
const weekday = z.number().int().min(1).max(7)
const kind = z.enum(['walk', 'feed'])
const groupParam = z.object({ groupId: z.uuid() })
const slotParam = groupParam.extend({ slotId: z.uuid() })
const occurrenceParam = groupParam.extend({ occurrenceId: z.uuid() })

const slotFields = z.object({
  kind,
  label: z.string().trim().max(100),
  startTime: time,
  endTime: time,
  // Walkers in turn order; the first takes the next occurrence.
  rotation: z.array(z.uuid()).max(20),
})
const newSlot = slotFields.extend({
  label: slotFields.shape.label.default(''),
  rotation: slotFields.shape.rotation.default([]),
  weekdays: z.array(weekday).min(1).max(7),
})
const slotChanges = slotFields.extend({ weekday }).partial()

const checkWindow = (s: { startTime: string; endTime: string }) => {
  if (s.endTime <= s.startTime) throw new HttpError(400, 'End time must be after start time')
}

export const scheduleRoutes: FastifyPluginAsync<{ db: Db; now: () => Date }> = async (app, { db, now }) => {
  const { requireView, requireManage, requireMemberId } = access(db)

  async function requireMembers(userIds: string[], groupId: string) {
    for (const id of new Set(userIds)) await requireMemberId(id, groupId)
  }

  function slotView(slot: Slot, zone: string) {
    const nextDate = nextOccurrenceDate(slot, zone, now())
    return {
      id: slot.id,
      kind: slot.kind,
      label: slot.label,
      weekday: slot.weekday,
      startTime: slot.startTime,
      endTime: slot.endTime,
      rotation: slot.rotation,
      next: { date: nextDate, assigneeId: rotationAssignee(slot, nextDate) },
    }
  }

  const assignee = alias(users, 'assignee')
  const doneByUser = alias(users, 'done_by_user')

  async function listOccurrences(where: SQL | undefined) {
    const rows = await db
      .select({
        o: occurrences,
        assigneeName: assignee.name,
        doneByName: doneByUser.name,
      })
      .from(occurrences)
      .leftJoin(assignee, eq(assignee.id, occurrences.assigneeId))
      .leftJoin(doneByUser, eq(doneByUser.id, occurrences.doneBy))
      .where(where)
      .orderBy(asc(occurrences.startsAt))
    return rows.map(({ o, assigneeName, doneByName }) => ({
      id: o.id,
      slotId: o.slotId,
      extra: o.extra,
      kind: o.kind,
      label: o.label,
      localDate: o.localDate,
      startsAt: o.startsAt,
      endsAt: o.endsAt,
      assignee: o.assigneeId ? { id: o.assigneeId, name: assigneeName ?? '' } : null,
      doneAt: o.doneAt,
      doneBy: o.doneBy ? { id: o.doneBy, name: doneByName ?? '' } : null,
      createdBy: o.createdBy,
    }))
  }

  async function loadOccurrence(groupId: string, occurrenceId: string) {
    const [o] = await db
      .select()
      .from(occurrences)
      .where(and(eq(occurrences.id, occurrenceId), eq(occurrences.groupId, groupId)))
    if (!o) throw new HttpError(404, 'Walk/feed not found')
    return o
  }

  const view = async (id: string) => (await listOccurrences(eq(occurrences.id, id)))[0]

  // --- Schedule (weekly slots) ---

  app.get('/api/groups/:groupId/slots', async (req) => {
    const user = requireUser(req)
    const { groupId } = groupParam.parse(req.params)
    const { group } = await requireView(user, groupId)
    const rows = await db
      .select()
      .from(slots)
      .where(eq(slots.groupId, groupId))
      .orderBy(asc(slots.weekday), asc(slots.startTime))
    return rows.map((s) => slotView(s, group.timezone))
  })

  // Creates one slot per weekday given.
  app.post('/api/groups/:groupId/slots', async (req, reply) => {
    const user = requireUser(req)
    const { groupId } = groupParam.parse(req.params)
    const { group } = await requireManage(user, groupId)
    const body = newSlot.parse(req.body)
    checkWindow(body)
    await requireMembers(body.rotation, groupId)

    const { weekdays, ...fields } = body
    const created = await db
      .insert(slots)
      .values(
        [...new Set(weekdays)].map((weekday) => ({
          ...fields,
          groupId,
          weekday,
          rotationStart: nextOccurrenceDate({ weekday, endTime: fields.endTime }, group.timezone, now()),
          activeFrom: now(),
        })),
      )
      .returning()
    return reply.code(201).send(created.map((s) => slotView(s, group.timezone)))
  })

  // Any change resets the slot's upcoming, not-done occurrences.
  app.patch('/api/groups/:groupId/slots/:slotId', async (req) => {
    const user = requireUser(req)
    const { groupId, slotId } = slotParam.parse(req.params)
    const { group } = await requireManage(user, groupId)
    const body = slotChanges.parse(req.body)
    const [slot] = await db
      .select()
      .from(slots)
      .where(and(eq(slots.id, slotId), eq(slots.groupId, groupId)))
    if (!slot) throw new HttpError(404, 'Schedule entry not found')
    const merged = { ...slot, ...body }
    checkWindow(merged)
    if (body.rotation) await requireMembers(body.rotation, groupId)
    const rotationChanged = body.rotation && body.rotation.join() !== slot.rotation.join()
    if (rotationChanged || (body.weekday && body.weekday !== slot.weekday)) {
      merged.rotationStart = nextOccurrenceDate(merged, group.timezone, now())
    }

    const updated = await db.transaction(async (tx) => {
      const [s] = await tx
        .update(slots)
        .set({ ...body, rotationStart: merged.rotationStart })
        .where(eq(slots.id, slotId))
        .returning()
      await resetUpcoming(tx, [slotId], now())
      return s
    })
    return slotView(updated, group.timezone)
  })

  // Past occurrences are kept; upcoming, not-done ones are removed.
  app.delete('/api/groups/:groupId/slots/:slotId', async (req) => {
    const user = requireUser(req)
    const { groupId, slotId } = slotParam.parse(req.params)
    await requireManage(user, groupId)
    await db.transaction(async (tx) => {
      await resetUpcoming(tx, [slotId], now())
      const deleted = await tx
        .delete(slots)
        .where(and(eq(slots.id, slotId), eq(slots.groupId, groupId)))
        .returning()
      if (deleted.length === 0) throw new HttpError(404, 'Schedule entry not found')
    })
    return { ok: true }
  })

  // --- Walks and feeds (occurrences) ---

  // from/to are inclusive dates in the group's time zone.
  app.get('/api/groups/:groupId/occurrences', async (req) => {
    const user = requireUser(req)
    const { groupId } = groupParam.parse(req.params)
    const { group } = await requireView(user, groupId)
    const { from, to } = z.object({ from: z.iso.date(), to: z.iso.date() }).parse(req.query)
    const span = daysBetween(from, to)
    if (span < 0 || span >= MAX_RANGE_DAYS) {
      throw new HttpError(400, `Range must be 1 to ${MAX_RANGE_DAYS} days`)
    }
    await ensureOccurrences(db, group, from, to)
    return listOccurrences(
      and(eq(occurrences.groupId, groupId), gte(occurrences.localDate, from), lte(occurrences.localDate, to)),
    )
  })

  // Logs an extra, unscheduled walk/feed that already happened.
  app.post('/api/groups/:groupId/occurrences', async (req, reply) => {
    const user = requireUser(req)
    const { groupId } = groupParam.parse(req.params)
    const { group } = await requireView(user, groupId)
    const body = z.object({ kind, at: z.iso.datetime({ offset: true }).optional() }).parse(req.body)
    const at = body.at ? new Date(body.at) : now()
    if (at.getTime() > now().getTime() + 60_000) throw new HttpError(400, "Can't log a walk/feed in the future")
    const [o] = await db
      .insert(occurrences)
      .values({
        groupId,
        extra: true,
        kind: body.kind,
        localDate: localDateOf(at, group.timezone),
        startsAt: at,
        endsAt: at,
        assigneeId: user.id,
        doneAt: at,
        doneBy: user.id,
        createdBy: user.id,
      })
      .returning()
    return reply.code(201).send(await view(o.id))
  })

  // Anyone in the group can mark a walk/feed done, without taking ownership.
  app.post('/api/groups/:groupId/occurrences/:occurrenceId/done', async (req) => {
    const user = requireUser(req)
    const { groupId, occurrenceId } = occurrenceParam.parse(req.params)
    await requireView(user, groupId)
    const o = await loadOccurrence(groupId, occurrenceId)
    if (o.doneAt) throw new HttpError(409, 'Already done')
    await db.update(occurrences).set({ doneAt: now(), doneBy: user.id }).where(eq(occurrences.id, o.id))
    return view(o.id)
  })

  app.delete('/api/groups/:groupId/occurrences/:occurrenceId/done', async (req) => {
    const user = requireUser(req)
    const { groupId, occurrenceId } = occurrenceParam.parse(req.params)
    const { canManage } = await requireView(user, groupId)
    const o = await loadOccurrence(groupId, occurrenceId)
    if (!o.doneAt) throw new HttpError(409, 'Not done')
    if (o.extra) throw new HttpError(400, 'Delete an extra walk/feed instead')
    if (o.doneBy !== user.id && !canManage) throw new HttpError(403, 'Only whoever marked it done can undo it')
    await db.update(occurrences).set({ doneAt: null, doneBy: null }).where(eq(occurrences.id, o.id))
    return view(o.id)
  })

  // Take ownership of an unassigned walk/feed (trades come later).
  app.post('/api/groups/:groupId/occurrences/:occurrenceId/take', async (req) => {
    const user = requireUser(req)
    const { groupId, occurrenceId } = occurrenceParam.parse(req.params)
    await requireView(user, groupId)
    await requireMemberId(user.id, groupId)
    const o = await loadOccurrence(groupId, occurrenceId)
    if (o.doneAt) throw new HttpError(409, 'Already done')
    if (o.assigneeId && o.assigneeId !== user.id) throw new HttpError(409, 'Someone else has this one')
    await db.update(occurrences).set({ assigneeId: user.id }).where(eq(occurrences.id, o.id))
    return view(o.id)
  })

  app.post('/api/groups/:groupId/occurrences/:occurrenceId/release', async (req) => {
    const user = requireUser(req)
    const { groupId, occurrenceId } = occurrenceParam.parse(req.params)
    await requireView(user, groupId)
    const o = await loadOccurrence(groupId, occurrenceId)
    if (o.assigneeId !== user.id) throw new HttpError(409, "You don't have this one")
    if (o.doneAt) throw new HttpError(409, 'Already done')
    await db.update(occurrences).set({ assigneeId: null }).where(eq(occurrences.id, o.id))
    return view(o.id)
  })

  // Group admins assign anyone (or no one) directly.
  app.patch('/api/groups/:groupId/occurrences/:occurrenceId', async (req) => {
    const user = requireUser(req)
    const { groupId, occurrenceId } = occurrenceParam.parse(req.params)
    await requireManage(user, groupId)
    const { assigneeId } = z.object({ assigneeId: z.uuid().nullable() }).parse(req.body)
    const o = await loadOccurrence(groupId, occurrenceId)
    if (assigneeId) await requireMemberId(assigneeId, groupId)
    await db.update(occurrences).set({ assigneeId }).where(eq(occurrences.id, o.id))
    return view(o.id)
  })

  // Only extra walks/feeds can be deleted, by whoever logged them or an admin.
  app.delete('/api/groups/:groupId/occurrences/:occurrenceId', async (req) => {
    const user = requireUser(req)
    const { groupId, occurrenceId } = occurrenceParam.parse(req.params)
    const { canManage } = await requireView(user, groupId)
    const o = await loadOccurrence(groupId, occurrenceId)
    if (!o.extra) throw new HttpError(400, 'Only extra walks/feeds can be deleted')
    if (o.createdBy !== user.id && !canManage) throw new HttpError(403, 'Only whoever logged it can delete it')
    await db.delete(occurrences).where(eq(occurrences.id, o.id))
    return { ok: true }
  })
}
