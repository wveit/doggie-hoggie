import { and, eq } from 'drizzle-orm'
import type { Db } from './db/index.js'
import { groups, memberships } from './db/schema.js'
import { HttpError, type User } from './http.js'

// Permission checks shared by the group-scoped routes.
export function access(db: Db) {
  async function membershipOf(userId: string, groupId: string) {
    const [m] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.groupId, groupId)))
    return m ?? null
  }

  // Any member (or an app admin) may view a group. Non-members get a 404 so
  // group existence isn't leaked.
  async function requireView(user: User, groupId: string) {
    const [group] = await db.select().from(groups).where(eq(groups.id, groupId))
    const membership = group ? await membershipOf(user.id, groupId) : null
    if (!group || (!membership && !user.isAppAdmin)) throw new HttpError(404, 'Group not found')
    return { group, membership, canManage: user.isAppAdmin || membership?.role === 'admin' }
  }

  async function requireManage(user: User, groupId: string) {
    const ctx = await requireView(user, groupId)
    if (!ctx.canManage) throw new HttpError(403, 'Group admin access required')
    return ctx
  }

  async function requireMemberId(userId: string, groupId: string) {
    if (!(await membershipOf(userId, groupId))) throw new HttpError(400, 'Not a member of this group')
  }

  return { membershipOf, requireView, requireManage, requireMemberId }
}
