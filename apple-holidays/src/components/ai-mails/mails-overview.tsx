'use client'

/**
 * AI Mails — every tracked email conversation (Mail Box, Tour Missing Details,
 * VN supplier requests) as a modern two-pane inbox: pulse + KPIs on top, a
 * filterable thread list, and the conversation with an AI reply composer.
 *
 * Fed by GET /api/ai-mails (read-only). Filtering is client-side over the
 * loaded window so chips and counters stay instant.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ElementType } from 'react'
import { useSession } from 'next-auth/react'
import {
  Search, RefreshCw, Inbox, MailWarning, MailOpen, CheckCheck, AlertTriangle, Users, Paperclip,
  Sparkles, X, ArrowDownWideNarrow, CalendarDays, Reply, Send, Mail,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  SOURCE_META, SOURCE_ORDER, STATE_META, STATE_ORDER, gradientFor, initials,
  type MailRow, type MailSource, type MailState, type MailsBoard,
} from '@/lib/ai-mails/shared'
import { isInCountryScope } from '@/lib/country-detection'
import { useFollowSidebarCountry } from '@/hooks/use-country-filter'
import { ChannelSwitch, type ChannelFilter } from '@/components/channel-switch'
import { canManageMailbox } from '@/lib/mailbox/access'
import type { UserRole } from '@prisma/client'
import ThreadView from './thread-view'
import { TeamCcDrawer, EmptyState } from './mail-bits'

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'custom'
type Sort = 'recent' | 'oldest' | 'attention'

const COUNTRY_FLAG: Record<string, string> = { VIETNAM: '🇻🇳', SRILANKA: '🇱🇰', SINGAPORE: '🇸🇬', MALAYSIA: '🇲🇾', SINGAPORE_MALAYSIA: '🇸🇬' }
const ATTENTION: Record<MailState, number> = { awaiting: 0, unread: 1, failed: 2, sent: 3, replied: 4 }

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function startOfDay(s: string) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
function addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x }

function windowFor(p: Preset, from: string, to: string): { start: Date; end: Date } {
  const today = startOfDay(ymd(new Date()))
  switch (p) {
    case 'today':     return { start: today, end: addDays(today, 1) }
    case 'yesterday': return { start: addDays(today, -1), end: today }
    case '30d':       return { start: addDays(today, -29), end: addDays(today, 1) }
    case 'custom':    return { start: startOfDay(from), end: addDays(startOfDay(to), 1) }
    default:          return { start: addDays(today, -6), end: addDays(today, 1) }
  }
}

function ago(s: string) {
  const ms = Date.now() - new Date(s).getTime()
  const m = Math.round(ms / 60000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.round(h / 24)
  if (d < 7) return `${d}d`
  return new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

/** The other side of the conversation, for the avatar and the name line. */
function counterparty(r: MailRow): { name: string; seed: string } {
  if (r.lastDirection === 'IN' && (r.lastFromName || r.lastFromAddress)) return { name: r.lastFromName || r.lastFromAddress!, seed: r.lastFromAddress || r.lastFromName! }
  const first = r.to[0] ?? ''
  return { name: r.guestName && r.source === 'missing' ? r.guestName : first || r.subject, seed: first || r.id }
}

export default function MailsOverview() {
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role as UserRole | undefined
  const canManage = role ? canManageMailbox(role) : false

  const [preset, setPreset] = useState<Preset>('7d')
  const [from, setFrom] = useState(() => ymd(addDays(new Date(), -6)))
  const [to, setTo] = useState(() => ymd(new Date()))
  const [board, setBoard] = useState<MailsBoard | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [teamOpen, setTeamOpen] = useState(false)

  const [q, setQ] = useState('')
  const [states, setStates] = useState<MailState[]>([])
  const [sources, setSources] = useState<MailSource[]>([])
  const [channel, setChannel] = useState<ChannelFilter>('')
  const [country, setCountry] = useState('')
  const [sort, setSort] = useState<Sort>('recent')
  useFollowSidebarCountry(c => setCountry(c === 'ALL' ? '' : c))

  // Deep links: /dashboard/ai-mails?id=<thread> and ?q=<booking ref / text>
  // (?q= opens on 30 days so an older reconfirmation / agenda mail still shows).
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const id = sp.get('id')
    if (id) setSelected(id)
    const dq = sp.get('q')?.trim()
    if (dq) { setQ(dq); setPreset('30d') }
  }, [])
  useEffect(() => {
    const url = new URL(window.location.href)
    if (selected) url.searchParams.set('id', selected); else url.searchParams.delete('id')
    window.history.replaceState(null, '', url.toString())
  }, [selected])

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const { start, end } = windowFor(preset, from, to)
      const r = await fetch(`/api/ai-mails?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`).then(x => x.json())
      if (!r.success) throw new Error(r.error || 'Could not load mails')
      setBoard(r.data)
    } catch (e) {
      if (!quiet) toast.error(e instanceof Error ? e.message : 'Could not load mails')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [preset, from, to])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true) }, 60_000)
    return () => clearInterval(t)
  }, [load])

  const syncAll = async () => {
    setSyncing(true)
    try {
      const r = await fetch('/api/ai-mails', { method: 'POST' }).then(x => x.json())
      if (!r.success) throw new Error(r.error || 'Sync failed')
      toast.success(r.message || 'Synced')
      await load(true)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sync failed')
    } finally { setSyncing(false) }
  }

  // Scope (country + channel) → chip counts → chip filters → search → sort.
  const scoped = useMemo(() => (board?.rows ?? []).filter(r => {
    if (country && !isInCountryScope(r.country, country)) return false
    if (channel && r.channel !== channel) return false
    return true
  }), [board, country, channel])

  const channelCounts = useMemo(() => {
    const base = (board?.rows ?? []).filter(r => !country || isInCountryScope(r.country, country))
    return { all: base.length, B2B: base.filter(r => r.channel === 'B2B').length, B2C: base.filter(r => r.channel === 'B2C').length }
  }, [board, country])

  const stateCounts = useMemo(() => {
    const c = Object.fromEntries(STATE_ORDER.map(s => [s, 0])) as Record<MailState, number>
    scoped.forEach(r => { c[r.state]++ })
    return c
  }, [scoped])
  const sourceCounts = useMemo(() => {
    const c = Object.fromEntries(SOURCE_ORDER.map(s => [s, 0])) as Record<MailSource, number>
    scoped.forEach(r => { c[r.source]++ })
    return c
  }, [scoped])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = scoped.filter(r => {
      if (states.length && !states.includes(r.state)) return false
      if (sources.length && !sources.includes(r.source)) return false
      if (needle) {
        const hay = [r.subject, r.bookingRef, r.guestName, r.agent, r.preview, r.sentByName, r.lastFromName, r.lastFromAddress, ...r.to, ...r.cc].join(' ').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
    const t = (r: MailRow) => new Date(r.lastMessageAt).getTime()
    if (sort === 'oldest') list.sort((a, b) => t(a) - t(b))
    else if (sort === 'attention') list.sort((a, b) => ATTENTION[a.state] - ATTENTION[b.state] || t(b) - t(a))
    else list.sort((a, b) => t(b) - t(a))
    return list
  }, [scoped, states, sources, q, sort])

  // Pulse: conversations active per day across the window.
  const pulse = useMemo(() => {
    if (!board) return []
    const s = startOfDay(ymd(new Date(board.start)))
    const e = new Date(board.end)
    const days: { day: string; label: string; total: number; attention: number }[] = []
    for (let d = s; d < e && days.length < 93; d = addDays(d, 1)) {
      days.push({ day: ymd(d), label: d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }), total: 0, attention: 0 })
    }
    const idx = new Map(days.map((d, i) => [d.day, i]))
    scoped.forEach(r => {
      const i = idx.get(ymd(new Date(r.lastMessageAt)))
      if (i == null) return
      days[i].total++
      if (r.state === 'awaiting' || r.state === 'unread') days[i].attention++
    })
    return days
  }, [board, scoped])
  const pulseMax = Math.max(1, ...pulse.map(p => p.total))

  const answeredPct = useMemo(() => {
    const withReplies = scoped.filter(r => r.replyCount > 0)
    if (!withReplies.length) return null
    return Math.round(withReplies.filter(r => r.state === 'replied').length / withReplies.length * 100)
  }, [scoped])

  const toggle = <T,>(list: T[], v: T, set: (x: T[]) => void) => set(list.includes(v) ? list.filter(x => x !== v) : [...list, v])
  const anyFilter = !!(q || states.length || sources.length)

  return (
    <div className="space-y-4">
      {/* ── Hero: pulse + KPIs ── */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-indigo-950 to-violet-900 text-white shadow-xl" data-theme-keep>
        <div className="pointer-events-none absolute -top-24 -right-16 w-80 h-80 rounded-full bg-fuchsia-500/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-10 w-96 h-72 rounded-full bg-sky-500/20 blur-3xl" />
        <div className="relative p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/80 ring-1 ring-white/15">
                <Sparkles className="w-3.5 h-3.5 text-fuchsia-300" /> AI-assisted mail desk
              </div>
              <h2 className="mt-2 text-2xl font-extrabold tracking-tight">
                {loading && !board ? 'Loading conversations…' : stateCounts.awaiting + stateCounts.unread > 0
                  ? <>{stateCounts.awaiting + stateCounts.unread} conversation{stateCounts.awaiting + stateCounts.unread === 1 ? '' : 's'} <span className="bg-gradient-to-r from-fuchsia-300 to-amber-200 bg-clip-text text-transparent">waiting on you</span></>
                  : <>All caught up <span className="bg-gradient-to-r from-emerald-300 to-sky-300 bg-clip-text text-transparent">✓</span></>}
              </h2>
              <p className="text-sm text-white/60 mt-0.5">Every mail the system sends — desk, reconfirmation, agenda, guest automations, alerts — kept as threads, with replies pulled from the mailbox.</p>
            </div>
            {/* Pulse */}
            <div className="min-w-[220px] flex-1 max-w-md">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-white/50 font-bold mb-1">
                <span>Activity pulse</span>
                <span className="flex items-center gap-2 normal-case tracking-normal font-medium">
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-violet-300" /> active</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-rose-400" /> needs you</span>
                </span>
              </div>
              <div className="flex items-end gap-[3px] h-16">
                {pulse.map(p => (
                  <div key={p.day} className="flex-1 min-w-[3px] h-full flex flex-col justify-end group relative" title={`${p.label}: ${p.total} active · ${p.attention} need a reply`}>
                    <div className="w-full rounded-t bg-violet-300/80 group-hover:bg-violet-200 transition-all relative overflow-hidden" style={{ height: `${Math.max(p.total ? 8 : 3, p.total / pulseMax * 100)}%`, opacity: p.total ? 1 : 0.25 }}>
                      {p.attention > 0 && <div className="absolute bottom-0 inset-x-0 bg-rose-400" style={{ height: `${p.attention / p.total * 100}%` }} />}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <Kpi icon={Inbox} label="Conversations" value={scoped.length} sub={`${scoped.reduce((n, r) => n + r.messageCount, 0)} mails`} grad="from-violet-400 to-indigo-400"
              active={!states.length} onClick={() => setStates([])} />
            <Kpi icon={MailWarning} label="Needs reply" value={stateCounts.awaiting} sub="they wrote last" grad="from-rose-400 to-pink-400"
              active={states.length === 1 && states[0] === 'awaiting'} onClick={() => setStates(['awaiting'])} pulse={stateCounts.awaiting > 0} />
            <Kpi icon={MailOpen} label="Unread" value={stateCounts.unread} sub={board ? `${board.unreadTotal} unread overall` : ''} grad="from-sky-400 to-cyan-300"
              active={states.length === 1 && states[0] === 'unread'} onClick={() => setStates(['unread'])} />
            <Kpi icon={CheckCheck} label="Answered" value={answeredPct == null ? '—' : `${answeredPct}%`} sub={`${stateCounts.replied} threads`} grad="from-emerald-400 to-teal-300"
              active={states.length === 1 && states[0] === 'replied'} onClick={() => setStates(['replied'])} />
            <Kpi icon={AlertTriangle} label="Failed" value={stateCounts.failed} sub="did not leave" grad="from-amber-400 to-orange-400"
              active={states.length === 1 && states[0] === 'failed'} onClick={() => setStates(['failed'])} />
          </div>
        </div>
      </section>

      {/* ── Toolbar ── */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm p-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-xl bg-slate-100 p-0.5">
          {([['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'], ['30d', '30 days'], ['custom', 'Custom']] as [Preset, string][]).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setPreset(k)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${preset === k ? 'bg-white text-violet-700 shadow' : 'text-slate-600 hover:text-slate-900'}`}>{l}</button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <CalendarDays className="w-4 h-4 text-slate-400" />
            <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} className="form-input !w-auto !py-1 !px-2 text-xs" />
            <span>→</span>
            <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} className="form-input !w-auto !py-1 !px-2 text-xs" />
          </div>
        )}
        <ChannelSwitch value={channel} onChange={setChannel} counts={channelCounts} />
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search subject, booking ref, guest, email, text…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-8 py-2 text-sm focus:bg-white focus:border-violet-300 focus:ring-4 focus:ring-violet-100 outline-none transition" />
          {q && <button type="button" onClick={() => setQ('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" aria-label="Clear search"><X className="w-4 h-4" /></button>}
        </div>
        <button type="button" onClick={() => setTeamOpen(true)} className="btn-secondary btn-sm" title="Who is copied on every mail">
          <Users className="w-3.5 h-3.5" /> CC Team
        </button>
        <button type="button" onClick={syncAll} disabled={syncing}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-violet-700 disabled:opacity-60 transition" title="Pull new replies from the mailbox">
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> {syncing ? 'Syncing…' : 'Sync mailbox'}
        </button>
      </section>

      {/* ── Two panes ── */}
      <section className="grid lg:grid-cols-[minmax(320px,400px)_1fr] gap-4 lg:h-[calc(100vh-190px)] lg:min-h-[620px]">
        {/* List */}
        <div className={`rounded-2xl border border-slate-200 bg-white shadow-sm flex flex-col min-h-0 overflow-hidden ${selected ? 'hidden lg:flex' : 'flex'} max-lg:h-[75vh]`}>
          <div className="shrink-0 p-3 border-b border-slate-100 space-y-2">
            <div className="flex flex-wrap gap-1">
              {STATE_ORDER.map(s => (
                <button key={s} type="button" onClick={() => toggle(states, s, setStates)} title={STATE_META[s].hint}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
                    states.includes(s) ? STATE_META[s].chip + ' ring-2 ring-offset-1 ring-violet-200' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${STATE_META[s].dot}`} /> {STATE_META[s].label} <span className="tabular-nums opacity-70">{stateCounts[s]}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {SOURCE_ORDER.filter(s => sourceCounts[s] > 0 || sources.includes(s)).map(s => (
                <button key={s} type="button" onClick={() => toggle(sources, s, setSources)} title={SOURCE_META[s].hint}
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${sources.includes(s) ? SOURCE_META[s].chip : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
                  {SOURCE_META[s].label} <span className="tabular-nums opacity-70">{sourceCounts[s]}</span>
                </button>
              ))}
              <div className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-500">
                <ArrowDownWideNarrow className="w-3.5 h-3.5" />
                <select value={sort} onChange={e => setSort(e.target.value as Sort)} className="bg-transparent border-0 p-0 pr-5 text-[11px] font-semibold text-slate-600 focus:ring-0">
                  <option value="recent">Newest</option>
                  <option value="attention">Needs me first</option>
                  <option value="oldest">Oldest</option>
                </select>
              </div>
            </div>
            {anyFilter && (
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>{rows.length} of {scoped.length}</span>
                <button type="button" onClick={() => { setQ(''); setStates([]); setSources([]) }} className="font-semibold text-violet-600 hover:underline">Clear filters</button>
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto">
            {loading && !board && Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="flex gap-3 p-3 border-b border-slate-100 animate-pulse">
                <div className="w-10 h-10 rounded-full bg-slate-200" />
                <div className="flex-1 space-y-2"><div className="h-3 bg-slate-200 rounded w-2/3" /><div className="h-2.5 bg-slate-100 rounded w-full" /><div className="h-2.5 bg-slate-100 rounded w-1/2" /></div>
              </div>
            ))}
            {board && rows.length === 0 && (
              <EmptyState icon={<Mail className="w-8 h-8" />} title={scoped.length ? 'Nothing matches these filters' : 'No mail threads in this window'}>
                {scoped.length ? 'Try clearing a chip or the search.' : 'Threads appear here when a mail is sent from Mail Box, Tour Missing Details or VN supplier requests.'}
              </EmptyState>
            )}
            {rows.map(r => <ThreadRow key={r.id} r={r} active={selected === r.id} onClick={() => setSelected(r.id)} />)}
            {board?.truncated && <p className="p-3 text-center text-[11px] text-amber-600">Showing the newest 1,500 threads — narrow the dates to see older ones.</p>}
          </div>
        </div>

        {/* Conversation */}
        <div className={`rounded-2xl border border-slate-200 bg-white shadow-sm min-h-0 overflow-hidden ${selected ? 'flex' : 'hidden lg:flex'} flex-col max-lg:h-[85vh]`}>
          {selected
            ? <ThreadView key={selected} id={selected} onBack={() => setSelected(null)} onChanged={() => load(true)} />
            : (
              <EmptyState icon={<Reply className="w-8 h-8" />} title="Pick a conversation">
                Open a thread to read every mail, see who is copied, get an <b>AI summary</b>, and reply — let AI write or polish it before you send.
                <div className="mt-4 grid grid-cols-3 gap-2 text-[11px] text-slate-500">
                  <Tip icon={Sparkles} text="Write reply from notes" />
                  <Tip icon={Users} text="Team CC on every mail" />
                  <Tip icon={Send} text="Stays in one thread" />
                </div>
              </EmptyState>
            )}
        </div>
      </section>

      <TeamCcDrawer open={teamOpen} onClose={() => setTeamOpen(false)} canManage={canManage} />
    </div>
  )
}

function Tip({ icon: Icon, text }: { icon: ElementType; text: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 flex flex-col items-center gap-1">
      <Icon className="w-4 h-4 text-violet-500" /> {text}
    </div>
  )
}

function Kpi({ icon: Icon, label, value, sub, grad, active, onClick, pulse = false }: {
  icon: ElementType; label: string; value: number | string; sub: string; grad: string; active: boolean; onClick: () => void; pulse?: boolean
}) {
  return (
    <button type="button" onClick={onClick}
      className={`group text-left rounded-2xl p-3 ring-1 transition backdrop-blur ${active ? 'bg-white/20 ring-white/40' : 'bg-white/[0.07] ring-white/10 hover:bg-white/[0.12]'}`}>
      <div className="flex items-center justify-between">
        <span className={`w-8 h-8 rounded-xl bg-gradient-to-br ${grad} grid place-items-center text-slate-900 shadow-lg relative`}>
          <Icon className="w-4 h-4" />
          {pulse && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-rose-400 ring-2 ring-indigo-950 animate-ping" />}
        </span>
        <span className="text-2xl font-extrabold tabular-nums">{value}</span>
      </div>
      <div className="mt-2 text-xs font-semibold text-white/90">{label}</div>
      <div className="text-[10px] text-white/50 truncate">{sub}</div>
    </button>
  )
}

function ThreadRow({ r, active, onClick }: { r: MailRow; active: boolean; onClick: () => void }) {
  const cp = counterparty(r)
  const st = STATE_META[r.state]
  const src = SOURCE_META[r.source]
  const bold = r.state === 'unread' || r.state === 'awaiting'
  return (
    <button type="button" onClick={onClick}
      className={`relative w-full text-left flex gap-3 px-3 py-3 border-b border-slate-100 transition ${
        active ? 'bg-gradient-to-r from-violet-50 to-fuchsia-50/40' : 'hover:bg-slate-50'}`}>
      {active && <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-gradient-to-b from-violet-500 to-fuchsia-500" />}
      <div className="relative">
        <span className={`w-10 h-10 rounded-full bg-gradient-to-br ${gradientFor(cp.seed)} text-white text-xs font-bold grid place-items-center shadow-sm`}>{initials(cp.name)}</span>
        <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white ${st.dot}`} title={st.label} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className={`truncate text-sm ${bold ? 'font-bold text-slate-900' : 'font-medium text-slate-700'}`}>{cp.name}</span>
          <span className={`shrink-0 text-[11px] tabular-nums ${bold ? 'text-violet-600 font-bold' : 'text-slate-400'}`}>{ago(r.lastMessageAt)}</span>
        </div>
        <div className={`truncate text-[13px] ${bold ? 'font-semibold text-slate-800' : 'text-slate-600'}`}>{r.subject || '(no subject)'}</div>
        <div className="truncate text-xs text-slate-400 mt-0.5">
          {r.lastDirection === 'OUT' && <span className="text-violet-500 font-medium">You: </span>}
          {r.preview || (r.error ? `⚠ ${r.error}` : '—')}
        </div>
        <div className="mt-1.5 flex items-center gap-1 flex-wrap">
          {r.bookingRef && (
            <span className="rounded-md bg-slate-100 text-slate-700 px-1.5 py-0.5 text-[10px] font-mono font-semibold">
              {r.country ? `${COUNTRY_FLAG[r.country] ?? ''} ` : ''}{r.bookingRef}
            </span>
          )}
          <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${src.chip}`}>{src.label}</span>
          {r.channel === 'B2C' && <span className="rounded-md bg-pink-100 text-pink-700 px-1.5 py-0.5 text-[10px] font-bold">B2C</span>}
          {r.state === 'awaiting' && <span className="rounded-md bg-rose-50 text-rose-600 border border-rose-200 px-1.5 py-0.5 text-[10px] font-bold">Needs reply</span>}
          {r.state === 'failed' && <span className="rounded-md bg-red-50 text-red-600 border border-red-200 px-1.5 py-0.5 text-[10px] font-bold">Failed</span>}
          <span className="ml-auto inline-flex items-center gap-1.5 text-[10px] text-slate-400">
            {r.hasAttachments && <Paperclip className="w-3 h-3" />}
            {r.cc.length > 0 && <span title={`CC: ${r.cc.join(', ')}`}>cc {r.cc.length}</span>}
            {r.messageCount > 1 && <span className="rounded-full bg-slate-200 text-slate-600 px-1.5 font-bold tabular-nums">{r.messageCount}</span>}
            {r.unreadReplies > 0 && <span className="rounded-full bg-sky-500 text-white px-1.5 font-bold tabular-nums">{r.unreadReplies}</span>}
          </span>
        </div>
      </div>
    </button>
  )
}
