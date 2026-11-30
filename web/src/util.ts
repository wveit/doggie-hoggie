import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, type Kind, type Member } from './api.ts'

export function useAction() {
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

export const kindIcon: Record<Kind, string> = { walk: '🦮', feed: '🍖' }

export const weekdayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

// Today's date (YYYY-MM-DD) in a time zone.
export const todayIn = (zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())

const utcDay = (date: string) => new Date(`${date}T00:00:00Z`)

export function addDays(date: string, n: number) {
  const d = utcDay(date)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export const formatDate = (date: string) =>
  utcDay(date).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })

// Times are shown in the viewer's zone (their setting, else the browser's).
export const formatTime = (iso: string, zone?: string) =>
  new Date(iso).toLocaleTimeString(undefined, { timeZone: zone, hour: 'numeric', minute: '2-digit' })

export function useMembers(groupId: string) {
  const [members, setMembers] = useState<Member[]>([])
  const reload = useCallback(async () => setMembers(await api<Member[]>('GET', `/api/groups/${groupId}/members`)), [groupId])
  useEffect(() => {
    reload().catch(() => undefined)
  }, [reload])
  return { members, reload }
}
