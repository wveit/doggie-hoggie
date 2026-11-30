import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, type Group, type Me } from './api.ts'
import { Members } from './Members.tsx'
import { Schedule } from './Schedule.tsx'
import { Upcoming } from './Upcoming.tsx'
import { useAction } from './util.ts'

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

type Tab = 'upcoming' | 'schedule' | 'members'

function GroupView({ groupId, me, onChanged }: { groupId: string; me: Me; onChanged: () => void }) {
  const [group, setGroup] = useState<Group>()
  const [tab, setTab] = useState<Tab>('upcoming')

  const load = useCallback(async () => setGroup(await api<Group>('GET', `/api/groups/${groupId}`)), [groupId])

  useEffect(() => {
    load().catch(() => undefined)
  }, [load])

  if (!group) return null
  const canManage = me.user.isAppAdmin || group.role === 'admin'
  const tabs: [Tab, string][] = [
    ['upcoming', 'Walks & feeds'],
    ['schedule', 'Schedule'],
    ['members', 'Members'],
  ]

  return (
    <section>
      <h2>{group.name}</h2>
      <nav className="row tabs">
        {tabs.map(([t, label]) => (
          <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </nav>
      {tab === 'upcoming' && <Upcoming group={group} me={me} canManage={canManage} />}
      {tab === 'schedule' && <Schedule group={group} canManage={canManage} />}
      {tab === 'members' && (
        <Members
          group={group}
          me={me}
          canManage={canManage}
          onGroupChanged={load}
          onChanged={onChanged}
        />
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
