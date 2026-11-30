import { sql } from 'drizzle-orm'
import {
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

// Emails are always stored lowercased.
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  googleSub: text('google_sub').unique(),
  isAppAdmin: boolean('is_app_admin').notNull().default(false),
  // IANA zone; null means "use the browser's zone".
  timezone: text('timezone'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const sessions = pgTable('sessions', {
  // SHA-256 of the cookie token
  id: text('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})

export const groups = pgTable('groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  // IANA zone used to interpret the group's recurring schedule times.
  timezone: text('timezone').notNull(),
  requireTradeApproval: boolean('require_trade_approval').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const memberRole = pgEnum('member_role', ['admin', 'walker'])

export const memberships = pgTable(
  'memberships',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    role: memberRole('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.userId, t.groupId), index().on(t.groupId)],
)

// A null groupId means an invitation to be an app admin.
export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    groupId: uuid('group_id').references(() => groups.id, { onDelete: 'cascade' }),
    role: memberRole('role'),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('invitations_email_group_idx')
      .on(t.email, t.groupId)
      .where(sql`${t.groupId} is not null`),
    uniqueIndex('invitations_app_admin_idx')
      .on(t.email)
      .where(sql`${t.groupId} is null`),
  ],
)

export const kind = pgEnum('kind', ['walk', 'feed'])

// A weekly recurring walk/feed: one weekday, one time window, in the group's
// time zone. Walkers take turns week by week, in rotation order.
export const slots = pgTable(
  'slots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    kind: kind('kind').notNull(),
    label: text('label').notNull().default(''),
    // ISO weekday: 1 = Monday ... 7 = Sunday.
    weekday: integer('weekday').notNull(),
    // "HH:MM" in the group's time zone; end is after start, same day.
    startTime: text('start_time').notNull(),
    endTime: text('end_time').notNull(),
    rotation: uuid('rotation').array().notNull().default(sql`'{}'::uuid[]`),
    // Local date of an occurrence assigned to rotation[0].
    rotationStart: date('rotation_start', { mode: 'string' }).notNull(),
    // Occurrences ending before this instant are never generated.
    activeFrom: timestamp('active_from', { withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.groupId)],
)

// A single walk/feed. Scheduled ones are generated from slots as they are
// viewed; extra ones are logged by walkers after the fact.
export const occurrences = pgTable(
  'occurrences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    slotId: uuid('slot_id').references(() => slots.id, { onDelete: 'set null' }),
    extra: boolean('extra').notNull().default(false),
    kind: kind('kind').notNull(),
    label: text('label').notNull().default(''),
    // Date in the group's time zone.
    localDate: date('local_date', { mode: 'string' }).notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [unique().on(t.slotId, t.localDate), index().on(t.groupId, t.localDate)],
)
