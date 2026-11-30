'use client'

import { Fragment, type ReactNode } from 'react'
import { toast } from 'sonner'
import { TEMP_SETUP_NEEDED, type SendRequest, type SendResult, type SessionStatus } from '@/lib/temp-wa/shared'

export type Api<T> = { success: boolean; data?: T; error?: string; message?: string }

export async function api<T>(url: string, init?: RequestInit): Promise<Api<T>> {
  try {
    const res = await fetch(url, {
      cache: 'no-store', ...init,
      ...(init?.body ? { headers: { 'Content-Type': 'application/json' } } : {}),
    })
    return await res.json()
  } catch {
    return { success: false, error: 'Network error. Check your connection and try again.' }
  }
}

export function errText(error?: string): string {
  if (error === TEMP_SETUP_NEEDED) return 'Temp WhatsApp tables are not created yet. An admin must run prisma/sql/apply-temp-whatsapp.sh on the server.'
  return error || 'Something went wrong'
}

/**
 * Sends one message. When the server asks (already sent / guest's quiet hours)
 * the desk confirms, and only then is it sent with that check waived.
 */
export async function sendWithConfirm(body: SendRequest): Promise<boolean> {
  let req = body
  for (let round = 0; round < 3; round++) {
    const res = await api<SendResult>('/api/temp-wa/send', { method: 'POST', body: JSON.stringify(req) })
    if (!res.success || !res.data) { toast.error(errText(res.error)); return false }
    if (res.data.ok) return true
    const ask = res.data
    if (!window.confirm(ask.message)) return false
    req = { ...req, confirm: { ...req.confirm, [ask.needsConfirm]: true } }
  }
  return false
}

export const localToday = () => new Date().toLocaleDateString('en-CA')
export const plusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

export const shortDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })

export const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

export function chatTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

export const STATUS_META: Record<SessionStatus, { label: string; dot: string; tone: string }> = {
  open:       { label: 'Connected',        dot: 'bg-emerald-500', tone: 'text-emerald-700' },
  connecting: { label: 'Connecting…',      dot: 'bg-amber-400 animate-pulse', tone: 'text-amber-700' },
  qr:         { label: 'Waiting for scan', dot: 'bg-sky-500 animate-pulse', tone: 'text-sky-700' },
  qr_expired: { label: 'QR expired',       dot: 'bg-slate-400', tone: 'text-slate-600' },
  stopped:    { label: 'Stopped',          dot: 'bg-slate-400', tone: 'text-slate-600' },
  logged_out: { label: 'Unlinked',         dot: 'bg-rose-500', tone: 'text-rose-700' },
  replaced:   { label: 'Opened elsewhere', dot: 'bg-orange-500', tone: 'text-orange-700' },
  banned:     { label: 'Blocked by WhatsApp', dot: 'bg-rose-600', tone: 'text-rose-700' },
  error:      { label: 'Error',            dot: 'bg-rose-500', tone: 'text-rose-700' },
}

/** WhatsApp's *bold*, _italic_ and ~strike~, line breaks kept. */
export function WaText({ text }: { text: string }) {
  const lines = text.split('\n')
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {formatLine(line)}
          {i < lines.length - 1 && <br />}
        </Fragment>
      ))}
    </>
  )
}

function formatLine(line: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g
  let last = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = re.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index))
    const inner = m[0].slice(1, -1)
    if (m[0][0] === '*') out.push(<strong key={k++}>{inner}</strong>)
    else if (m[0][0] === '_') out.push(<em key={k++}>{inner}</em>)
    else out.push(<s key={k++}>{inner}</s>)
    last = m.index + m[0].length
  }
  if (last < line.length) out.push(line.slice(last))
  return out
}

export function initials(name: string): string {
  const parts = name.replace(/[^A-Za-z0-9À-ɏ ]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '#'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

const GRADIENTS = [
  'from-emerald-400 to-teal-600', 'from-sky-400 to-blue-600', 'from-violet-400 to-purple-600',
  'from-amber-400 to-orange-600', 'from-rose-400 to-pink-600', 'from-lime-400 to-green-600',
]
export function gradientFor(key: string): string {
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return GRADIENTS[h % GRADIENTS.length]
}
