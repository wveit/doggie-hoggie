import { describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, setup } from './helpers.js'

describe('login', () => {
  it('lets the configured initial admin in as app admin', async () => {
    const { as } = await setup()
    const api = await as(ADMIN_EMAIL)
    const me = (await api('GET', '/api/me')).json()
    expect(me.user.isAppAdmin).toBe(true)
  })

  it('rejects people who were never invited', async () => {
    const { login } = await setup()
    const { response, cookies } = await login('stranger@example.com')
    expect(cookies).toBeUndefined()
    expect(response.headers.location).toBe('/?error=not_invited')
  })

  it('rejects unverified Google emails', async () => {
    const { login } = await setup()
    const { cookies } = await login(`${ADMIN_EMAIL}|unverified`)
    expect(cookies).toBeUndefined()
  })

  it('rejects a mismatched OAuth state', async () => {
    const { app } = await setup()
    const start = await app.inject({ method: 'GET', url: '/api/auth/google' })
    const cb = await app.inject({
      method: 'GET',
      url: `/api/auth/google/callback?code=${ADMIN_EMAIL}&state=wrong`,
      cookies: { oauth: start.cookies[0].value },
    })
    expect(cb.headers.location).toBe('/?error=login_failed')
  })

  it('requires a session for the API and ends it on logout', async () => {
    const { app, as } = await setup()
    expect((await app.inject({ method: 'GET', url: '/api/me' })).statusCode).toBe(401)
    const api = await as(ADMIN_EMAIL)
    expect((await api('POST', '/api/auth/logout')).statusCode).toBe(200)
    expect((await api('GET', '/api/me')).statusCode).toBe(401)
  })
})

describe('groups, roles and invitations', () => {
  async function world() {
    const ctx = await setup()
    const root = await ctx.as(ADMIN_EMAIL)
    const group = (await root('POST', '/api/groups', { name: 'Home', timezone: 'America/Denver' })).json()
    const group2 = (await root('POST', '/api/groups', { name: 'Cabin', timezone: 'UTC' })).json()
    return { ...ctx, root, group, group2 }
  }

  it('only app admins create groups, with a valid time zone', async () => {
    const { root, group, as } = await world()
    expect(group.name).toBe('Home')
    expect((await root('POST', '/api/groups', { name: 'X', timezone: 'Mars/Base' })).statusCode).toBe(400)

    await root('POST', `/api/groups/${group.id}/invitations`, { email: 'gina@example.com', role: 'admin' })
    const gina = await as('gina@example.com')
    expect((await gina('POST', '/api/groups', { name: 'Mine', timezone: 'UTC' })).statusCode).toBe(403)
  })

  it('invited users join with their role on first login', async () => {
    const { root, group, as } = await world()
    const inv = await root('POST', `/api/groups/${group.id}/invitations`, {
      email: 'Gina@Example.com',
      role: 'admin',
    })
    expect(inv.json().status).toBe('invited')

    const gina = await as('gina@example.com')
    const me = (await gina('GET', '/api/me')).json()
    expect(me.user.isAppAdmin).toBe(false)
    expect(me.memberships).toEqual([{ groupId: group.id, role: 'admin', name: 'Home' }])

    // invitation is consumed
    expect((await root('GET', `/api/groups/${group.id}/invitations`)).json()).toEqual([])
  })

  it('group admins invite walkers; walkers cannot manage', async () => {
    const { root, group, as } = await world()
    await root('POST', `/api/groups/${group.id}/invitations`, { email: 'gina@example.com', role: 'admin' })
    const gina = await as('gina@example.com')
    await gina('POST', `/api/groups/${group.id}/invitations`, { email: 'walt@example.com', role: 'walker' })

    const walt = await as('walt@example.com')
    const denied = await walt('POST', `/api/groups/${group.id}/invitations`, { email: 'x@example.com', role: 'walker' })
    expect(denied.statusCode).toBe(403)
    expect((await walt('PATCH', `/api/groups/${group.id}`, { name: 'Hacked' })).statusCode).toBe(403)
    expect((await walt('GET', `/api/groups/${group.id}/members`)).json()).toHaveLength(2)
  })

  it('keeps groups private and lets users belong to several', async () => {
    const { root, group, group2, as } = await world()
    await root('POST', `/api/groups/${group.id}/invitations`, { email: 'walt@example.com', role: 'walker' })
    const walt = await as('walt@example.com')
    expect((await walt('GET', `/api/groups/${group2.id}`)).statusCode).toBe(404)

    // already-known users are added immediately
    const added = await root('POST', `/api/groups/${group2.id}/invitations`, { email: 'walt@example.com', role: 'walker' })
    expect(added.json().status).toBe('added')
    expect((await walt('GET', '/api/groups')).json()).toHaveLength(2)
    const dup = await root('POST', `/api/groups/${group2.id}/invitations`, { email: 'walt@example.com', role: 'walker' })
    expect(dup.statusCode).toBe(409)
  })

  it('protects the last admin and supports removal and leaving', async () => {
    const { root, group, as } = await world()
    await root('POST', `/api/groups/${group.id}/invitations`, { email: 'gina@example.com', role: 'admin' })
    await root('POST', `/api/groups/${group.id}/invitations`, { email: 'walt@example.com', role: 'walker' })
    const gina = await as('gina@example.com')
    const walt = await as('walt@example.com')
    const members = (await gina('GET', `/api/groups/${group.id}/members`)).json()
    const ginaId = members.find((m: { email: string }) => m.email === 'gina@example.com').userId
    const waltId = members.find((m: { email: string }) => m.email === 'walt@example.com').userId

    expect((await gina('DELETE', `/api/groups/${group.id}/members/${ginaId}`)).statusCode).toBe(409)
    expect((await gina('PATCH', `/api/groups/${group.id}/members/${ginaId}`, { role: 'walker' })).statusCode).toBe(409)
    expect((await walt('DELETE', `/api/groups/${group.id}/members/${ginaId}`)).statusCode).toBe(403)
    expect((await walt('DELETE', `/api/groups/${group.id}/members/${waltId}`)).statusCode).toBe(200)
    expect((await walt('GET', `/api/groups/${group.id}`)).statusCode).toBe(404)
  })

  it('can revoke invitations and update group settings', async () => {
    const { root, group } = await world()
    await root('POST', `/api/groups/${group.id}/invitations`, { email: 'a@example.com', role: 'walker' })
    const [inv] = (await root('GET', `/api/groups/${group.id}/invitations`)).json()
    expect((await root('DELETE', `/api/groups/${group.id}/invitations/${inv.id}`)).statusCode).toBe(200)
    expect((await root('GET', `/api/groups/${group.id}/invitations`)).json()).toEqual([])

    const updated = (await root('PATCH', `/api/groups/${group.id}`, { requireTradeApproval: true })).json()
    expect(updated.requireTradeApproval).toBe(true)
    expect(updated.name).toBe('Home')
  })
})
