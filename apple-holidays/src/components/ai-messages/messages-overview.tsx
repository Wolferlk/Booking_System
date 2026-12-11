'use client'

/**
 * AI Messages — every WhatsApp message the system and the desk sent in a date
 * window (default: yesterday), with booking, guest, category, delivery status
 * (scheduled → sent → delivered → read, or failed + why), template and time.
 *
 * Click a message → the WhatsApp chat opens on that message (new tab).
 * ⓘ Details → delivery journey, template, full text and the chat around it.
 *
 * Fed by GET /api/ai-messages (read-only). All filtering is client-side over
 * the loaded window so chips and counters stay instant.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ElementType, ReactNode } from 'react'
import Link from 'next/link'
import {
  Check, CheckCheck, Clock, PauseCircle, AlertTriangle, RotateCcw, Reply, Search, SlidersHorizontal, X,
  Download, RefreshCw, Loader2, CalendarDays, ChevronLeft, ChevronRight, ExternalLink, Info, Copy,
  Paperclip, Bot, User, Timer, Layers, LayoutList, Table2, FlaskConical, FileText, Send, MessageCircle,
  ShieldAlert, Sparkles, Zap, AlertCircle, Users,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  AUDIENCE_META, CATEGORY_META, CATEGORY_ORDER, STATUS_ORDER, chatHref,
  type Audience, type CategoryKey, type MessageDetail, type MessagesBoard, type MessagesWindow, type MsgStatus, type SentMessage,
} from '@/lib/ai-messages/shared'
import { isB2cBooking, type BookingSource } from '@/lib/booking-source'
import { isInCountryScope } from '@/lib/country-detection'
import { useFollowSidebarCountry } from '@/hooks/use-country-filter'
import { ChannelSwitch, type ChannelFilter } from '@/components/channel-switch'
import AgendaReleasePanel from './agenda-release-panel'

/** B2B / B2C of the booking a message was filed under; null when it is not a booking (agent digest, driver board, unlinked chat). */
const channelOf = (m: SentMessage): BookingSource | null => (m.bookingRef ? (isB2cBooking(m.agent) ? 'B2C' : 'B2B') : null)

// ─── Meta ─────────────────────────────────────────────────────────────────────
const STATUS_META: Record<MsgStatus, { label: string; hint: string; icon: ElementType; chip: string; solid: string; text: string; rail: string }> = {
  read:      { label: 'Seen',      hint: 'Opened by the recipient (blue ticks)',                 icon: CheckCheck,    chip: 'bg-sky-50 text-sky-700 border-sky-200',             solid: 'bg-sky-500',     text: 'text-sky-600',     rail: 'bg-sky-500' },
  delivered: { label: 'Delivered', hint: 'Reached the phone, not opened yet',                    icon: CheckCheck,    chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', solid: 'bg-emerald-500', text: 'text-emerald-600', rail: 'bg-emerald-500' },
  sent:      { label: 'Sent',      hint: 'Accepted by WhatsApp — no delivery receipt yet',       icon: Check,         chip: 'bg-slate-100 text-slate-600 border-slate-300',      solid: 'bg-slate-400',   text: 'text-slate-500',   rail: 'bg-slate-400' },
  scheduled: { label: 'Scheduled', hint: 'Queued — goes out when the guest next replies',        icon: Clock,         chip: 'bg-amber-50 text-amber-700 border-amber-200',       solid: 'bg-amber-400',   text: 'text-amber-600',   rail: 'bg-amber-400' },
  held:      { label: 'Held',      hint: 'Held back for review before sending',                  icon: PauseCircle,   chip: 'bg-orange-50 text-orange-700 border-orange-200',    solid: 'bg-orange-400',  text: 'text-orange-600',  rail: 'bg-orange-400' },
  failed:    { label: 'Failed',    hint: 'WhatsApp could not deliver it — see the reason',       icon: AlertTriangle, chip: 'bg-red-50 text-red-600 border-red-200',             solid: 'bg-red-500',     text: 'text-red-600',     rail: 'bg-red-500' },
  retried:   { label: 'Retried',   hint: 'Failed, then sent again as a new message',             icon: RotateCcw,     chip: 'bg-zinc-100 text-zinc-600 border-zinc-300',         solid: 'bg-zinc-400',    text: 'text-zinc-500',    rail: 'bg-zinc-400' },
}

const COUNTRY_LABEL: Record<string, string> = { VIETNAM: 'Vietnam', SRILANKA: 'Sri Lanka', SINGAPORE: 'Singapore', MALAYSIA: 'Malaysia', SINGAPORE_MALAYSIA: 'SG / MY' }
const COUNTRY_FLAG: Record<string, string> = { VIETNAM: '🇻🇳', SRILANKA: '🇱🇰', SINGAPORE: '🇸🇬', MALAYSIA: '🇲🇾', SINGAPORE_MALAYSIA: '🇸🇬' }
const AUDIENCE_ORDER: Audience[] = ['guest', 'driver', 'agent', 'group', 'staff']

type Sort = 'time_desc' | 'time_asc' | 'ref' | 'status' | 'category'
type Group = 'none' | 'status' | 'category' | 'booking' | 'chat' | 'hour' | 'date' | 'template'
type View = 'cards' | 'table'

interface Filters {
  q: string
  statuses: MsgStatus[]
  categories: CategoryKey[]
  audiences: Audience[]
  country: string
  template: string          // '' | '__free' | '__unknown' | name
  origin: '' | 'auto' | 'desk'
  staff: string
  replied: '' | 'yes' | 'no'
  windowState: '' | 'open' | 'closed'
  failCode: string          // '' | code | 'unknown'
  media: boolean
  hideTests: boolean
  hourFrom: string
  hourTo: string
  sort: Sort
  group: Group
}
const EMPTY_FILTERS: Filters = {
  q: '', statuses: [], categories: [], audiences: [], country: '', template: '', origin: '', staff: '',
  replied: '', windowState: '', failCode: '', media: false, hideTests: false, hourFrom: '', hourTo: '',
  sort: 'time_desc', group: 'none',
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function shiftDay(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
function fmtDay(day: string, weekday = true) {
  const d = new Date(`${day}T12:00:00Z`)
  return d.toLocaleDateString('en-GB', { ...(weekday ? { weekday: 'short' } : {}), day: '2-digit', month: 'short', timeZone: 'UTC' })
}
function fmtTime(s: string | null | undefined) {
  if (!s) return '—'
  const d = new Date(s)
  return isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}
function fmtDT(s: string | null | undefined) {
  if (!s) return '—'
  const d = new Date(s)
  return isNaN(d.getTime()) ? '—' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}
function localDay(s: string) {
  const d = new Date(s)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** "4m", "2h 10m", "1d 3h". */
function gap(fromIso: string | null | undefined, toIso: string | null | undefined) {
  if (!fromIso || !toIso) return null
  const ms = new Date(toIso).getTime() - new Date(fromIso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  const m = Math.round(ms / 60000)
  if (m < 1) return '<1m'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`
  return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''}`
}
function csvCell(v: unknown) {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
function who(m: SentMessage) {
  return m.recipient || m.customerName || m.chatName || null
}
function templateLabel(m: SentMessage) {
  if (m.template.mode === 'free') return 'Free text'
  return m.template.name ?? 'Template (name not recorded)'
}
function templateKey(m: SentMessage) {
  if (m.template.mode === 'free') return '__free'
  return m.template.name ?? '__unknown'
}
function failKey(m: SentMessage) {
  return m.failure ? (m.failure.code != null ? String(m.failure.code) : 'unknown') : ''
}
function openChat(m: SentMessage) {
  window.open(chatHref(m), '_blank', 'noopener,noreferrer')
}

function Chip({ active, onClick, children, cls = '' }: { active: boolean; onClick: () => void; children: ReactNode; cls?: string }) {
  return (
    <button type="button" onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-all ${active ? `${cls || 'bg-emerald-600 text-white border-emerald-600'} ring-2 ring-emerald-400/50 shadow-sm` : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300 hover:text-slate-700'}`}>
      {children}
    </button>
  )
}

/** Ring gauge for the delivery rate. */
function Ring({ pct, size = 72 }: { pct: number; size?: number }) {
  const r = (size - 8) / 2
  const c = 2 * Math.PI * r
  const off = c * (1 - Math.max(0, Math.min(100, pct)) / 100)
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} strokeWidth="7" className="stroke-white/20" fill="none" />
      <circle cx={size / 2} cy={size / 2} r={r} strokeWidth="7" strokeLinecap="round" fill="none"
        className="stroke-white transition-all duration-700" strokeDasharray={c} strokeDashoffset={off} />
    </svg>
  )
}

/** WhatsApp-style ticks for a status. */
function Ticks({ s, className = 'w-3.5 h-3.5' }: { s: MsgStatus; className?: string }) {
  const m = STATUS_META[s]; const Icon = m.icon
  return <Icon className={`${className} ${m.text}`} />
}

// ═════════════════════════════════════════════════════════════════════════════
export default function MessagesOverview() {
  const [allMsgs, setMsgs] = useState<SentMessage[]>([])
  // B2B / B2C switch scopes the whole page. Messages not filed under a booking
  // (agent digests, driver board, unlinked chats) only show under All.
  const [channel, setChannel] = useState<ChannelFilter>('')
  const channelCounts = useMemo(() => ({
    all: allMsgs.length,
    B2B: allMsgs.filter(m => channelOf(m) === 'B2B').length,
    B2C: allMsgs.filter(m => channelOf(m) === 'B2C').length,
  }), [allMsgs])
  const msgs = useMemo(() => (channel ? allMsgs.filter(m => channelOf(m) === channel) : allMsgs), [allMsgs, channel])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [win, setWin] = useState<MessagesWindow | null>(null)
  const [meta, setMeta] = useState<{ truncated: boolean; receiptsLoaded: boolean }>({ truncated: false, receiptsLoaded: true })
  const [range, setRange] = useState<{ from: string; to: string } | null>(null)   // null = server default (yesterday)
  const [customOpen, setCustomOpen] = useState(false)
  const [customForm, setCustomForm] = useState({ from: '', to: '' })
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  // Start from the sidebar country and follow it; the Country box still narrows this page.
  useFollowSidebarCountry(c => setFilters(f => ({ ...f, country: c === 'ALL' ? '' : c })))
  const [advOpen, setAdvOpen] = useState(false)
  const [view, setView] = useState<View>('cards')
  const [openId, setOpenId] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [limit, setLimit] = useState(300)

  useEffect(() => {
    try { const v = localStorage.getItem('ai-messages:view'); if (v === 'cards' || v === 'table') setView(v) } catch {}
  }, [])
  const switchView = (v: View) => { setView(v); try { localStorage.setItem('ai-messages:view', v) } catch {} }

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (range) { qs.set('from', range.from); qs.set('to', range.to) }
      const res = await fetch(`/api/ai-messages?${qs}`).then(r => r.json())
      if (!res.success) throw new Error(res.error ?? 'Could not load messages')
      const data = res.data as MessagesBoard
      setMsgs(data.messages)
      setWin(data.window)
      setMeta({ truncated: data.truncated, receiptsLoaded: data.receiptsLoaded })
      setUpdatedAt(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load messages')
    } finally { if (!silent) setLoading(false) }
  }, [range])

  useEffect(() => { load() }, [load])

  // Viewing today → keep it fresh while messages are still going out.
  useEffect(() => {
    if (!win || win.to < win.today) return
    const iv = setInterval(() => load(true), 60_000)
    return () => clearInterval(iv)
  }, [win, load])

  useEffect(() => { setLimit(300) }, [filters, range])

  const setF = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters(f => ({ ...f, [k]: v }))
  const toggle = <T,>(k: 'statuses' | 'categories' | 'audiences', v: T) =>
    setFilters(f => {
      const arr = f[k] as unknown as T[]
      return { ...f, [k]: arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v] }
    })

  // ── Window presets ──────────────────────────────────────────────────────
  const from = win?.from ?? ''
  const to = win?.to ?? ''
  const singleDay = !!from && from === to
  const preset: 'yesterday' | 'today' | 'last7' | 'month' | 'custom' =
    !win ? 'yesterday'
      : singleDay && from === win.yesterday ? 'yesterday'
      : singleDay && from === win.today ? 'today'
      : from === shiftDay(win.today, -6) && to === win.today ? 'last7'
      : from === `${win.today.slice(0, 7)}-01` && to === win.today ? 'month'
      : 'custom'
  const go = (f: string, t: string) => { setRange({ from: f, to: t }); setOpenId(null) }
  const windowLabel = !win ? 'Loading…'
    : singleDay ? `${fmtDay(from)}${from === win.yesterday ? ' · Yesterday' : from === win.today ? ' · Today' : ''}`
    : `${fmtDay(from, false)} → ${fmtDay(to, false)}`

  // ── Scope (tests hidden or not) and KPIs ────────────────────────────────
  const scope = useMemo(() => (filters.hideTests ? msgs.filter(m => !m.isTest) : msgs), [msgs, filters.hideTests])
  const statusCount = useMemo(() => {
    const c = Object.fromEntries(STATUS_ORDER.map(s => [s, 0])) as Record<MsgStatus, number>
    for (const m of scope) c[m.status]++
    return c
  }, [scope])
  const total = scope.length
  const attempted = total - statusCount.scheduled - statusCount.held
  const reached = statusCount.delivered + statusCount.read
  const deliveryRate = attempted ? Math.round((reached / attempted) * 100) : 0
  const readRate = reached ? Math.round((statusCount.read / reached) * 100) : 0
  const replied = scope.filter(m => m.repliedAt).length
  const replyRate = attempted ? Math.round((replied / attempted) * 100) : 0
  const autoCount = scope.filter(m => CATEGORY_META[m.category].auto).length
  const chats = new Set(scope.map(m => m.phone)).size
  const bookingsReached = new Set(scope.map(m => m.bookingRef).filter(Boolean)).size
  const testCount = msgs.filter(m => m.isTest).length

  const catCount = useMemo(() => {
    const c = new Map<CategoryKey, SentMessage[]>()
    for (const m of scope) c.set(m.category, [...(c.get(m.category) ?? []), m])
    return c
  }, [scope])
  const audCount = useMemo(() => {
    const c = Object.fromEntries(AUDIENCE_ORDER.map(a => [a, 0])) as Record<Audience, number>
    for (const m of scope) c[m.audience]++
    return c
  }, [scope])
  const countries = useMemo(() => Array.from(new Set([...scope.map(m => m.country), filters.country].filter((x): x is string => !!x))).sort(), [scope, filters.country])
  const staffList = useMemo(() => {
    const c = new Map<string, number>()
    for (const m of scope) if (m.staff) c.set(m.staff, (c.get(m.staff) ?? 0) + 1)
    return Array.from(c, ([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n)
  }, [scope])
  const templates = useMemo(() => {
    const c = new Map<string, { key: string; label: string; n: number; reached: number; failed: number; inferred: number }>()
    for (const m of scope) {
      const key = templateKey(m)
      const t = c.get(key) ?? { key, label: templateLabel(m), n: 0, reached: 0, failed: 0, inferred: 0 }
      t.n++
      if (m.status === 'delivered' || m.status === 'read') t.reached++
      if (m.status === 'failed') t.failed++
      if (m.template.source === 'inferred') t.inferred++
      c.set(key, t)
    }
    return Array.from(c.values()).sort((a, b) => b.n - a.n)
  }, [scope])
  const failReasons = useMemo(() => {
    const c = new Map<string, { key: string; code: number | null; reason: string; n: number; retryable: boolean }>()
    for (const m of scope) {
      if (!m.failure || m.status !== 'failed') continue
      const key = failKey(m)
      const f = c.get(key) ?? { key, code: m.failure.code, reason: m.failure.reason, n: 0, retryable: m.failure.retryable }
      f.n++
      c.set(key, f)
    }
    return Array.from(c.values()).sort((a, b) => b.n - a.n)
  }, [scope])

  // ── Filtering ───────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase()
    const hf = filters.hourFrom === '' ? null : Number(filters.hourFrom)
    const ht = filters.hourTo === '' ? null : Number(filters.hourTo)
    const rows = scope.filter(m => {
      if (filters.statuses.length && !filters.statuses.includes(m.status)) return false
      if (filters.categories.length && !filters.categories.includes(m.category)) return false
      if (filters.audiences.length && !filters.audiences.includes(m.audience)) return false
      // SG / MY count as one group, as everywhere else in OPS.
      if (filters.country && !isInCountryScope(m.country, filters.country)) return false
      if (filters.template && templateKey(m) !== filters.template) return false
      if (filters.origin === 'auto' && !CATEGORY_META[m.category].auto) return false
      if (filters.origin === 'desk' && CATEGORY_META[m.category].auto) return false
      if (filters.staff && m.staff !== filters.staff) return false
      if (filters.replied === 'yes' && !m.repliedAt) return false
      if (filters.replied === 'no' && m.repliedAt) return false
      if (filters.windowState === 'open' && !m.windowOpen) return false
      if (filters.windowState === 'closed' && m.windowOpen) return false
      if (filters.failCode && failKey(m) !== filters.failCode) return false
      if (filters.media && !m.hasMedia) return false
      if (hf != null || ht != null) {
        const h = new Date(m.at).getHours()
        if (hf != null && h < hf) return false
        if (ht != null && h > ht) return false
      }
      if (q) {
        const hay = [m.bookingRef, m.fileLabel, m.customerName, m.chatName, m.recipient, m.staff, m.phone, m.preview, m.tag,
          m.template.name, m.failure?.reason, m.agent, CATEGORY_META[m.category].label]
          .filter(Boolean).join(' ').toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const t = (m: SentMessage) => new Date(m.at).getTime()
    rows.sort((a, b) => {
      switch (filters.sort) {
        case 'time_asc': return t(a) - t(b)
        case 'ref':      return (a.bookingRef ?? '~').localeCompare(b.bookingRef ?? '~') || t(b) - t(a)
        case 'status':   return STATUS_ORDER.indexOf(b.status) - STATUS_ORDER.indexOf(a.status) || t(b) - t(a)
        case 'category': return CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || t(b) - t(a)
        default:         return t(b) - t(a)
      }
    })
    return rows
  }, [scope, filters])

  const shown = filtered.slice(0, limit)

  const groups = useMemo(() => {
    if (filters.group === 'none') return [{ key: 'all', label: '', rows: shown }]
    const map = new Map<string, { key: string; label: string; rows: SentMessage[] }>()
    for (const m of shown) {
      let key: string; let label: string
      switch (filters.group) {
        case 'status':   key = m.status; label = STATUS_META[m.status].label; break
        case 'category': key = m.category; label = `${CATEGORY_META[m.category].emoji} ${CATEGORY_META[m.category].label}`; break
        case 'booking':  key = m.bookingRef ?? m.fileLabel ?? '—'; label = `${m.bookingRef ?? m.fileLabel ?? 'No booking'}${m.customerName ? ` · ${m.customerName}` : ''}`; break
        case 'chat':     key = m.phone; label = `+${m.phone}${who(m) ? ` · ${who(m)}` : ''}`; break
        case 'date':     key = localDay(m.at); label = fmtDay(localDay(m.at)); break
        case 'template': key = templateKey(m); label = templateLabel(m); break
        default: {       const h = new Date(m.at).getHours(); key = String(h).padStart(2, '0'); label = `${key}:00 – ${key}:59` }
      }
      if (!map.has(key)) map.set(key, { key, label, rows: [] })
      map.get(key)!.rows.push(m)
    }
    const arr = Array.from(map.values())
    if (filters.group === 'status') arr.sort((a, b) => STATUS_ORDER.indexOf(a.key as MsgStatus) - STATUS_ORDER.indexOf(b.key as MsgStatus))
    else if (filters.group === 'category') arr.sort((a, b) => CATEGORY_ORDER.indexOf(a.key as CategoryKey) - CATEGORY_ORDER.indexOf(b.key as CategoryKey))
    else if (filters.group === 'booking' || filters.group === 'chat' || filters.group === 'template') arr.sort((a, b) => b.rows.length - a.rows.length)
    else arr.sort((a, b) => b.key.localeCompare(a.key))
    return arr
  }, [shown, filters.group])

  // Hour strip (whole scope)
  const hours = useMemo(() => {
    const h = Array.from({ length: 24 }, () => ({ total: 0, read: 0, delivered: 0, failed: 0, other: 0 }))
    for (const m of scope) {
      const x = new Date(m.at).getHours()
      h[x].total++
      if (m.status === 'read') h[x].read++
      else if (m.status === 'delivered') h[x].delivered++
      else if (m.status === 'failed') h[x].failed++
      else h[x].other++
    }
    return h
  }, [scope])
  const maxHour = Math.max(1, ...hours.map(h => h.total))

  const activeAdv =
    (filters.audiences.length ? 1 : 0) + (filters.country ? 1 : 0) + (filters.template ? 1 : 0) + (filters.origin ? 1 : 0) +
    (filters.staff ? 1 : 0) + (filters.replied ? 1 : 0) + (filters.windowState ? 1 : 0) + (filters.failCode ? 1 : 0) +
    (filters.media ? 1 : 0) + (filters.hourFrom !== '' || filters.hourTo !== '' ? 1 : 0) +
    (filters.sort !== 'time_desc' ? 1 : 0) + (filters.group !== 'none' ? 1 : 0)
  const anyFilter = JSON.stringify({ ...filters, hideTests: false }) !== JSON.stringify(EMPTY_FILTERS)

  function exportCsv() {
    const head = ['Date', 'Time', 'Booking', 'Customer', 'Recipient', 'Chat name', 'Phone', 'Country', 'Channel', 'Category', 'Audience', 'Sent by',
      'Status', 'Sent at', 'Delivered at', 'Seen at', 'Failed code', 'Failure reason', 'Template', 'Template source', '24h window', 'Replied at', 'Test', 'Message']
    const lines = filtered.map(m => [
      localDay(m.at), fmtTime(m.at), m.bookingRef ?? m.fileLabel ?? '', m.customerName, m.recipient, m.chatName, `+${m.phone}`,
      m.country ? COUNTRY_LABEL[m.country] ?? m.country : '', channelOf(m) ?? '', CATEGORY_META[m.category].label, AUDIENCE_META[m.audience].label,
      m.staff ?? 'Automatic', STATUS_META[m.status].label, fmtDT(m.receipts?.sent), fmtDT(m.receipts?.delivered), fmtDT(m.receipts?.read),
      m.failure?.code ?? '', m.failure?.reason ?? '', templateLabel(m), m.template.source, m.windowOpen ? 'open' : 'closed',
      m.repliedAt ? fmtDT(m.repliedAt) : '', m.isTest ? 'yes' : '', m.preview,
    ].map(csvCell).join(','))
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `WhatsApp-Messages-${from}${to !== from ? `_to_${to}` : ''}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const openIdx = openId ? filtered.findIndex(m => m.id === openId) : -1
  const openMsg = openIdx >= 0 ? filtered[openIdx] : null

  const funnel = [
    { label: 'Sent', n: attempted, cls: 'bg-slate-500', icon: Send },
    { label: 'Delivered (incl. seen)', n: reached, cls: 'bg-emerald-500', icon: CheckCheck },
    { label: 'Seen', n: statusCount.read, cls: 'bg-sky-500', icon: CheckCheck },
    { label: 'Replied', n: replied, cls: 'bg-violet-500', icon: Reply },
  ]

  // ═══════════════════════════════════════════════════════════════════════
  return (
    <div className="space-y-5">
      {/* ── Window bar ── */}
      <div className="rounded-2xl bg-gradient-to-r from-emerald-500 via-green-600 to-teal-600 p-[1px] shadow-lg shadow-emerald-500/10">
        <div className="rounded-2xl bg-white px-4 py-3 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center"><CalendarDays className="w-4.5 h-4.5 text-emerald-600" /></div>
            <div>
              <p className="text-[10px] uppercase tracking-widest text-emerald-600 font-bold">WhatsApp sent</p>
              <div className="flex items-center gap-1">
                <button disabled={!singleDay || loading} onClick={() => go(shiftDay(from, -1), shiftDay(from, -1))} className="p-0.5 rounded hover:bg-slate-100 text-slate-500 disabled:opacity-30" title="Previous day"><ChevronLeft className="w-4 h-4" /></button>
                <span className="text-sm font-black text-slate-900 min-w-[150px] text-center">{windowLabel}</span>
                <button disabled={!singleDay || loading || (!!win && from >= win.today)} onClick={() => go(shiftDay(from, 1), shiftDay(from, 1))} className="p-0.5 rounded hover:bg-slate-100 text-slate-500 disabled:opacity-30" title="Next day"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {win && ([
              { k: 'yesterday', label: 'Yesterday', f: win.yesterday, t: win.yesterday },
              { k: 'today', label: 'Today', f: win.today, t: win.today },
              { k: 'last7', label: 'Last 7 days', f: shiftDay(win.today, -6), t: win.today },
              { k: 'month', label: 'This month', f: `${win.today.slice(0, 7)}-01`, t: win.today },
            ] as const).map(p => (
              <button key={p.k} onClick={() => go(p.f, p.t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${preset === p.k ? 'bg-emerald-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {p.label}
              </button>
            ))}
            <div className="relative">
              <button onClick={() => { setCustomForm({ from, to }); setCustomOpen(o => !o) }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${preset === 'custom' ? 'bg-emerald-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                Custom…
              </button>
              {customOpen && (
                <div className="absolute z-30 mt-2 left-0 bg-white rounded-xl border border-slate-200 shadow-xl p-3 w-64 space-y-2">
                  <div><label className="form-label !text-[10px]">From</label><input type="date" className="form-input h-8 text-xs" value={customForm.from} max={win?.today} onChange={e => setCustomForm(f => ({ ...f, from: e.target.value }))} /></div>
                  <div><label className="form-label !text-[10px]">To</label><input type="date" className="form-input h-8 text-xs" value={customForm.to} max={win?.today} onChange={e => setCustomForm(f => ({ ...f, to: e.target.value }))} /></div>
                  <p className="text-[10px] text-slate-400">Up to 31 days.</p>
                  <div className="flex gap-2">
                    <button className="flex-1 h-8 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-50" disabled={!customForm.from}
                      onClick={() => { go(customForm.from, customForm.to || customForm.from); setCustomOpen(false) }}>Apply</button>
                    <button className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-500" onClick={() => setCustomOpen(false)}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <ChannelSwitch value={channel} onChange={v => { setChannel(v); setOpenId(null) }} counts={channelCounts} accent="bg-emerald-600 text-white shadow" />

          <div className="ml-auto flex items-center gap-2">
            {updatedAt && <span className="text-[10px] text-slate-400 hidden md:inline">Updated {updatedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}{win && win.to >= win.today ? ' · live, every minute' : ''}</span>}
            <button onClick={exportCsv} disabled={!filtered.length} className="flex items-center gap-1.5 px-3 h-8 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold hover:bg-slate-200 disabled:opacity-40"><Download className="w-3.5 h-3.5" /> CSV</button>
            <button onClick={() => load()} disabled={loading} className="flex items-center gap-1.5 px-3 h-8 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold hover:bg-slate-200 disabled:opacity-40">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Refresh
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-600"><AlertCircle className="w-4 h-4" /> {error}</div>
      )}
      {meta.truncated && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-700"><AlertCircle className="w-4 h-4" /> This window has more messages than the board loads at once — the newest 6,000 are shown. Pick a shorter range to see them all.</div>
      )}

      {/* ── Confirmed agenda · D-3 — only TE-confirmed agendas reach the guest ── */}
      <AgendaReleasePanel channel={channel} />

      {/* ── KPI hero ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
        <div data-theme-keep className="col-span-2 rounded-2xl bg-gradient-to-br from-emerald-500 via-green-600 to-teal-700 p-4 text-white shadow-lg shadow-emerald-500/20 flex items-center gap-4">
          <div className="relative flex-shrink-0">
            <Ring pct={deliveryRate} />
            <span className="absolute inset-0 flex items-center justify-center text-lg font-black">{attempted ? `${deliveryRate}%` : '—'}</span>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-widest font-bold text-emerald-100">Delivery rate</p>
            <p className="text-3xl font-black leading-tight">{total}<span className="text-sm font-bold text-emerald-100"> messages</span></p>
            <p className="text-[11px] text-emerald-100">{chats} chats · {bookingsReached} bookings · {autoCount} automatic · {total - autoCount} by the desk</p>
          </div>
        </div>
        {(['read', 'delivered', 'sent', 'scheduled', 'failed'] as MsgStatus[]).map(s => {
          const m = STATUS_META[s]; const Icon = m.icon; const on = filters.statuses.includes(s)
          return (
            <button key={s} onClick={() => toggle('statuses', s)} title={`${m.hint} — click to filter`}
              className={`text-left rounded-2xl p-4 border transition-all ${on ? 'bg-white border-emerald-400 ring-2 ring-emerald-400/60' : 'bg-white border-slate-200 hover:border-slate-300'}`}>
              {/* QA #35: this tile counts delivered-but-not-opened only; the journey bar's
                  "Delivered" counts every message that reached the phone (seen included). */}
              <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1"><Icon className={`w-3 h-3 ${m.text}`} /> {s === 'delivered' ? 'Delivered · not seen yet' : m.label}</p>
              <p className={`text-3xl font-black mt-1 leading-none ${statusCount[s] ? m.text : 'text-slate-300'}`}>{statusCount[s]}</p>
              <div className="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden"><div className={`h-full ${m.solid}`} style={{ width: `${total ? (statusCount[s] / total) * 100 : 0}%` }} /></div>
              {s === 'delivered' && <p className="text-[10px] text-slate-400 mt-1.5">{reached} delivered in total ({statusCount.read} seen)</p>}
            </button>
          )
        })}
        <button onClick={() => setF('replied', filters.replied === 'yes' ? '' : 'yes')} title="Messages the person answered within 24 hours — click to filter"
          className={`text-left rounded-2xl p-4 border transition-all ${filters.replied === 'yes' ? 'bg-white border-emerald-400 ring-2 ring-emerald-400/60' : 'bg-white border-slate-200 hover:border-slate-300'}`}>
          <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1"><Reply className="w-3 h-3 text-violet-500" /> Replied</p>
          <p className={`text-3xl font-black mt-1 leading-none ${replied ? 'text-violet-600' : 'text-slate-300'}`}>{replied}</p>
          <p className="text-[10px] text-slate-400 mt-1.5">{replyRate}% reply rate · {readRate}% seen</p>
        </button>
      </div>

      {/* ── Funnel + hour strip ── */}
      <div className="grid lg:grid-cols-5 gap-3">
        <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-4">
          <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1 mb-3"><Zap className="w-3 h-3 text-emerald-500" /> Message journey</p>
          <div className="space-y-2">
            {funnel.map((f, i) => {
              const base = funnel[0].n || 1
              const pct = Math.round((f.n / base) * 100)
              const Icon = f.icon
              return (
                <div key={f.label} className="flex items-center gap-2">
                  <span className="w-20 text-[11px] font-bold text-slate-600 flex items-center gap-1"><Icon className="w-3 h-3 text-slate-400" /> {f.label}</span>
                  <div className="flex-1 h-6 rounded-lg bg-slate-100 overflow-hidden relative">
                    <div className={`h-full ${f.cls} transition-all duration-700 rounded-lg`} style={{ width: `${funnel[0].n ? Math.max(f.n ? 3 : 0, pct) : 0}%` }} />
                    <span className="absolute inset-y-0 left-2 flex items-center text-[11px] font-black text-white mix-blend-normal drop-shadow">{f.n}</span>
                  </div>
                  <span className="w-10 text-right text-[11px] font-bold text-slate-500 tabular-nums">{i === 0 ? '' : `${pct}%`}</span>
                </div>
              )
            })}
          </div>
          {(statusCount.failed + statusCount.retried) > 0 && (
            <button onClick={() => toggle('statuses', 'failed' as MsgStatus)} className="mt-3 w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-left hover:bg-red-100/60">
              <AlertTriangle className="w-4 h-4 text-red-500 flex-shrink-0" />
              <span className="text-[11px] text-red-700"><b>{statusCount.failed}</b> failed{statusCount.retried ? ` · ${statusCount.retried} retried` : ''} — click to see them</span>
            </button>
          )}
        </div>
        <div className="lg:col-span-3 rounded-2xl bg-white border border-slate-200 p-3">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1"><Timer className="w-3 h-3" /> Messages by hour <span className="normal-case font-normal">(your local time · click to filter)</span></p>
            {(filters.hourFrom !== '' || filters.hourTo !== '') && <button className="text-[10px] text-emerald-600 font-semibold" onClick={() => setFilters(f => ({ ...f, hourFrom: '', hourTo: '' }))}>Clear hour</button>}
          </div>
          <div className="flex items-end gap-[3px] h-24">
            {hours.map((h, i) => {
              const sel = filters.hourFrom !== '' && Number(filters.hourFrom) <= i && (filters.hourTo === '' || i <= Number(filters.hourTo))
              return (
                <button key={i} title={`${String(i).padStart(2, '0')}:00 — ${h.total} messages (${h.read} seen, ${h.delivered} delivered, ${h.failed} failed)`}
                  onClick={() => setFilters(f => (f.hourFrom === String(i) && f.hourTo === String(i) ? { ...f, hourFrom: '', hourTo: '' } : { ...f, hourFrom: String(i), hourTo: String(i) }))}
                  className={`flex-1 h-full flex flex-col justify-end rounded-sm ${sel ? 'bg-emerald-100' : 'hover:bg-slate-50'}`}>
                  <div className="w-full flex flex-col-reverse rounded-sm overflow-hidden" style={{ height: `${(h.total / maxHour) * 100}%` }}>
                    {h.read > 0 && <div className="bg-sky-500" style={{ flex: h.read }} />}
                    {h.delivered > 0 && <div className="bg-emerald-500" style={{ flex: h.delivered }} />}
                    {h.other > 0 && <div className="bg-slate-300" style={{ flex: h.other }} />}
                    {h.failed > 0 && <div className="bg-red-500" style={{ flex: h.failed }} />}
                  </div>
                </button>
              )
            })}
          </div>
          <div className="flex gap-[3px] mt-1">
            {hours.map((_, i) => <span key={i} className="flex-1 text-center text-[8px] text-slate-400">{i % 3 === 0 ? String(i).padStart(2, '0') : ''}</span>)}
          </div>
          <div className="flex flex-wrap gap-3 mt-2 text-[10px] text-slate-500">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-sky-500" /> Seen</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-emerald-500" /> Delivered · not seen</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-slate-300" /> Sent / scheduled</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-red-500" /> Failed</span>
          </div>
        </div>
      </div>

      {/* ── Category mosaic ── */}
      {catCount.size > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
          {CATEGORY_ORDER.filter(k => catCount.has(k)).map(k => {
            const rows = catCount.get(k)!
            const cm = CATEGORY_META[k]; const on = filters.categories.includes(k)
            const seg = (s: MsgStatus) => rows.filter(m => m.status === s).length
            const ok = seg('read') + seg('delivered')
            const tried = rows.length - seg('scheduled') - seg('held')
            return (
              <button key={k} onClick={() => toggle('categories', k)} title={`${cm.hint} — click to filter`}
                className={`text-left rounded-2xl p-3 border bg-white transition-all ${on ? 'border-emerald-400 ring-2 ring-emerald-400/60' : 'border-slate-200 hover:border-slate-300'}`}>
                <div className="flex items-center gap-1.5">
                  <span className="text-base leading-none">{cm.emoji}</span>
                  <span className="text-[11px] font-bold text-slate-700 truncate">{cm.label}</span>
                  <span className="ml-auto text-lg font-black text-slate-800">{rows.length}</span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden flex">
                  {STATUS_ORDER.map(s => { const n = seg(s); return n ? <div key={s} className={STATUS_META[s].solid} style={{ width: `${(n / rows.length) * 100}%` }} title={`${STATUS_META[s].label}: ${n}`} /> : null })}
                </div>
                <p className="text-[10px] text-slate-400 mt-1.5">
                  <span className="text-emerald-600 font-bold">{tried ? Math.round((ok / tried) * 100) : 0}%</span> delivered
                  {seg('failed') > 0 && <> · <span className="text-red-500 font-bold">{seg('failed')}</span> failed</>}
                </p>
              </button>
            )
          })}
        </div>
      )}

      {/* ── Insights ── */}
      {total > 0 && (
        <div className="grid lg:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-white border border-slate-200 p-3">
            <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1 mb-2"><ShieldAlert className="w-3 h-3 text-red-500" /> Why messages failed</p>
            {failReasons.length ? (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {failReasons.map(f => (
                  <button key={f.key} onClick={() => setF('failCode', filters.failCode === f.key ? '' : f.key)}
                    className={`w-full text-left rounded-xl border px-2.5 py-2 transition-all ${filters.failCode === f.key ? 'border-red-400 bg-red-50 ring-2 ring-red-300/50' : 'border-slate-200 hover:border-red-200 hover:bg-red-50/40'}`}>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-mono">{f.code ?? '—'}</span>
                      {!f.retryable && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">don&apos;t retry</span>}
                      <span className="ml-auto text-sm font-black text-red-600">{f.n}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-snug mt-1 line-clamp-2">{f.reason}</p>
                  </button>
                ))}
              </div>
            ) : <p className="text-xs text-slate-400 py-4 text-center">🎉 Nothing failed in this window</p>}
          </div>
          <div className="rounded-2xl bg-white border border-slate-200 p-3">
            <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1 mb-2"><FileText className="w-3 h-3 text-emerald-500" /> Templates used</p>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {templates.map(t => (
                <button key={t.key} onClick={() => setF('template', filters.template === t.key ? '' : t.key)}
                  className={`w-full text-left rounded-xl border px-2.5 py-2 transition-all ${filters.template === t.key ? 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-300/50' : 'border-slate-200 hover:border-emerald-200 hover:bg-emerald-50/40'}`}>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`text-[11px] font-bold truncate ${t.key === '__free' ? 'text-slate-500 italic' : 'text-slate-700 font-mono'}`}>{t.label}</span>
                    <span className="ml-auto text-sm font-black text-slate-800 flex-shrink-0">{t.n}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-slate-100 overflow-hidden flex">
                    <div className="bg-emerald-500" style={{ width: `${(t.reached / t.n) * 100}%` }} />
                    <div className="bg-red-500" style={{ width: `${(t.failed / t.n) * 100}%` }} />
                  </div>
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200 p-3">
            <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1 mb-2"><Users className="w-3 h-3 text-indigo-500" /> Who it went to · who sent it</p>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {AUDIENCE_ORDER.filter(a => audCount[a] > 0).map(a => (
                <Chip key={a} active={filters.audiences.includes(a)} onClick={() => toggle('audiences', a)}>
                  {AUDIENCE_META[a].emoji} {AUDIENCE_META[a].label} <span className="opacity-60">{audCount[a]}</span>
                </Chip>
              ))}
            </div>
            <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
              <button onClick={() => setFilters(f => ({ ...f, origin: f.origin === 'auto' ? '' : 'auto', staff: '' }))}
                className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] ${filters.origin === 'auto' ? 'bg-emerald-50 ring-1 ring-emerald-300' : 'hover:bg-slate-50'}`}>
                <Bot className="w-3.5 h-3.5 text-emerald-600" /><span className="font-bold text-slate-700">Automatic (system)</span><span className="ml-auto font-black text-slate-800">{autoCount}</span>
              </button>
              {staffList.map(s => (
                <button key={s.name} onClick={() => setFilters(f => ({ ...f, staff: f.staff === s.name ? '' : s.name, origin: '' }))}
                  className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] ${filters.staff === s.name ? 'bg-emerald-50 ring-1 ring-emerald-300' : 'hover:bg-slate-50'}`}>
                  <User className="w-3.5 h-3.5 text-slate-400" /><span className="font-semibold text-slate-600 truncate">{s.name}</span><span className="ml-auto font-black text-slate-800">{s.n}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Filter bar ── */}
      <div className="rounded-2xl bg-white border border-slate-200 p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <input className="form-input pl-8 h-9 text-xs w-full" placeholder="Search booking, guest, phone, message text, template, staff, failure reason…"
              value={filters.q} onChange={e => setF('q', e.target.value)} />
          </div>
          <button onClick={() => setAdvOpen(o => !o)}
            className={`flex items-center gap-1.5 px-3 h-9 rounded-lg border text-xs font-semibold ${advOpen || activeAdv ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            <SlidersHorizontal className="w-3.5 h-3.5" /> Advanced filters
            {activeAdv > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-600 text-white text-[10px] font-black inline-flex items-center justify-center">{activeAdv}</span>}
          </button>
          <div className="flex rounded-lg border border-slate-200 overflow-hidden">
            <button onClick={() => switchView('cards')} title="Cards" className={`px-2.5 h-9 ${view === 'cards' ? 'bg-emerald-600 text-white' : 'text-slate-500 hover:bg-slate-50'}`}><LayoutList className="w-4 h-4" /></button>
            <button onClick={() => switchView('table')} title="Table" className={`px-2.5 h-9 ${view === 'table' ? 'bg-emerald-600 text-white' : 'text-slate-500 hover:bg-slate-50'}`}><Table2 className="w-4 h-4" /></button>
          </div>
          {anyFilter && <button onClick={() => setFilters(f => ({ ...EMPTY_FILTERS, hideTests: f.hideTests }))} className="flex items-center gap-1 px-3 h-9 rounded-lg text-xs font-semibold text-red-500 hover:bg-red-50"><X className="w-3.5 h-3.5" /> Clear all</button>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] uppercase tracking-wide font-bold text-slate-400 mr-1">Status</span>
          {STATUS_ORDER.filter(s => statusCount[s] > 0 || filters.statuses.includes(s)).map(s => {
            const m = STATUS_META[s]; const Icon = m.icon
            return (
              <Chip key={s} active={filters.statuses.includes(s)} onClick={() => toggle('statuses', s)} cls={m.chip}>
                <Icon className="w-3 h-3" /> {m.label} <span className="opacity-60">{statusCount[s]}</span>
              </Chip>
            )
          })}
          {testCount > 0 && (
            <>
              <span className="w-px h-5 bg-slate-200 mx-1" />
              <Chip active={filters.hideTests} onClick={() => setF('hideTests', !filters.hideTests)} cls="bg-slate-100 text-slate-700 border-slate-300">
                <FlaskConical className="w-3 h-3" /> Hide test bookings <span className="opacity-60">{testCount}</span>
              </Chip>
            </>
          )}
        </div>

        {advOpen && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="form-label !text-[10px]">Category</label>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORY_ORDER.filter(k => catCount.has(k) || filters.categories.includes(k)).map(k => (
                  <Chip key={k} active={filters.categories.includes(k)} onClick={() => toggle('categories', k)} cls={CATEGORY_META[k].chip}>
                    {CATEGORY_META[k].emoji} {CATEGORY_META[k].label} <span className="opacity-60">{catCount.get(k)?.length ?? 0}</span>
                  </Chip>
                ))}
              </div>
            </div>
            <div>
              <label className="form-label !text-[10px]">Template</label>
              <select className="form-select h-8 text-xs" value={filters.template} onChange={e => setF('template', e.target.value)}>
                <option value="">Any template</option>
                {templates.map(t => <option key={t.key} value={t.key}>{t.label} ({t.n})</option>)}
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Sent by</label>
              <select className="form-select h-8 text-xs" value={filters.staff ? `staff:${filters.staff}` : filters.origin}
                onChange={e => { const v = e.target.value; setFilters(f => ({ ...f, origin: v.startsWith('staff:') ? '' : v as Filters['origin'], staff: v.startsWith('staff:') ? v.slice(6) : '' })) }}>
                <option value="">Anyone</option>
                <option value="auto">🤖 Automatic (system)</option>
                <option value="desk">🧑 Any staff member</option>
                {staffList.map(s => <option key={s.name} value={`staff:${s.name}`}>{s.name} ({s.n})</option>)}
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Country</label>
              <select className="form-select h-8 text-xs" value={filters.country} onChange={e => setF('country', e.target.value)}>
                <option value="">All countries</option>
                {countries.map(c => <option key={c} value={c}>{COUNTRY_FLAG[c] ?? ''} {COUNTRY_LABEL[c] ?? c}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Failure reason</label>
              <select className="form-select h-8 text-xs" value={filters.failCode} onChange={e => setF('failCode', e.target.value)}>
                <option value="">Any</option>
                {failReasons.map(f => <option key={f.key} value={f.key}>{f.code ?? 'No code'} · {f.reason.slice(0, 50)} ({f.n})</option>)}
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Reply</label>
              <select className="form-select h-8 text-xs" value={filters.replied} onChange={e => setF('replied', e.target.value as Filters['replied'])}>
                <option value="">Any</option>
                <option value="yes">💬 Replied within 24h</option>
                <option value="no">🔇 No reply</option>
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">24-hour window at send time</label>
              <select className="form-select h-8 text-xs" value={filters.windowState} onChange={e => setF('windowState', e.target.value as Filters['windowState'])}>
                <option value="">Any</option>
                <option value="open">🟢 Open (they wrote in the last 24h)</option>
                <option value="closed">⚪ Closed (template needed)</option>
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Hour sent (local)</label>
              <div className="flex items-center gap-1.5">
                <select className="form-select h-8 text-xs flex-1" value={filters.hourFrom} onChange={e => setF('hourFrom', e.target.value)}>
                  <option value="">From</option>
                  {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, '0')}:00</option>)}
                </select>
                <span className="text-slate-300">→</span>
                <select className="form-select h-8 text-xs flex-1" value={filters.hourTo} onChange={e => setF('hourTo', e.target.value)}>
                  <option value="">To</option>
                  {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, '0')}:59</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="form-label !text-[10px]">Sort by</label>
              <select className="form-select h-8 text-xs" value={filters.sort} onChange={e => setF('sort', e.target.value as Sort)}>
                <option value="time_desc">Time · latest first</option>
                <option value="time_asc">Time · earliest first</option>
                <option value="status">Status · failed first</option>
                <option value="category">Category</option>
                <option value="ref">Booking ref</option>
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Group by</label>
              <select className="form-select h-8 text-xs" value={filters.group} onChange={e => setF('group', e.target.value as Group)}>
                <option value="none">No grouping</option>
                <option value="status">Status</option>
                <option value="category">Category</option>
                <option value="booking">Booking</option>
                <option value="chat">Chat (phone)</option>
                <option value="template">Template</option>
                <option value="hour">Hour</option>
                <option value="date">Date</option>
              </select>
            </div>
            <div className="flex items-end">
              <Chip active={filters.media} onClick={() => setF('media', !filters.media)}><Paperclip className="w-3 h-3" /> With attachment</Chip>
            </div>
          </div>
        )}
      </div>

      {/* ── List ── */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2"><Layers className="w-4 h-4 text-emerald-500" /> {filtered.length === total ? `All ${total} messages` : `${filtered.length} of ${total} messages`}</h3>
        <p className="text-[10px] text-slate-400 hidden sm:block">Click a message to open its WhatsApp chat · ⓘ for the delivery journey</p>
      </div>

      {loading && !allMsgs.length ? (
        <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 text-emerald-500 animate-spin" /></div>
      ) : !filtered.length ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <MessageCircle className="w-10 h-10 text-slate-200 mx-auto mb-3" />
          <p className="text-slate-500 font-medium">{total ? 'No messages match these filters' : channel && allMsgs.length ? `No ${channel} messages in this window` : 'No WhatsApp messages were sent in this window'}</p>
          {anyFilter && <button onClick={() => setFilters(f => ({ ...EMPTY_FILTERS, hideTests: f.hideTests }))} className="mt-2 text-xs font-semibold text-emerald-600">Clear filters</button>}
        </div>
      ) : view === 'table' ? (
        <MessagesTable groups={groups} onOpen={setOpenId} />
      ) : (
        <div className="space-y-4">
          {groups.map(g => (
            <div key={g.key} className="space-y-2">
              {g.label && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs font-bold text-slate-700">{g.label}</span>
                  <span className="text-[10px] font-bold text-slate-600 bg-slate-200 px-1.5 py-0.5 rounded-full">{g.rows.length}</span>
                  <span className="flex-1 h-px bg-slate-200" />
                </div>
              )}
              {g.rows.map(m => <MessageRow key={m.id} m={m} onDetails={() => setOpenId(m.id)} />)}
            </div>
          ))}
        </div>
      )}

      {filtered.length > limit && (
        <div className="flex justify-center">
          <button onClick={() => setLimit(l => l + 300)} className="px-4 h-9 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50">
            Show more ({filtered.length - limit} left)
          </button>
        </div>
      )}

      {!meta.receiptsLoaded && (
        <p className="text-[10px] text-slate-400 text-center">Delivered / seen times are shown in each message&apos;s details for windows this large.</p>
      )}

      {openMsg && (
        <DetailModal
          m={openMsg}
          index={openIdx}
          total={filtered.length}
          onClose={() => setOpenId(null)}
          onPrev={openIdx > 0 ? () => setOpenId(filtered[openIdx - 1].id) : undefined}
          onNext={openIdx < filtered.length - 1 ? () => setOpenId(filtered[openIdx + 1].id) : undefined}
        />
      )}
    </div>
  )
}

// ─── Pieces ───────────────────────────────────────────────────────────────────
function StatusPill({ m }: { m: SentMessage }) {
  const sm = STATUS_META[m.status]; const Icon = sm.icon
  const at = m.status === 'read' ? m.receipts?.read : m.status === 'delivered' ? m.receipts?.delivered : m.status === 'failed' ? m.receipts?.failed : null
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${sm.chip}`} title={sm.hint}>
      <Icon className="w-3 h-3" /> {sm.label}{at && <span className="font-semibold opacity-80">· {fmtTime(at)}</span>}
    </span>
  )
}

function TemplateChip({ m }: { m: SentMessage }) {
  const free = m.template.mode === 'free'
  return (
    <span title={m.template.source === 'inferred'
      ? 'Worked out from the sender and the 24-hour window — messages do not store their template name'
      : 'Recorded on the message'}
      className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md border max-w-[220px] ${free ? 'bg-white text-slate-500 border-slate-200 italic' : 'bg-emerald-50/60 text-emerald-800 border-emerald-200 font-mono'}`}>
      <FileText className="w-2.5 h-2.5 flex-shrink-0" />
      <span className="truncate">{m.template.source === 'inferred' && !free ? '≈ ' : ''}{templateLabel(m)}</span>
    </span>
  )
}

function MessageRow({ m, onDetails }: { m: SentMessage; onDetails: () => void }) {
  const sm = STATUS_META[m.status]
  const cm = CATEGORY_META[m.category]
  const name = who(m)
  return (
    <div onClick={() => openChat(m)} role="link" title="Open this chat in WhatsApp"
      className="group relative bg-white rounded-2xl border border-slate-200 hover:border-emerald-300 hover:shadow-md hover:shadow-emerald-500/10 transition-all cursor-pointer overflow-hidden">
      <span className={`absolute left-0 top-0 bottom-0 w-1.5 ${sm.rail}`} />
      <div className="pl-5 pr-3 py-3 grid grid-cols-12 gap-x-3 gap-y-2 items-center">
        {/* time */}
        <div className="col-span-3 sm:col-span-2 lg:col-span-1">
          <p className="text-base font-black text-slate-800 leading-none tabular-nums">{fmtTime(m.at)}</p>
          <p className="text-[10px] text-slate-400 mt-1">{fmtDay(localDay(m.at), false)}</p>
        </div>
        {/* who */}
        <div className="col-span-9 sm:col-span-4 lg:col-span-3 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            {m.bookingRef
              ? <span className="font-mono text-xs font-black text-slate-800">{m.bookingRef}</span>
              : <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">{m.fileLabel ?? 'No booking'}</span>}
            {m.country && <span className="text-xs" title={COUNTRY_LABEL[m.country] ?? m.country}>{COUNTRY_FLAG[m.country] ?? ''}</span>}
            {channelOf(m) === 'B2C' && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-pink-50 text-pink-600 border border-pink-200" title="Aahaas storefront order">B2C</span>}
            {m.isTest && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-300">TEST</span>}
          </div>
          <p className="text-[11px] text-slate-700 font-semibold truncate">{name ?? <span className="text-slate-300 font-normal">—</span>}
            {m.customerName && m.recipient && m.recipient !== m.customerName && <span className="text-slate-400 font-normal"> · guest {m.customerName}</span>}
          </p>
          <p className="text-[10px] text-slate-400 font-mono truncate">+{m.phone}</p>
        </div>
        {/* category + status + template */}
        <div className="col-span-12 sm:col-span-6 lg:col-span-3 flex flex-wrap items-center gap-1.5">
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${cm.chip}`} title={cm.hint}>{cm.emoji} {cm.label}</span>
          <StatusPill m={m} />
          <TemplateChip m={m} />
          {m.repliedAt && <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200" title={`Replied ${fmtDT(m.repliedAt)}`}><Reply className="w-2.5 h-2.5" /> replied {gap(m.at, m.repliedAt)}</span>}
        </div>
        {/* message / failure */}
        <div className="col-span-12 lg:col-span-4 min-w-0">
          {m.failure && m.status === 'failed' ? (
            <p className="text-[11px] text-red-600 leading-snug line-clamp-2" title={m.failure.reason}>
              <AlertTriangle className="w-3 h-3 inline -mt-0.5" /> {m.failure.code != null && <b className="font-mono">{m.failure.code} · </b>}{m.failure.reason}
            </p>
          ) : (
            <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">
              {m.hasMedia && <Paperclip className="w-3 h-3 inline -mt-0.5 mr-0.5 text-slate-400" />}
              {m.preview || <span className="text-slate-300">(no text)</span>}
            </p>
          )}
          <p className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1">
            {m.staff ? <><User className="w-2.5 h-2.5" /> {m.staff}</> : <><Bot className="w-2.5 h-2.5" /> Automatic</>}
            <span>· {AUDIENCE_META[m.audience].emoji} {AUDIENCE_META[m.audience].label.replace(/s$/, '')}</span>
          </p>
        </div>
        {/* actions */}
        <div className="col-span-12 lg:col-span-1 flex lg:justify-end gap-1">
          <button onClick={e => { e.stopPropagation(); onDetails() }} title="Delivery journey and full message"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-500 text-[11px] font-semibold hover:bg-slate-50">
            <Info className="w-3 h-3" />
          </button>
          <button onClick={e => { e.stopPropagation(); openChat(m) }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-green-600 text-white text-[11px] font-bold shadow-sm hover:shadow-md">
            <MessageCircle className="w-3 h-3" /> Chat
          </button>
        </div>
      </div>
    </div>
  )
}

function MessagesTable({ groups, onOpen }: { groups: { key: string; label: string; rows: SentMessage[] }[]; onOpen: (id: string) => void }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="text-left px-3 py-2 font-bold">Time</th>
            <th className="text-left px-3 py-2 font-bold">Booking</th>
            <th className="text-left px-3 py-2 font-bold">Customer / recipient</th>
            <th className="text-left px-3 py-2 font-bold">Category</th>
            <th className="text-left px-3 py-2 font-bold">Status</th>
            <th className="text-left px-3 py-2 font-bold">Delivered</th>
            <th className="text-left px-3 py-2 font-bold">Seen</th>
            <th className="text-left px-3 py-2 font-bold">Template</th>
            <th className="text-left px-3 py-2 font-bold">Reason / message</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {groups.map(g => (
            <GroupRows key={g.key} label={g.label} rows={g.rows} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function GroupRows({ label, rows, onOpen }: { label: string; rows: SentMessage[]; onOpen: (id: string) => void }) {
  return (
    <>
      {label && (
        <tr className="bg-slate-50/70"><td colSpan={10} className="px-3 py-1.5 text-[11px] font-bold text-slate-700">{label} <span className="ml-1 text-[10px] text-slate-500 bg-slate-200 px-1.5 py-0.5 rounded-full">{rows.length}</span></td></tr>
      )}
      {rows.map(m => {
        const cm = CATEGORY_META[m.category]
        return (
          <tr key={m.id} onClick={() => openChat(m)} title="Open this chat in WhatsApp" className="border-t border-slate-100 hover:bg-emerald-50/40 cursor-pointer">
            <td className="px-3 py-2 tabular-nums whitespace-nowrap"><b className="text-slate-800">{fmtTime(m.at)}</b> <span className="text-slate-400">{fmtDay(localDay(m.at), false)}</span></td>
            <td className="px-3 py-2 whitespace-nowrap">{m.bookingRef ? <span className="font-mono font-black text-slate-800">{m.bookingRef}</span> : <span className="text-[10px] text-slate-400 uppercase">{m.fileLabel ?? '—'}</span>} {m.isTest && <span className="text-[9px] font-bold text-slate-400">TEST</span>}</td>
            <td className="px-3 py-2 max-w-[200px]"><p className="truncate font-semibold text-slate-700">{who(m) ?? '—'}</p><p className="text-[10px] font-mono text-slate-400">+{m.phone}</p></td>
            <td className="px-3 py-2 whitespace-nowrap"><span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${cm.chip}`}>{cm.emoji} {cm.label}</span></td>
            <td className="px-3 py-2 whitespace-nowrap"><StatusPill m={m} /></td>
            <td className="px-3 py-2 tabular-nums text-slate-500 whitespace-nowrap">{fmtTime(m.receipts?.delivered)}</td>
            <td className="px-3 py-2 tabular-nums text-slate-500 whitespace-nowrap">{fmtTime(m.receipts?.read)}</td>
            <td className="px-3 py-2"><TemplateChip m={m} /></td>
            <td className="px-3 py-2 max-w-[320px]">
              {m.failure && m.status === 'failed'
                ? <p className="text-red-600 truncate" title={m.failure.reason}>{m.failure.code != null && <b className="font-mono">{m.failure.code} · </b>}{m.failure.reason}</p>
                : <p className="text-slate-500 truncate" title={m.preview}>{m.preview}</p>}
            </td>
            <td className="px-3 py-2 whitespace-nowrap text-right">
              <button onClick={e => { e.stopPropagation(); onOpen(m.id) }} title="Delivery journey" className="p-1 rounded hover:bg-slate-100 text-slate-500"><Info className="w-3.5 h-3.5" /></button>
            </td>
          </tr>
        )
      })}
    </>
  )
}

// ─── Detail popup ─────────────────────────────────────────────────────────────
const HEADER_GRADIENT: Record<MsgStatus, string> = {
  read: 'from-sky-500 via-blue-500 to-indigo-600',
  delivered: 'from-emerald-500 via-green-600 to-teal-600',
  sent: 'from-slate-500 via-slate-600 to-slate-700',
  scheduled: 'from-amber-400 via-orange-400 to-amber-600',
  held: 'from-orange-400 via-orange-500 to-amber-600',
  failed: 'from-rose-600 via-red-600 to-fuchsia-700',
  retried: 'from-zinc-500 via-zinc-600 to-slate-700',
}

function DetailModal({ m, index, total, onClose, onPrev, onNext }: {
  m: SentMessage; index: number; total: number; onClose: () => void; onPrev?: () => void; onNext?: () => void
}) {
  const [detail, setDetail] = useState<MessageDetail | null>(null)
  const [dLoading, setDLoading] = useState(false)
  const [dError, setDError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setDetail(null); setDError(null); setDLoading(true)
    fetch(`/api/ai-messages?id=${encodeURIComponent(m.id)}`).then(r => r.json()).then(res => {
      if (!alive) return
      if (res.success) setDetail(res.data as MessageDetail)
      else setDError(res.error ?? 'Could not load the message')
    }).catch(() => alive && setDError('Could not load the message')).finally(() => alive && setDLoading(false))
    return () => { alive = false }
  }, [m.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && onPrev) onPrev()
      else if (e.key === 'ArrowRight' && onNext) onNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onPrev, onNext])

  const sm = STATUS_META[m.status]; const SIcon = sm.icon
  const cm = CATEGORY_META[m.category]
  const r = m.receipts
  const steps: { label: string; at: string | null; done: boolean; icon: ElementType; tone: string; note?: string }[] = [
    { label: 'Created', at: m.at, done: true, icon: Sparkles, tone: 'bg-slate-500', note: m.staff ? `by ${m.staff}` : 'by the system' },
    ...(m.status === 'scheduled' || m.status === 'held'
      ? [{ label: m.status === 'held' ? 'Held for review' : 'Waiting to send', at: null, done: true, icon: m.status === 'held' ? PauseCircle : Clock, tone: 'bg-amber-500', note: sm.hint }]
      : [
          { label: 'Sent', at: r?.sent ?? (m.status !== 'failed' ? m.at : null), done: m.status !== 'failed' || !!r?.sent, icon: Check, tone: 'bg-slate-500' },
          ...(m.status === 'failed' || m.status === 'retried'
            ? [{ label: m.status === 'retried' ? 'Failed — sent again' : 'Failed', at: r?.failed ?? null, done: true, icon: AlertTriangle, tone: 'bg-red-500', note: m.failure?.reason }]
            : [
                { label: 'Delivered', at: r?.delivered ?? null, done: m.status === 'delivered' || m.status === 'read', icon: CheckCheck, tone: 'bg-emerald-500' },
                { label: 'Seen', at: r?.read ?? null, done: m.status === 'read', icon: CheckCheck, tone: 'bg-sky-500' },
              ]),
        ]),
    { label: 'Replied', at: m.repliedAt, done: !!m.repliedAt, icon: Reply, tone: 'bg-violet-500', note: m.repliedAt ? undefined : 'No reply within 24 hours' },
  ]

  function copyText() {
    const text = detail?.body ?? m.preview
    navigator.clipboard.writeText(text).then(() => toast.success('Message copied')).catch(() => toast.error('Could not copy'))
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-sm" onClick={onClose}>
      <div className="relative w-full max-w-3xl max-h-[92vh] overflow-hidden rounded-3xl bg-white shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
        {/* header */}
        <div data-theme-keep className={`bg-gradient-to-r ${HEADER_GRADIENT[m.status]} px-5 py-4 text-white`}>
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/20 flex items-center justify-center text-xl flex-shrink-0">{cm.emoji}</div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] uppercase tracking-widest font-bold text-white/80">{cm.label} · {fmtDT(m.at)}</p>
              <p className="text-lg font-black leading-tight truncate">{m.bookingRef ?? m.fileLabel ?? 'No booking'}{who(m) ? ` · ${who(m)}` : ''}</p>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/20"><SIcon className="w-3 h-3" /> {sm.label}</span>
                <span className="text-[11px] font-mono text-white/90">+{m.phone}</span>
                {m.country && <span className="text-[11px] text-white/90">{COUNTRY_FLAG[m.country]} {COUNTRY_LABEL[m.country] ?? m.country}</span>}
                {m.isTest && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-white/25">TEST</span>}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button disabled={!onPrev} onClick={onPrev} className="p-1.5 rounded-lg hover:bg-white/20 disabled:opacity-30" title="Previous (←)"><ChevronLeft className="w-4 h-4" /></button>
              <span className="text-[10px] font-bold text-white/80 tabular-nums">{index + 1}/{total}</span>
              <button disabled={!onNext} onClick={onNext} className="p-1.5 rounded-lg hover:bg-white/20 disabled:opacity-30" title="Next (→)"><ChevronRight className="w-4 h-4" /></button>
              <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/20 ml-1" title="Close (Esc)"><X className="w-4 h-4" /></button>
            </div>
          </div>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {/* journey */}
          <div>
            <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 mb-2">Delivery journey</p>
            <div className="flex flex-wrap items-stretch gap-1.5">
              {steps.map((s, i) => {
                const Icon = s.icon
                const prev = i > 0 ? steps[i - 1].at : null
                return (
                  <div key={s.label} className="flex items-center gap-1.5">
                    {i > 0 && <span className="text-[9px] text-slate-400 font-semibold w-10 text-center">{gap(prev, s.at) ?? '→'}</span>}
                    <div className={`rounded-xl border px-2.5 py-2 min-w-[96px] ${s.done ? 'bg-white border-slate-200' : 'bg-slate-50 border-dashed border-slate-200 opacity-60'}`} title={s.note}>
                      <div className="flex items-center gap-1.5">
                        <span className={`w-5 h-5 rounded-full flex items-center justify-center ${s.done ? s.tone : 'bg-slate-300'}`}><Icon className="w-3 h-3 text-white" /></span>
                        <span className="text-[11px] font-bold text-slate-700">{s.label}</span>
                      </div>
                      <p className="text-[10px] text-slate-500 mt-1 tabular-nums">{s.at ? fmtDT(s.at) : s.done ? '' : 'not yet'}</p>
                      {s.note && <p className="text-[10px] text-slate-400 mt-0.5 line-clamp-2 max-w-[170px]">{s.note}</p>}
                    </div>
                  </div>
                )
              })}
            </div>
            {!r && m.waMessageId && m.status !== 'scheduled' && <p className="text-[10px] text-slate-400 mt-1.5">WhatsApp has not reported receipt times for this message yet.</p>}
          </div>

          {/* failure */}
          {m.failure && (
            <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-red-600 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Why it failed {m.failure.code != null && <span className="font-mono">· Meta {m.failure.code}</span>}</p>
              <p className="text-sm text-slate-800 mt-1 leading-relaxed">{m.failure.reason}</p>
              <p className="text-[11px] mt-1.5 font-semibold text-red-700">{m.failure.retryable ? 'You can retry from the WhatsApp chat (Retry on the message) or with “Retry all failed” in the inbox.' : 'Sending it again will not help — call the guest or wait for them to write first.'}</p>
            </div>
          )}

          {/* facts */}
          <div className="grid sm:grid-cols-2 gap-2">
            <Fact label="Category" value={<span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border ${cm.chip}`}>{cm.emoji} {cm.label}</span>} hint={cm.hint} />
            <Fact label="Sent to" value={`${AUDIENCE_META[m.audience].emoji} ${AUDIENCE_META[m.audience].label.replace(/s$/, '')}${m.recipient ? ` · ${m.recipient}` : ''}`} />
            <Fact label="Template" value={<TemplateChip m={m} />}
              hint={m.template.source === 'logged'
                ? (m.template.mode === 'free' ? 'Free text — Meta’s error 131047 confirms no template was used.' : 'Recorded on the message.')
                : m.template.mode === 'free' ? 'Free text — the 24-hour window was open, so no template was needed.' : 'Worked out from the sender: the 24-hour window was closed, so this sender uses its template.'} />
            <Fact label="24-hour window" value={m.windowOpen ? '🟢 Open — they wrote in the last 24h' : '⚪ Closed — only a template delivers'} />
            <Fact label="Sent by" value={m.staff ? `🧑 ${m.staff}` : `🤖 Automatic${m.tag ? ` (${m.tag})` : ''}`} />
            <Fact label="Booking" value={m.bookingRef ? `${m.bookingRef}${m.customerName ? ` · ${m.customerName}` : ''}${m.agent ? ` · ${m.agent}` : ''}` : m.fileLabel ?? '—'} />
          </div>

          {/* full message */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400">Message</p>
              <button onClick={copyText} className="text-[10px] font-semibold text-slate-500 hover:text-slate-700 flex items-center gap-1"><Copy className="w-3 h-3" /> Copy</button>
            </div>
            <div className="rounded-2xl bg-[#efeae2] p-3">
              <div className="ml-auto max-w-[90%] rounded-2xl rounded-tr-md bg-[#d9fdd3] px-3 py-2 shadow-[0_1px_1px_rgba(0,0,0,0.08)]">
                {dLoading ? <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                  : dError ? <p className="text-xs text-red-500">{dError}</p>
                  : <p className="text-[13px] text-slate-800 whitespace-pre-wrap break-words leading-relaxed">{detail?.body || m.preview || '(no text)'}</p>}
                {detail?.mediaUrl && (
                  <a href={detail.mediaUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline">
                    <Paperclip className="w-3 h-3" /> Open attachment{detail.mediaType ? ` (${detail.mediaType})` : ''} <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <p className="text-[10px] text-slate-500 text-right mt-1 flex items-center justify-end gap-1">{fmtTime(m.at)} <Ticks s={m.status} className="w-3.5 h-3.5" /></p>
              </div>
            </div>
          </div>

          {/* chat context */}
          {detail && detail.context.length > 1 && (
            <div>
              <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 mb-1.5">Around it in the chat</p>
              <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100">
                {detail.context.map(c => (
                  <div key={c.id} className={`flex items-start gap-2 px-3 py-1.5 text-[11px] ${c.self ? 'bg-emerald-50' : ''}`}>
                    <span className="w-24 flex-shrink-0 text-slate-400 tabular-nums">{fmtDT(c.at)}</span>
                    <span className={`w-5 flex-shrink-0 ${c.direction === 'inbound' ? 'text-blue-500' : 'text-emerald-600'}`}>{c.direction === 'inbound' ? '⬅' : '➡'}</span>
                    <span className={`flex-1 min-w-0 truncate ${c.self ? 'font-bold text-slate-800' : 'text-slate-600'}`}>{c.self ? 'This message' : c.preview || '(media)'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* footer */}
        <div className="border-t border-slate-100 px-5 py-3 flex flex-wrap items-center gap-2 bg-slate-50">
          <a href={chatHref(m)} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 h-9 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 text-white text-xs font-bold shadow-sm hover:shadow-md">
            <MessageCircle className="w-4 h-4" /> Open WhatsApp chat
          </a>
          {m.bookingRef && (
            <Link href={`/dashboard/bookings/${encodeURIComponent(m.bookingRef)}`} className="inline-flex items-center gap-1.5 px-4 h-9 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50">
              <FileText className="w-4 h-4" /> Open booking
            </Link>
          )}
          <span className="ml-auto text-[10px] text-slate-400 hidden sm:inline">← → to move · Esc to close</span>
        </div>
      </div>
    </div>
  )
}

function Fact({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2" title={hint}>
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <div className="text-xs font-semibold text-slate-700 mt-0.5">{value}</div>
      {hint && <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">{hint}</p>}
    </div>
  )
}
