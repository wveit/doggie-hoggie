import { useCallback, useEffect, useState } from 'react'
import { api, type Group, type Kind, type Me, type Member, type Occurrence } from './api.ts'
import { addDays, formatDate, formatTime, kindIcon, todayIn, useAction, useMembers } from './util.ts'

const DAYS_AHEAD = 6

interface Props {
  group: Group
  me: Me
  canManage: boolean
}

// Walks and feeds from yesterday through the coming week.
export function Upcoming({ group, me, canManage }: Props) {
  const today = todayIn(group.timezone)
  const from = addDays(today, -1)
  const to = addDays(today, DAYS_AHEAD)
  const base = `/api/groups/${group.id}/occurrences`
  const [list, setList] = useState<Occurrence[]>()
  const { members } = useMembers(group.id)
  const { error, run } = useAction()

  const load = useCallback(async () => setList(await api<Occurrence[]>('GET', `${base}?from=${from}&to=${to}`)), [base, from, to])

  useEffect(() => {
    load().catch(() => undefined)
  }, [load])

  const act = async (method: string, path: string, body?: unknown) => {
    if (await run(() => api(method, `${base}${path}`, body))) await load()
  }
  const logExtra = (kind: Kind) => act('POST', '', { kind })

  if (!list) return null
  const days = [...new Set([today, ...list.map((o) => o.localDate)])].sort()
  const dayName = (date: string) =>
    date === today ? 'Today' : date === addDays(today, 1) ? 'Tomorrow' : date === from ? 'Yesterday' : formatDate(date)

  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <span className="muted">Did one that wasn't scheduled?</span>
        <button onClick={() => logExtra('walk')}>{kindIcon.walk} Log a walk</button>
        <button onClick={() => logExtra('feed')}>{kindIcon.feed} Log a feed</button>
      </div>
      {days.map((date) => {
        const items = list.filter((o) => o.localDate === date)
        return (
          <div key={date}>
            <h3>{dayName(date)}</h3>
            {items.length === 0 && <p className="muted">Nothing scheduled.</p>}
            <ul>
              {items.map((o) => (
                <Item key={o.id} o={o} me={me} canManage={canManage} members={members} act={act} />
              ))}
            </ul>
          </div>
        )
      })}
    </>
  )
}

interface ItemProps {
  o: Occurrence
  me: Me
  canManage: boolean
  members: Member[]
  act: (method: string, path: string, body?: unknown) => Promise<void>
}

function Item({ o, me, canManage, members, act }: ItemProps) {
  const zone = me.user.timezone ?? undefined
  const myId = me.user.id
  const now = Date.now()
  const name = (u: { id: string; name: string }) => (u.id === myId ? 'you' : u.name)
  const title = o.label || (o.extra ? `Extra ${o.kind}` : o.kind === 'walk' ? 'Walk' : 'Feed')
  const when = o.extra ? formatTime(o.startsAt, zone) : `${formatTime(o.startsAt, zone)} – ${formatTime(o.endsAt, zone)}`

  let status = ''
  if (o.doneAt && o.doneBy) status = `✓ Done by ${name(o.doneBy)} at ${formatTime(o.doneAt, zone)}`
  else if (o.doneAt) status = `✓ Done at ${formatTime(o.doneAt, zone)}`
  else if (new Date(o.endsAt).getTime() < now) status = 'Missed'
  else if (new Date(o.startsAt).getTime() <= now) status = 'Now'

  const path = `/${o.id}`
  return (
    <li className={`row occurrence${o.doneAt ? ' done' : ''}${status === 'Missed' ? ' missed' : ''}`}>
      <span>
        {kindIcon[o.kind]} <strong>{title}</strong> <span className="muted">{when}</span>
        <br />
        {!o.extra &&
          (canManage && !o.doneAt ? (
            <select
              value={o.assignee?.id ?? ''}
              onChange={(e) => act('PATCH', path, { assigneeId: e.target.value || null })}
            >
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.userId === myId ? 'You' : m.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="muted">{o.assignee ? name(o.assignee) : 'Unassigned'}</span>
          ))}{' '}
        {status && <span className="status">{status}</span>}
      </span>
      <span className="row">
        {!o.doneAt && <button onClick={() => act('POST', `${path}/done`)}>Done</button>}
        {!o.doneAt && !o.assignee && <button onClick={() => act('POST', `${path}/take`)}>Take it</button>}
        {!o.doneAt && o.assignee?.id === myId && <button onClick={() => act('POST', `${path}/release`)}>Release</button>}
        {o.doneAt && !o.extra && (o.doneBy?.id === myId || canManage) && (
          <button onClick={() => act('DELETE', `${path}/done`)}>Undo</button>
        )}
        {o.extra && (o.createdBy === myId || canManage) && <button onClick={() => act('DELETE', path)}>Delete</button>}
      </span>
    </li>
  )
}
