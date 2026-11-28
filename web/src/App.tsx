import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type Group, type Invitation, type Me, type Member } from './api.ts'

const errorMessages: Record<string, string> = {
  not_invited: "That Google account hasn't been invited. Ask a group admin to invite you.",
  login_failed: 'Login failed. Please try again.',
}

function Login() {
  const code = new URLSearchParams(location.search).get('error')
  return (
    <main>
      <h1>🐕 doggie-hoggie</h1>
      {code && <p className="error">{errorMessages[code] ?? 'Something went wrong.'}</p>}
      <a className="button" href="/api/auth/google">
        Sign in with Google
      </a>
    </main>
  )
}

function useAction() {
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    setError('')
    try {
      await fn()
      return true
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Request failed')
      return false
    }
  }
  return { error, run }
}

function GroupView({ groupId, me, onChanged }: { groupId: string; me: Me; onChanged: () => void }) {
  const [group, setGroup] = useState<Group>()
  const [members, setMembers] = useState<Member[]>([])
  const [invites, setInvites] = useState<Invitation[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'walker'>('walker')
  const { error, run } = useAction()

  const canManage = me.user.isAppAdmin || group?.role === 'admin'

  const load = useCallback(async () => {
    const g = await api<Group>('GET', `/api/groups/${groupId}`)
    setGroup(g)
    setMembers(await api<Member[]>('GET', `/api/groups/${groupId}/members`))
    if (me.user.isAppAdmin || g.role === 'admin') {
      setInvites(await api<Invitation[]>('GET', `/api/groups/${groupId}/invitations`))
    } else {
      setInvites([])
    }
  }, [groupId, me.user.isAppAdmin])

  useEffect(() => {
    load().catch(() => undefined)
  }, [load])

  if (!group) return null

  const act = async (fn: () => Promise<unknown>, after: () => unknown = load) => {
    if (await run(fn)) await after()
  }

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    await act(async () => {
      await api('POST', `/api/groups/${groupId}/invitations`, { email, role })
      setEmail('')
    })
  }

  const removeMember = (userId: string) =>
    act(
      () => api('DELETE', `/api/groups/${groupId}/members/${userId}`),
      () => {
        onChanged()
        return load().catch(() => undefined)
      },
    )

  return (
    <section>
      <h2>{group.name}</h2>
      <p className="muted">Time zone: {group.timezone}</p>
      {error && <p className="error">{error}</p>}

      {canManage && (
        <label className="row">
          <input
            type="checkbox"
            checked={group.requireTradeApproval}
            onChange={(e) =>
              act(() => api('PATCH', `/api/groups/${groupId}`, { requireTradeApproval: e.target.checked }))
            }
          />
          Trades require admin approval
        </label>
      )}

      <h3>Members</h3>
      <ul>
        {members.map((m) => (
          <li key={m.userId} className="row">
            <span>
              {m.name} <span className="muted">{m.email}</span>
            </span>
            {canManage ? (
              <select
                value={m.role}
                onChange={(e) =>
                  act(() => api('PATCH', `/api/groups/${groupId}/members/${m.userId}`, { role: e.target.value }))
                }
              >
                <option value="walker">walker</option>
                <option value="admin">admin</option>
              </select>
            ) : (
              <span className="muted">{m.role}</span>
            )}
            {(canManage || m.userId === me.user.id) && (
              <button onClick={() => removeMember(m.userId)}>
                {m.userId === me.user.id ? 'Leave' : 'Remove'}
              </button>
            )}
          </li>
        ))}
      </ul>

      {canManage && (
        <>
          <h3>Invite</h3>
          <form onSubmit={invite} className="row">
            <input
              type="email"
              required
              placeholder="their Google email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <select value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'walker')}>
              <option value="walker">walker</option>
              <option value="admin">admin</option>
            </select>
            <button type="submit">Invite</button>
          </form>
          <ul>
            {invites.map((i) => (
              <li key={i.id} className="row">
                <span>
                  {i.email} <span className="muted">({i.role}, pending)</span>
                </span>
                <button onClick={() => act(() => api('DELETE', `/api/groups/${groupId}/invitations/${i.id}`))}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function NewGroup({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone)
  const { error, run } = useAction()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    await run(async () => {
      const g = await api<Group>('POST', '/api/groups', { name, timezone })
      setName('')
      onCreated(g.id)
    })
  }

  return (
    <form onSubmit={submit} className="row">
      <input required placeholder="New group name" value={name} onChange={(e) => setName(e.target.value)} />
      <input required placeholder="Time zone" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
      <button type="submit">Create group</button>
      {error && <span className="error">{error}</span>}
    </form>
  )
}

function Home({ me, reloadMe }: { me: Me; reloadMe: () => void }) {
  const [groups, setGroups] = useState<Group[]>([])
  const [selected, setSelected] = useState<string>()

  const loadGroups = useCallback(async () => {
    const list = await api<Group[]>('GET', '/api/groups')
    setGroups(list)
    setSelected((cur) => (cur && list.some((g) => g.id === cur) ? cur : list[0]?.id))
  }, [])

  useEffect(() => {
    loadGroups().catch(() => undefined)
  }, [loadGroups])

  const logout = async () => {
    await api('POST', '/api/auth/logout')
    location.reload()
  }

  return (
    <main>
      <header className="row">
        <h1>🐕 doggie-hoggie</h1>
        <span className="muted">
          {me.user.name}
          {me.user.isAppAdmin && ' (app admin)'}
        </span>
        <button onClick={logout}>Log out</button>
      </header>

      {groups.length > 0 && (
        <nav className="row">
          {groups.map((g) => (
            <button key={g.id} className={g.id === selected ? 'active' : ''} onClick={() => setSelected(g.id)}>
              {g.name}
            </button>
          ))}
        </nav>
      )}
      {groups.length === 0 && !me.user.isAppAdmin && <p>You're not in any groups yet.</p>}
      {me.user.isAppAdmin && (
        <NewGroup
          onCreated={async (id) => {
            await loadGroups()
            setSelected(id)
          }}
        />
      )}
      {selected && (
        <GroupView
          key={selected}
          groupId={selected}
          me={me}
          onChanged={() => {
            reloadMe()
            loadGroups().catch(() => undefined)
          }}
        />
      )}
    </main>
  )
}

export default function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined)

  const loadMe = useCallback(async () => {
    try {
      setMe(await api<Me>('GET', '/api/me'))
    } catch {
      setMe(null)
    }
  }, [])

  useEffect(() => {
    loadMe().catch(() => undefined)
  }, [loadMe])

  if (me === undefined) return null
  return me ? <Home me={me} reloadMe={loadMe} /> : <Login />
}
