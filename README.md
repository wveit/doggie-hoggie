# doggie-hoggie

### General Description

It is a dog walking tracking app.
Useful when multiple people take turns,
or rotate schedules, trade walking days,
etc.

Gives reminders for walking and feeding.

Allows walkers/feeders to update that the 
dogs got walked/fed.

## Concepts

### Groups
- An instance hosts multiple groups (e.g. households).
- A user can belong to several groups, with a role in each.
- Walks and feeds are tracked per group by default (all dogs together).
  A dog can optionally be marked individually, but the group-wide path must
  stay the easiest one.

### Roles
- **Walker**
  - is scheduled for walks/feeds
  - logs in
  - requests a trade with another walker, and accepts trade requests
  - marks a walk/feed as done without taking ownership
  - takes ownership of a walk/feed before doing it ("ownership" means being
    the scheduled walker, responsible for completing it)
  - enters extra, unscheduled walks
  - chooses when to be reminded (1 hr before, morning of, start of window, ...)
- **Group admin** (per group)
  - does anything a walker can do
  - swaps walkers in the schedule and edits the schedule directly (no trade)
  - approves or disapproves trades, if the group requires approval
    (default: trades are auto-approved)
  - invites walkers or other group admins to the group, and removes users
  - chooses whether and when to be reminded of others' walks, notified of
    activity, and notified of late walks/feeds
- **App admin**
  - the first app admin's email is set in config and is invited on first startup
  - creates groups and invites group admins to them

### Schedule
- Each walk/feed has a time window.
- Weekly recurring schedule with fixed times. Each schedule entry is one
  weekday and one time window, with a list of walkers who take turns week by
  week (e.g. alternating Sunday mornings between two walkers).
- Walks/feeds are created from the schedule. Editing an entry (or the group's
  time zone) resets its upcoming walks/feeds that aren't done yet; done ones
  and past ones are kept as they were.
- Walkers can take ownership of unassigned walks/feeds; taking one from
  another walker is a trade.
- More general recurrence rules are planned.

### Late or missed walks/feeds
- If a walk/feed isn't done by the end of its window, extra notifications go out.
- Planned: bounties, where others can pick up a missed walk for a prize.

### Notifications
- Web push first; email and SMS also supported.
- Each user picks their own channels and timing.

### Time zones
- The backend stores and processes instants in UTC.
- Users see times in their chosen time zone, defaulting to their local one.
- Recurring schedule times (e.g. "7:00 every morning") are defined in the
  group's time zone so they survive DST changes, then converted to UTC instants.

### Authentication
- Google login for now; other methods will be added later.
- Access is by invitation only.

## Platforms and deployment
- Web app (React + Vite) built as a PWA (planned: push notifications, installable).
  A native mobile app may follow if iOS push proves unreliable (e.g. via Capacitor).
- Server: Node + TypeScript + Fastify, Postgres via Drizzle ORM.
- Self-hosted: Docker / docker-compose for launch, and also runnable directly
  on a machine without containers.

## Getting started

All settings live in one `.env` file in the project root, read by the server,
the Vite dev server, docker compose and `npm run db:up`. Copy `.env.example`
to `.env` and fill it in; every value is required.

### Google credentials
Create an OAuth client (Web application) in the Google Cloud console and add the
authorized redirect URI `<BASE_URL>/api/auth/google/callback`.

### Development
Requires Node 22+ and Docker (for Postgres).
```sh
npm install
npm run db:up        # start Postgres in Docker, using the DB_* settings
npm run dev:server   # API on SERVER_PORT (runs migrations on start)
npm run dev:web      # Vite on :5173, forwards /api to the API server
npm test             # server tests (in-memory Postgres, no setup needed)
```
Open http://localhost:5173 (`BASE_URL`).

### With Docker compose
In `.env`, set `BASE_URL` to the address people will use (e.g.
`http://localhost:3000`) and `DB_HOST=db`. Then:
```sh
docker compose up --build
```

### Without Docker (production)
Point the `DB_*` settings at your Postgres server, then:
```sh
npm install && npm run build && npm start
```
The server serves the built web app on `SERVER_PORT`.

## Status
- [x] Milestone 1: foundation: login, groups, roles, invitations
- [x] Milestone 2: schedule, walk/feed instances, mark done / take ownership
- [ ] Milestone 3: trades and notifications
- [ ] Milestone 4: PWA polish, web push, email

## Future ideas
- Optional walk details (duration, notes, pee/poop) without adding friction
  to the main complete-a-walk flow.
- Bounties for missed walks.
- More general schedule rules.
- Additional login methods.

## Open questions
- Design for optional walk details.
