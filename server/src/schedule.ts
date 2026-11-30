import { and, arrayContains, eq, gt, inArray, isNull } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from './db/index.js'
import { occurrences, slots, type groups } from './db/schema.js'

export type Slot = typeof slots.$inferSelect
type Group = typeof groups.$inferSelect

// A local date + "HH:MM" in a time zone, as an instant. Times that DST skips
// move forward to the first valid time.
export function zonedInstant(localDate: string, time: string, zone: string): Date {
  return DateTime.fromISO(`${localDate}T${time}`, { zone }).toJSDate()
}

export function localDateOf(instant: Date, zone: string): string {
  return DateTime.fromJSDate(instant, { zone }).toISODate()!
}

const day = (date: string) => DateTime.fromISO(date, { zone: 'utc' })
export const addDays = (date: string, n: number) => day(date).plus({ days: n }).toISODate()!
export const daysBetween = (a: string, b: string) => day(b).diff(day(a), 'days').days
const weekdayOf = (date: string) => day(date).weekday

// Local date of the slot's next occurrence that hasn't ended yet.
export function nextOccurrenceDate(slot: Pick<Slot, 'weekday' | 'endTime'>, zone: string, now: Date) {
  const today = localDateOf(now, zone)
  let date = addDays(today, (slot.weekday - weekdayOf(today) + 7) % 7)
  if (zonedInstant(date, slot.endTime, zone) <= now) date = addDays(date, 7)
  return date
}

// Walkers take turns week by week; rotation[0] has the rotationStart week.
export function rotationAssignee(slot: Pick<Slot, 'rotation' | 'rotationStart'>, date: string) {
  const n = slot.rotation.length
  if (n === 0) return null
  const weeks = Math.round(daysBetween(slot.rotationStart, date) / 7)
  return slot.rotation[((weeks % n) + n) % n]
}

// Creates any missing scheduled occurrences for local dates from..to.
export async function ensureOccurrences(db: Db, group: Group, from: string, to: string) {
  const groupSlots = await db.select().from(slots).where(eq(slots.groupId, group.id))
  const rows: (typeof occurrences.$inferInsert)[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    for (const slot of groupSlots) {
      if (slot.weekday !== weekdayOf(date)) continue
      const endsAt = zonedInstant(date, slot.endTime, group.timezone)
      if (endsAt <= slot.activeFrom) continue
      rows.push({
        groupId: group.id,
        slotId: slot.id,
        kind: slot.kind,
        label: slot.label,
        localDate: date,
        startsAt: zonedInstant(date, slot.startTime, group.timezone),
        endsAt,
        assigneeId: rotationAssignee(slot, date),
      })
    }
  }
  if (rows.length > 0) await db.insert(occurrences).values(rows).onConflictDoNothing()
}

// After a schedule change: drop the slots' occurrences that haven't ended and
// aren't done, so they are regenerated from the new schedule.
export async function resetUpcoming(db: Db, slotIds: string[], now: Date) {
  if (slotIds.length === 0) return
  await db
    .delete(occurrences)
    .where(and(inArray(occurrences.slotId, slotIds), isNull(occurrences.doneAt), gt(occurrences.endsAt, now)))
  await db.update(slots).set({ activeFrom: now }).where(inArray(slots.id, slotIds))
}

// Takes a removed member out of the schedule and their upcoming walks/feeds.
export async function removeFromSchedule(db: Db, group: Group, userId: string, now: Date) {
  const affected = await db
    .select()
    .from(slots)
    .where(and(eq(slots.groupId, group.id), arrayContains(slots.rotation, [userId])))
  for (const slot of affected) {
    await db
      .update(slots)
      .set({
        rotation: slot.rotation.filter((id) => id !== userId),
        rotationStart: nextOccurrenceDate(slot, group.timezone, now),
      })
      .where(eq(slots.id, slot.id))
  }
  await resetUpcoming(
    db,
    affected.map((s) => s.id),
    now,
  )
  await db
    .update(occurrences)
    .set({ assigneeId: null })
    .where(
      and(
        eq(occurrences.groupId, group.id),
        eq(occurrences.assigneeId, userId),
        isNull(occurrences.doneAt),
        gt(occurrences.endsAt, now),
      ),
    )
}
