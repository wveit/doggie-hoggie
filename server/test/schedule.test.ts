import { describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, setup } from './helpers.js'

type Occ = {
  id: string
  localDate: string
  startsAt: string
  endsAt: string
  label: string
  extra: boolean
  assignee: { id: string; name: string } | null
  doneAt: string | null
  doneBy: { id: string } | null
}

async function world() {
  const ctx = await setup()
  const root = await ctx.as(ADMIN_EMAIL)
  const group = (await root('POST', '/api/groups', { name: 'Home', timezone: 'America/Denver' })).json()
  const g = `/api/groups/${group.id}`
  await root('POST', `${g}/invitations`, { email: 'gina@example.com', role: 'admin' })
  await root('POST', `${g}/invitations`, { email: 'walt@example.com', role: 'walker' })
  await root('POST', `${g}/invitations`, { email: 'wanda@example.com', role: 'walker' })
  const gina = await ctx.as('gina@example.com')
  const walt = await ctx.as('walt@example.com')
  const wanda = await ctx.as('wanda@example.com')
  const members: { userId: string; email: string }[] = (await gina('GET', `${g}/members`)).json()
  const id = (email: string) => members.find((m) => m.email === email)!.userId
  const ids = { gina: id('gina@example.com'), walt: id('walt@example.com'), wanda: id('wanda@example.com') }

  const occurrences = async (from: string, to: string, label?: string): Promise<Occ[]> => {
    const list: Occ[] = (await walt('GET', `${g}/occurrences?from=${from}&to=${to}`)).json()
    return label === undefined ? list : list.filter((o) => o.label === label)
  }
  return { ...ctx, root, gina, walt, wanda, ids, g, occurrences }
}

describe('schedule', () => {
  it('generates walks in the group time zone across DST, alternating walkers', async () => {
    const { gina, ids, g, occurrences } = await world()
    const created = await gina('POST', `${g}/slots`, {
      kind: 'walk',
      label: 'Weekend morning',
      weekdays: [6, 7],
      startTime: '07:00',
      endTime: '09:00',
      rotation: [ids.walt, ids.wanda],
    })
    expect(created.statusCode).toBe(201)
    const [sat, sun] = created.json()
    expect(sat.next).toEqual({ date: '2026-03-07', assigneeId: ids.walt })
    expect(sun.next).toEqual({ date: '2026-03-08', assigneeId: ids.walt })

    // Sunday 03-01 ended before the slot was created, so it isn't generated.
    const list = await occurrences('2026-03-01', '2026-03-15')
    expect(list.map((o) => [o.localDate, o.startsAt, o.assignee?.id])).toEqual([
      ['2026-03-07', '2026-03-07T14:00:00.000Z', ids.walt], // MST, UTC-7
      ['2026-03-08', '2026-03-08T13:00:00.000Z', ids.walt], // MDT, UTC-6
      ['2026-03-14', '2026-03-14T13:00:00.000Z', ids.wanda],
      ['2026-03-15', '2026-03-15T13:00:00.000Z', ids.wanda],
    ])
    // Generating again doesn't duplicate.
    expect(await occurrences('2026-03-01', '2026-03-15')).toHaveLength(4)
  })

  it('only group admins edit the schedule, with valid windows and members', async () => {
    const { gina, walt, root, ids, g } = await world()
    const slot = { kind: 'feed', weekdays: [1], startTime: '18:00', endTime: '19:00' }
    expect((await walt('POST', `${g}/slots`, slot)).statusCode).toBe(403)
    expect((await gina('POST', `${g}/slots`, { ...slot, endTime: '17:00' })).statusCode).toBe(400)
    expect((await gina('POST', `${g}/slots`, { ...slot, startTime: '7:00' })).statusCode).toBe(400)
    expect((await gina('POST', `${g}/slots`, { ...slot, rotation: [ids.gina, crypto.randomUUID()] })).statusCode).toBe(400)
    // App admins manage any group.
    expect((await root('POST', `${g}/slots`, slot)).statusCode).toBe(201)
    expect((await walt('GET', `${g}/slots`)).json()).toHaveLength(1)
  })

  it('editing a slot regenerates its upcoming walks but keeps done ones', async () => {
    const { gina, walt, ids, g, occurrences } = await world()
    const [slot] = (
      await gina('POST', `${g}/slots`, {
        kind: 'walk',
        label: 'Mon',
        weekdays: [1],
        startTime: '06:00',
        endTime: '08:00',
        rotation: [ids.walt],
      })
    ).json()
    const [today, next] = await occurrences('2026-03-02', '2026-03-09')
    expect(today.startsAt).toBe('2026-03-02T13:00:00.000Z')
    await walt('POST', `${g}/occurrences/${today.id}/done`)
    await gina('PATCH', `${g}/occurrences/${next.id}`, { assigneeId: ids.gina })

    const patched = await gina('PATCH', `${g}/slots/${slot.id}`, { startTime: '09:00', endTime: '10:00' })
    expect(patched.statusCode).toBe(200)
    const after = await occurrences('2026-03-02', '2026-03-09')
    expect(after.map((o) => [o.startsAt, o.doneBy?.id ?? null, o.assignee?.id])).toEqual([
      ['2026-03-02T13:00:00.000Z', ids.walt, ids.walt], // done: kept as it was
      ['2026-03-09T15:00:00.000Z', null, ids.walt], // regenerated from the schedule
    ])
    expect((await gina('PATCH', `${g}/slots/${slot.id}`, { endTime: '08:00' })).statusCode).toBe(400)

    expect((await gina('DELETE', `${g}/slots/${slot.id}`)).statusCode).toBe(200)
    const left = await occurrences('2026-03-02', '2026-03-09')
    expect(left.map((o) => o.localDate)).toEqual(['2026-03-02'])
  })

  it('moves upcoming walks when the group time zone changes', async () => {
    const { gina, g, occurrences } = await world()
    await gina('POST', `${g}/slots`, { kind: 'walk', weekdays: [7], startTime: '07:00', endTime: '09:00' })
    expect((await occurrences('2026-03-08', '2026-03-08'))[0].startsAt).toBe('2026-03-08T13:00:00.000Z')
    await gina('PATCH', g, { timezone: 'UTC' })
    expect((await occurrences('2026-03-08', '2026-03-08'))[0].startsAt).toBe('2026-03-08T07:00:00.000Z')
  })

  it('validates the requested range and hides other groups', async () => {
    const { walt, root, g, as } = await world()
    expect((await walt('GET', `${g}/occurrences?from=2026-03-09&to=2026-03-08`)).statusCode).toBe(400)
    expect((await walt('GET', `${g}/occurrences?from=2026-03-01&to=2026-05-30`)).statusCode).toBe(400)
    expect((await walt('GET', `${g}/occurrences?from=2026-03-01`)).statusCode).toBe(400)
    await root('POST', '/api/groups', { name: 'Other', timezone: 'UTC' })
    const other = (await root('GET', '/api/groups')).json().find((x: { name: string }) => x.name === 'Other')
    expect((await walt('GET', `/api/groups/${other.id}/occurrences?from=2026-03-01&to=2026-03-02`)).statusCode).toBe(404)
    await root('POST', `/api/groups/${other.id}/invitations`, { email: 'olive@example.com', role: 'walker' })
    const olive = await as('olive@example.com')
    expect((await olive('GET', `${g}/slots`)).statusCode).toBe(404)
  })
})

describe('walks and feeds', () => {
  async function weekly() {
    const w = await world()
    await w.gina('POST', `${w.g}/slots`, {
      kind: 'walk',
      label: 'rota',
      weekdays: [3],
      startTime: '07:00',
      endTime: '08:00',
      rotation: [w.ids.walt, w.ids.wanda],
    })
    await w.gina('POST', `${w.g}/slots`, { kind: 'feed', label: 'open', weekdays: [3], startTime: '18:00', endTime: '19:00' })
    const [waltsWalk, wandasWalk] = await w.occurrences('2026-03-04', '2026-03-11', 'rota')
    const [open] = await w.occurrences('2026-03-04', '2026-03-04', 'open')
    return { ...w, waltsWalk, wandasWalk, open }
  }

  it('lets anyone mark done without taking ownership; only the marker or an admin undoes it', async () => {
    const { walt, wanda, gina, ids, g, clock, waltsWalk } = await weekly()
    clock.now = new Date('2026-03-04T14:30:00Z')
    const done = (await wanda('POST', `${g}/occurrences/${waltsWalk.id}/done`)).json()
    expect(done.doneBy.id).toBe(ids.wanda)
    expect(done.doneAt).toBe('2026-03-04T14:30:00.000Z')
    expect(done.assignee.id).toBe(ids.walt)
    expect((await walt('POST', `${g}/occurrences/${waltsWalk.id}/done`)).statusCode).toBe(409)

    expect((await walt('DELETE', `${g}/occurrences/${waltsWalk.id}/done`)).statusCode).toBe(403)
    expect((await wanda('DELETE', `${g}/occurrences/${waltsWalk.id}/done`)).json().doneAt).toBeNull()
    await walt('POST', `${g}/occurrences/${waltsWalk.id}/done`)
    expect((await gina('DELETE', `${g}/occurrences/${waltsWalk.id}/done`)).statusCode).toBe(200)
  })

  it('lets walkers take unassigned walks and release their own', async () => {
    const { walt, wanda, ids, g, open, waltsWalk, wandasWalk } = await weekly()
    expect(open.assignee).toBeNull()
    expect((await walt('POST', `${g}/occurrences/${open.id}/take`)).json().assignee.id).toBe(ids.walt)
    expect((await wanda('POST', `${g}/occurrences/${open.id}/take`)).statusCode).toBe(409)
    expect((await wanda('POST', `${g}/occurrences/${open.id}/release`)).statusCode).toBe(409)
    expect((await walt('POST', `${g}/occurrences/${open.id}/release`)).json().assignee).toBeNull()

    expect((await walt('POST', `${g}/occurrences/${wandasWalk.id}/take`)).statusCode).toBe(409)
    expect((await walt('POST', `${g}/occurrences/${waltsWalk.id}/take`)).statusCode).toBe(200)
  })

  it('lets group admins assign anyone in the group', async () => {
    const { walt, gina, root, ids, g, open } = await weekly()
    expect((await walt('PATCH', `${g}/occurrences/${open.id}`, { assigneeId: ids.walt })).statusCode).toBe(403)
    expect((await gina('PATCH', `${g}/occurrences/${open.id}`, { assigneeId: ids.wanda })).json().assignee.id).toBe(ids.wanda)
    expect((await gina('PATCH', `${g}/occurrences/${open.id}`, { assigneeId: null })).json().assignee).toBeNull()
    const me = (await root('GET', '/api/me')).json()
    expect((await gina('PATCH', `${g}/occurrences/${open.id}`, { assigneeId: me.user.id })).statusCode).toBe(400)
  })

  it('logs extra walks that already happened', async () => {
    const { walt, wanda, gina, ids, g, occurrences } = await weekly()
    const res = await walt('POST', `${g}/occurrences`, { kind: 'walk' })
    expect(res.statusCode).toBe(201)
    const extra = res.json()
    expect(extra).toMatchObject({ extra: true, localDate: '2026-03-02', doneAt: '2026-03-02T12:00:00.000Z' })
    expect(extra.doneBy.id).toBe(ids.walt)
    expect(await occurrences('2026-03-02', '2026-03-02')).toHaveLength(1)

    const future = await walt('POST', `${g}/occurrences`, { kind: 'walk', at: '2026-03-03T12:00:00Z' })
    expect(future.statusCode).toBe(400)
    const earlier = (await wanda('POST', `${g}/occurrences`, { kind: 'feed', at: '2026-03-01T23:00:00-07:00' })).json()
    expect(earlier.localDate).toBe('2026-03-01')

    expect((await walt('DELETE', `${g}/occurrences/${extra.id}/done`)).statusCode).toBe(400)
    expect((await wanda('DELETE', `${g}/occurrences/${extra.id}`)).statusCode).toBe(403)
    expect((await walt('DELETE', `${g}/occurrences/${extra.id}`)).statusCode).toBe(200)
    expect((await gina('DELETE', `${g}/occurrences/${earlier.id}`)).statusCode).toBe(200)
  })

  it('takes removed members out of the rotation and their upcoming walks', async () => {
    const { gina, ids, g, open, walt } = await weekly()
    await walt('POST', `${g}/occurrences/${open.id}/take`)
    expect((await gina('DELETE', `${g}/members/${ids.walt}`)).statusCode).toBe(200)

    const slots = (await gina('GET', `${g}/slots`)).json()
    expect(slots.find((s: { label: string }) => s.label === 'rota').rotation).toEqual([ids.wanda])
    // rota: wanda every week now; open: walt's ownership is gone.
    const list: Occ[] = (await gina('GET', `${g}/occurrences?from=2026-03-04&to=2026-03-11`)).json()
    expect(list.map((o) => [o.label, o.assignee?.id ?? null])).toEqual([
      ['rota', ids.wanda],
      ['open', null],
      ['rota', ids.wanda],
      ['open', null],
    ])
  })
})
