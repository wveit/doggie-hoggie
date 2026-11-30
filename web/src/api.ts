export interface Me {
  user: { id: string; email: string; name: string; isAppAdmin: boolean; timezone: string | null }
  memberships: { groupId: string; role: 'admin' | 'walker'; name: string }[]
}

export interface Group {
  id: string
  name: string
  timezone: string
  requireTradeApproval: boolean
  role?: 'admin' | 'walker' | null
}

export interface Member {
  userId: string
  name: string
  email: string
  role: 'admin' | 'walker'
}

export interface Invitation {
  id: string
  email: string
  role: 'admin' | 'walker'
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText)
  return data as T
}

export type Kind = 'walk' | 'feed'

export interface Slot {
  id: string
  kind: Kind
  label: string
  weekday: number // 1 = Monday ... 7 = Sunday
  startTime: string // HH:MM in the group's time zone
  endTime: string
  rotation: string[]
  next: { date: string; assigneeId: string | null }
}

export interface Occurrence {
  id: string
  slotId: string | null
  extra: boolean
  kind: Kind
  label: string
  localDate: string
  startsAt: string
  endsAt: string
  assignee: { id: string; name: string } | null
  doneAt: string | null
  doneBy: { id: string; name: string } | null
  createdBy: string | null
}
