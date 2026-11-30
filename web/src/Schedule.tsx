import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, type Group, type Kind, type Member, type Slot } from './api.ts'
import { formatDate, kindIcon, useAction, useMembers, weekdayNames } from './util.ts'

interface Props {
  group: Group
  canManage: boolean
}

// The group's weekly schedule.
export function Schedule({ group, canManage }: Props) {
  const base = `/api/groups/${group.id}/slots`
  const [slots, setSlots] = useState<Slot[]>()
  const [editing, setEditing] = useState<Slot | 'new' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string>()
  const { members } = useMembers(group.id)
  const { error, run } = useAction()

  const load = useCallback(async () => setSlots(await api<Slot[]>('GET', base)), [base])

  useEffect(() => {
    load().catch(() => undefined)
  }, [load])

  const act = async (fn: () => Promise<unknown>) => {
    const ok = await run(fn)
    if (ok) await load()
    return ok
  }

  if (!slots) return null
  const nameOf = (id: string | null) => (id ? (members.find((m) => m.userId === id)?.name ?? 'former member') : 'no one')

  return (
    <>
      <p className="muted">
        Repeats every week. Times are in the group's time zone ({group.timezone}). Walkers in a rotation take
        turns week by week.
      </p>
      {error && <p className="error">{error}</p>}

      {canManage && editing === null && <button onClick={() => setEditing('new')}>Add to schedule</button>}
      {editing === 'new' && (
        <SlotForm
          members={members}
          onCancel={() => setEditing(null)}
          onSave={async (values) => {
            if (await act(() => api('POST', base, values))) setEditing(null)
          }}
        />
      )}

      {slots.length === 0 && <p>Nothing scheduled yet.</p>}
      {weekdayNames.map((dayName, i) => {
        const daySlots = slots.filter((s) => s.weekday === i + 1)
        if (daySlots.length === 0) return null
        return (
          <div key={dayName}>
            <h3>{dayName}</h3>
            <ul>
              {daySlots.map((s) =>
                editing !== 'new' && editing?.id === s.id ? (
                  <li key={s.id}>
                    <SlotForm
                      slot={s}
                      members={members}
                      onCancel={() => setEditing(null)}
                      onSave={async ({ weekdays, ...values }) => {
                        const changes = { ...values, weekday: weekdays[0] }
                        if (await act(() => api('PATCH', `${base}/${s.id}`, changes))) setEditing(null)
                      }}
                    />
                  </li>
                ) : (
                  <li key={s.id} className="row">
                    <span>
                      {kindIcon[s.kind]} <strong>{s.label || (s.kind === 'walk' ? 'Walk' : 'Feed')}</strong>{' '}
                      <span className="muted">
                        {s.startTime} – {s.endTime}
                      </span>
                      <br />
                      <span className="muted">
                        {s.rotation.length === 0 ? 'No one assigned' : s.rotation.map(nameOf).join(' → ')}
                        {s.rotation.length > 1 && ` · next: ${nameOf(s.next.assigneeId)} (${formatDate(s.next.date)})`}
                      </span>
                    </span>
                    {canManage && (
                      <span className="row">
                        {confirmDelete === s.id ? (
                          <>
                            <span>Delete?</span>
                            <button
                              onClick={() => act(() => api('DELETE', `${base}/${s.id}`)).then(() => setConfirmDelete(undefined))}
                            >
                              Yes, delete
                            </button>
                            <button onClick={() => setConfirmDelete(undefined)}>No</button>
                          </>
                        ) : (
                          <>
                            <button onClick={() => setEditing(s)}>Edit</button>
                            <button onClick={() => setConfirmDelete(s.id)}>Delete</button>
                          </>
                        )}
                      </span>
                    )}
                  </li>
                ),
              )}
            </ul>
          </div>
        )
      })}
    </>
  )
}

interface SlotValues {
  kind: Kind
  label: string
  weekdays: number[]
  startTime: string
  endTime: string
  rotation: string[]
}

interface FormProps {
  slot?: Slot
  members: Member[]
  onSave: (values: SlotValues) => Promise<void>
  onCancel: () => void
}

// Adding can cover several days at once (one entry per day); editing is one day.
function SlotForm({ slot, members, onSave, onCancel }: FormProps) {
  const [kind, setKind] = useState<Kind>(slot?.kind ?? 'walk')
  const [label, setLabel] = useState(slot?.label ?? '')
  const [weekdays, setWeekdays] = useState<number[]>(slot ? [slot.weekday] : [])
  const [startTime, setStartTime] = useState(slot?.startTime ?? '07:00')
  const [endTime, setEndTime] = useState(slot?.endTime ?? '08:00')
  const [rotation, setRotation] = useState<string[]>(slot?.rotation ?? [])

  const toggleDay = (day: number) =>
    setWeekdays(slot ? [day] : weekdays.includes(day) ? weekdays.filter((d) => d !== day) : [...weekdays, day])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    await onSave({ kind, label, weekdays, startTime, endTime, rotation })
  }

  return (
    <form onSubmit={submit} className="card">
      <div className="row">
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="walk">{kindIcon.walk} Walk</option>
          <option value="feed">{kindIcon.feed} Feed</option>
        </select>
        <input placeholder="Name (optional), e.g. Morning walk" value={label} onChange={(e) => setLabel(e.target.value)} />
      </div>
      <div className="row">
        {weekdayNames.map((name, i) => (
          <label key={name}>
            <input
              type={slot ? 'radio' : 'checkbox'}
              checked={weekdays.includes(i + 1)}
              onChange={() => toggleDay(i + 1)}
            />
            {name.slice(0, 3)}
          </label>
        ))}
      </div>
      <div className="row">
        <label>
          From <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
        </label>
        <label>
          to <input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} />
        </label>
      </div>
      <div className="row">
        <span>Who:</span>
        {rotation.map((id, i) => (
          <span key={`${id}-${i}`} className="chip">
            {i + 1}. {members.find((m) => m.userId === id)?.name ?? 'former member'}{' '}
            <button type="button" onClick={() => setRotation(rotation.filter((_, j) => j !== i))}>
              ×
            </button>
          </span>
        ))}
        <select value="" onChange={(e) => e.target.value && setRotation([...rotation, e.target.value])}>
          <option value="">{rotation.length === 0 ? 'Add a walker…' : 'Add next in rotation…'}</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      {rotation.length > 1 && <p className="muted">They take turns week by week; #1 has the next one.</p>}
      {slot && <p className="muted">Saving resets this entry's upcoming walks/feeds that aren't done yet.</p>}
      <div className="row">
        <button type="submit" disabled={weekdays.length === 0}>
          Save
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
