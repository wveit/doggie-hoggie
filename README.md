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
- Weekly recurring schedule with fixed times.
- Rules must support alternation, e.g. alternating Sunday mornings assigned to
  two different walkers.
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
- Web app with PWA support (push notifications, installable).
  A native mobile app is preferred in the long run.
- Self-hosted: Docker / docker-compose for launch, and also runnable directly
  on a machine without containers.
- Relational database.
- Stack: TypeScript + React; backend (Express or Next.js) to be decided.

## Future ideas
- Optional walk details (duration, notes, pee/poop) without adding friction
  to the main complete-a-walk flow.
- Bounties for missed walks.
- More general schedule rules.
- Additional login methods.

## Open questions
- Backend framework and database choice.
- PWA vs. native mobile app.
- Design for optional walk details.
