import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, type Group, type Invitation, type Me } from './api.ts'
import { useAction, useMembers } from './util.ts'

interface Props {
  group: Group
  me: Me
  canManage: boolean
  onGroupChanged: () => Promise<void>
  onChanged: () => void
}

export function Members({ group, me, canManage, onGroupChanged, onChanged }: Props) {
  const groupId = group.id
  const { members, reload } = useMembers(groupId)
  const [invites, setInvites] = useState<Invitation[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'walker'>('walker')
  const { error, run } = useAction()

  const loadInvites = useCallback(async () => {
    if (canManage) setInvites(await api<Invitation[]>('GET', `/api/groups/${groupId}/invitations`))
  }, [groupId, canManage])

  useEffect(() => {
    loadInvites().catch(() => undefined)
  }, [loadInvites])

  const act = async (fn: () => Promise<unknown>) => {
    if (await run(fn)) await Promise.all([reload(), loadInvites()])
  }

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    await act(async () => {
      await api('POST', `/api/groups/${groupId}/invitations`, { email, role })
      setEmail('')
    })
  }

  const removeMember = async (userId: string) => {
    if (await run(() => api('DELETE', `/api/groups/${groupId}/members/${userId}`))) {
      onChanged()
      await reload().catch(() => undefined)
    }
  }

  return (
    <>
      <p className="muted">Time zone: {group.timezone}</p>
      {error && <p className="error">{error}</p>}

      {canManage && (
        <label className="row">
          <input
            type="checkbox"
            checked={group.requireTradeApproval}
            onChange={async (e) => {
              const requireTradeApproval = e.target.checked
              if (await run(() => api('PATCH', `/api/groups/${groupId}`, { requireTradeApproval }))) {
                await onGroupChanged()
              }
            }}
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
              <button onClick={() => removeMember(m.userId)}>{m.userId === me.user.id ? 'Leave' : 'Remove'}</button>
            )}
          </li>
        ))}
      </ul>

      {canManage && (
        <>
          <h3>Invite</h3>
          <p className="muted">No email is sent: tell them to sign in with this Google account.</p>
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
    </>
  )
}
