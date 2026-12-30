'use client'

/**
 * Complaints hub — one live board for every guest complaint, whichever way it
 * reached us: AI calls, feedback forms, WhatsApp chats. Opens on today.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import {
  AlarmClock, BellRing, CalendarDays, CheckCircle2, ChevronDown, Eye, Flame, Inbox, LayoutGrid, List,
  Loader2, Mail, RefreshCw, Radar, Search, Settings2, Sparkles, Timer, Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountryFlag } from '@/components/ui/country-flag'
import { useFollowSidebarCountry, isSgMyCountry } from '@/hooks/use-country-filter'
import {
  categoryLabel, COMPLAINT_COUNTRY_PICKS, SOURCE_META,
  type Complaint, type ComplaintCountryPick, type ComplaintSource, type ComplaintStats, type ComplaintStatus,
} from '@/lib/complaints/types'
import {
  ago, fmtMinutes, Pill, RateRing, SEV_STYLE, SlaRing, SOURCE_ICON, SOURCE_STYLE, STATUS_STYLE,
} from './ui'
import ComplaintDrawer from './complaint-drawer'
import ComplaintsSettings from './complaints-settings'

type Team = { id: string; name: string; color: string }
interface Payload {
  ready: boolean
  from: string
  to: string
  today: string
  /** "All" chip: every date. */
  allDates?: boolean
  /** Window start (ISO): a complaint raised before it is a pending one from an earlier day. */
  windowStart?: string
  /** Pending complaints from earlier days are on the board (window ends today). */
  pendingMerged?: boolean
  pendingCount?: number
  /** Which section this payload is: complaints or guest requests. */
  kind?: 'complaint' | 'request'
  /** False until the database has the kind column (requests then read as complaints). */
  requestsReady?: boolean
  kindCounts?: { complaint: number; request: number }
  items: Complaint[]
  carried: Complaint[]
  stats: ComplaintStats | null
  byCountry?: Record<ComplaintCountryPick, number>
  testCount?: number
  teams: Team[]
  canManage: boolean
  autoAlert?: boolean
  digest?: { enabled: boolean; hour: number; minute: number }
}

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom'
type StatusFilter = 'ALL' | 'ACTIVE' | ComplaintStatus

const shift = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10)
}
const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })

export default function ComplaintsBoard() {
  const params = useSearchParams()
  const [preset, setPreset] = useState<Preset>(params.get('date') ? 'custom' : 'today')
  const [customFrom, setCustomFrom] = useState(params.get('date') ?? '')
  const [customTo, setCustomTo] = useState(params.get('date') ?? '')
  // Complaints, or guest requests from the AI WhatsApp chat (2026-12-18).
  const [kind, setKind] = useState<'complaint' | 'request'>(params.get('kind') === 'request' ? 'request' : 'complaint')
  const [source, setSource] = useState<ComplaintSource | 'ALL'>('ALL')
  const [status, setStatus] = useState<StatusFilter>('ALL')
  const [severity, setSeverity] = useState<'' | 'high' | 'medium' | 'low'>('')
  const [team, setTeam] = useState('')
  const linkedCountry = COMPLAINT_COUNTRY_PICKS.some(c => c.id === params.get('country'))
  const [country, setCountry] = useState<ComplaintCountryPick | ''>(
    linkedCountry ? (params.get('country') as ComplaintCountryPick) : '')
  // Start from the sidebar country and follow it (a ?country= link wins on open).
  useFollowSidebarCountry(c => setCountry(c === 'ALL' ? '' : isSgMyCountry(c) ? 'SGMY' : c as ComplaintCountryPick),
    { keepInitial: linkedCountry })
  // Complaints on test-register bookings are hidden unless switched on (not kept between visits).
  const [showTests, setShowTests] = useState(false)
  const [q, setQ] = useState('')
  const [qDebounced, setQDebounced] = useState('')
  const [view, setView] = useState<'board' | 'list'>('board')
  const [data, setData] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [openId, setOpenId] = useState<string | null>(params.get('open'))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sortOpen, setSortOpen] = useState(false)
  const [showCarried, setShowCarried] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const known = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(new Set())

  useEffect(() => { const t = setTimeout(() => setQDebounced(q), 300); return () => clearTimeout(t) }, [q])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])

  const range = useMemo(() => {
    const today = data?.today ?? new Date().toISOString().slice(0, 10)
    switch (preset) {
      case 'yesterday': return { from: shift(today, -1), to: shift(today, -1) }
      case '7d': return { from: shift(today, -6), to: today }
      case '30d': return { from: shift(today, -29), to: today }
      case 'all': return { from: 'all', to: today }
      case 'custom': return { from: customFrom || today, to: customTo || customFrom || today }
      default: return { from: today, to: today }
    }
  }, [preset, customFrom, customTo, data?.today])

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const sp = range.from === 'all' ? new URLSearchParams({ range: 'all' }) : new URLSearchParams({ from: range.from, to: range.to })
    if (kind === 'request') sp.set('kind', 'request')
    if (source !== 'ALL') sp.set('source', source)
    if (status !== 'ALL') sp.set('status', status)
    if (severity) sp.set('severity', severity)
    if (team) sp.set('team', team)
    if (country) sp.set('country', country)
    if (showTests) sp.set('tests', 'include')
    if (qDebounced.trim()) sp.set('q', qDebounced.trim())
    try {
      const res = await fetch(`/api/complaints?${sp}`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const p = json.data as Payload
      // New since the last look → toast + glow.
      const ids = new Set(p.items.map(i => i.id))
      if (known.current) {
        const added = p.items.filter(i => !known.current!.has(i.id) && i.status === 'OPEN')
        if (added.length && quiet) {
          const noun = kind === 'request' ? 'guest request' : 'complaint'
          setFresh(new Set(added.map(a => a.id)))
          toast.warning(added.length === 1 ? `New ${noun}: ${added[0].title}` : `${added.length} new ${noun}s`, {
            action: { label: 'Open', onClick: () => setOpenId(added[0].id) },
          })
        }
      }
      known.current = ids
      setData(p)
    } catch (err) {
      if (!quiet) toast.error(err instanceof Error ? err.message : 'Could not load complaints')
    } finally {
      setLoading(false)
    }
  }, [range.from, range.to, kind, source, status, severity, team, country, showTests, qDebounced])

  useEffect(() => { known.current = null; void load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(true) }, 60_000)
    return () => clearInterval(t)
  }, [load])

  const scan = async () => {
    setScanning(true)
    try {
      const res = await fetch('/api/complaints/scan', { method: 'POST' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const r = json.data as { ready: boolean; added: { calls: number; forms: number; whatsapp: number; callRecheck?: number }; notified: number; errors: string[]; skipped?: string }
      if (!r.ready) toast.info('Tables are not created yet — see the setup note.')
      else if (r.skipped) toast.info(`Scan skipped: ${r.skipped}`)
      else {
        const n = r.added.calls + (r.added.callRecheck ?? 0) + r.added.forms + r.added.whatsapp
        toast.success(n ? `Found ${n} new complaint${n > 1 ? 's' : ''} (${r.added.calls + (r.added.callRecheck ?? 0)} call · ${r.added.forms} form · ${r.added.whatsapp} WhatsApp)` : 'All caught up — nothing new')
        if (r.errors.length) toast.warning(r.errors.join(' · '))
      }
      await load(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Scan failed')
    } finally {
      setScanning(false)
    }
  }

  const quickAck = async (c: Complaint) => {
    setBusyId(c.id)
    try {
      const res = await fetch(`/api/complaints/${c.id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ack' }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Acknowledged — the team can see you are on it')
      await load(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not acknowledge')
    } finally {
      setBusyId(null)
    }
  }

  const stats = data?.stats
  const teamsById = useMemo(() => new Map((data?.teams ?? []).map(t => [t.id, t])), [data?.teams])
  const items = data?.items ?? []
  const rate = stats?.total ? Math.round((stats.resolved / stats.total) * 100) : 100
  const allDates = preset === 'all'
  const singleDay = !allDates && range.from === range.to
  const rangeLabel = allDates ? 'All dates'
    : singleDay
    ? (range.from === data?.today ? `Today · ${nice(range.from)}` : nice(range.from))
    : `${nice(range.from)} → ${nice(range.to)}`
  /** Raised before the window and still not resolved — shown under the current day. */
  const windowStartMs = data?.windowStart ? Date.parse(data.windowStart) : null
  const pendingSince = (c: Complaint): boolean =>
    !allDates && !!data?.pendingMerged && windowStartMs !== null && c.status !== 'RESOLVED' && Date.parse(c.raisedAt) < windowStartMs

  const isRequests = kind === 'request'
  const columns: { id: ComplaintStatus; label: string; hint: string; icon: React.ComponentType<{ className?: string }> }[] = isRequests
    ? [
        { id: 'OPEN', label: 'New requests', hint: 'Nobody has picked these up', icon: Inbox },
        { id: 'ACKNOWLEDGED', label: 'In progress', hint: 'Someone is arranging it', icon: Eye },
        { id: 'RESOLVED', label: 'Done', hint: 'Arranged / answered', icon: CheckCircle2 },
      ]
    : [
        { id: 'OPEN', label: 'Needs attention', hint: 'Nobody has picked these up', icon: Flame },
        { id: 'ACKNOWLEDGED', label: 'In progress', hint: 'Acknowledged — being fixed', icon: Eye },
        { id: 'RESOLVED', label: 'Resolved', hint: 'Closed with a resolution', icon: CheckCircle2 },
      ]

  return (
    <div className="space-y-5">
      {/* ── Complaints | Guest requests ──────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm">
          {([
            ['complaint', 'Complaints', Flame, 'Something went wrong or the guest is unhappy'],
            ['request', 'Guest requests', Inbox, 'The guest asks us to arrange, change or send something (AI WhatsApp chat)'],
          ] as const).map(([k, label, Icon, hint]) => {
            const n = data?.kindCounts?.[k]
            const off = k === 'request' && data?.requestsReady === false
            return (
              <button key={k} type="button" disabled={off} title={off ? 'Needs a one-time database step — ask your admin' : hint}
                onClick={() => { setKind(k); setStatus('ALL') }}
                className={cn('inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-40',
                  kind === k
                    ? (k === 'request' ? 'bg-sky-600 text-white shadow' : 'bg-rose-600 text-white shadow')
                    : 'text-slate-600 hover:bg-slate-100')}>
                <Icon className="h-4 w-4" />{label}
                {n !== undefined && !off && (
                  <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-black', kind === k ? 'bg-white/25' : 'bg-slate-100 text-slate-700')}>{n}</span>
                )}
              </button>
            )
          })}
        </div>
        {isRequests && (
          <span className="text-xs text-slate-500">Requests guests made in the AI WhatsApp chat — arrange, change, send. Not counted as complaints.</span>
        )}
        {!isRequests && data?.requestsReady && data.canManage && (
          <button type="button" onClick={() => setSortOpen(true)}
            title="Let the AI re-read WhatsApp items filed as complaints and move the ones that are only requests"
            className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-100">
            <Inbox className="h-3.5 w-3.5" /> Sort existing WhatsApp items
          </button>
        )}
      </div>
      {sortOpen && <SortRequestsDialog onClose={() => setSortOpen(false)} onMoved={() => load(true)} />}

      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section data-theme-keep className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-indigo-950 to-rose-900 text-white shadow-xl">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-fuchsia-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-1/3 h-72 w-72 rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-6 p-6 lg:flex-row lg:items-center">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[.18em] text-white/60">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-400" />
              </span>
              {isRequests ? 'Guest requests · live' : 'Complaint radar · live'}
            </div>
            <h2 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">{rangeLabel}</h2>
            <p className="mt-1 text-sm text-white/70">
              {!stats ? 'Loading…'
                : !stats.total ? isRequests ? 'No guest requests in this window.' : 'No guest complaints in this window. 🌤️'
                  : stats.open ? `${stats.open} waiting for someone to pick up · ${stats.high} high severity`
                    : 'Everything here has an owner. Keep closing them out.'}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                { label: 'Total', value: stats?.total ?? '–', icon: Inbox, tone: 'text-white' },
                { label: 'Open', value: stats?.open ?? '–', icon: Flame, tone: 'text-rose-300', onClick: () => setStatus('OPEN') },
                { label: 'In progress', value: stats?.acknowledged ?? '–', icon: Eye, tone: 'text-amber-300', onClick: () => setStatus('ACKNOWLEDGED') },
                { label: 'Resolved', value: stats?.resolved ?? '–', icon: CheckCircle2, tone: 'text-emerald-300', onClick: () => setStatus('RESOLVED') },
                { label: 'Time to ack', value: fmtMinutes(stats?.medianAckMin), icon: Timer, tone: 'text-cyan-300' },
              ].map(k => (
                <button key={k.label} type="button" onClick={k.onClick} disabled={!k.onClick}
                  className="group rounded-2xl border border-white/10 bg-white/5 px-3 py-2.5 text-left backdrop-blur transition hover:bg-white/10 disabled:cursor-default">
                  <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-white/55"><k.icon className="h-3.5 w-3.5" />{k.label}</div>
                  <div className={cn('mt-0.5 text-2xl font-extrabold', k.tone)}>{k.value}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-5">
            <RateRing value={rate} />
            <div className="flex flex-col gap-2 text-xs">
              <button type="button" onClick={() => setSettingsOpen(true)}
                className={cn('flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition hover:bg-white/10',
                  data?.autoAlert ? 'border-emerald-400/40 bg-emerald-400/10' : 'border-white/15 bg-white/5')}>
                <BellRing className="h-4 w-4" />
                <span><b>Instant alerts</b><br /><span className="text-white/60">{data?.autoAlert ? 'On — team gets mail + WhatsApp' : 'Off — set up teams'}</span></span>
              </button>
              <button type="button" onClick={() => setSettingsOpen(true)}
                className={cn('flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition hover:bg-white/10',
                  data?.digest?.enabled ? 'border-cyan-400/40 bg-cyan-400/10' : 'border-white/15 bg-white/5')}>
                <Mail className="h-4 w-4" />
                <span><b>Morning brief</b><br /><span className="text-white/60">
                  {data?.digest?.enabled
                    ? `Daily ${String(data.digest.hour).padStart(2, '0')}:${String(data.digest.minute).padStart(2, '0')} to team + boss`
                    : 'Off — 06:00 digest'}</span></span>
              </button>
              <div className="flex gap-2">
                <button type="button" onClick={scan} disabled={scanning || data?.ready === false}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-2 font-semibold text-slate-900 shadow hover:bg-slate-100 disabled:opacity-60">
                  {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radar className="h-4 w-4" />} Scan now
                </button>
                <button type="button" onClick={() => setSettingsOpen(true)} title="Teams, alerts & digest"
                  className="rounded-xl border border-white/20 bg-white/10 px-2.5 py-2 hover:bg-white/20">
                  <Settings2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Pulse of the day */}
        {singleDay && stats && (
          <div className="relative border-t border-white/10 px-6 pb-4 pt-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px] uppercase tracking-wider text-white/50">
              <span>Pulse of the day</span>
              <span className="flex items-center gap-3 normal-case tracking-normal">
                <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-rose-400" />High</span>
                <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-amber-300" />Medium</span>
                <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-sky-300" />Low</span>
              </span>
            </div>
            <div className="flex h-14 items-end gap-[3px]">
              {stats.hourly.map(h => {
                const total = h.high + h.medium + h.low
                const max = Math.max(1, ...stats.hourly.map(x => x.high + x.medium + x.low))
                return (
                  <div key={h.hour} className="group relative flex flex-1 flex-col justify-end" title={`${String(h.hour).padStart(2, '0')}:00 — ${total} ${isRequests ? 'request' : 'complaint'}${total === 1 ? '' : 's'}`}>
                    <div className="flex flex-col-reverse overflow-hidden rounded-t" style={{ height: `${Math.max(total ? 14 : 4, (total / max) * 100)}%` }}>
                      {total ? <>
                        <div className="bg-sky-300" style={{ flex: h.low }} />
                        <div className="bg-amber-300" style={{ flex: h.medium }} />
                        <div className="bg-rose-400" style={{ flex: h.high }} />
                      </> : <div className="h-full bg-white/10" />}
                    </div>
                    {h.hour % 3 === 0 && <span className="mt-1 text-center text-[9px] text-white/40">{String(h.hour).padStart(2, '0')}</span>}
                    {h.hour % 3 !== 0 && <span className="mt-1 text-[9px]">&nbsp;</span>}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>

      {data?.ready === false && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <b>Almost ready.</b> The complaints tables are not created on this database yet. Run
          <code className="mx-1 rounded bg-amber-100 px-1.5 py-0.5">bash prisma/sql/apply-ops-complaints.sh</code>
          (two additive CREATE TABLE IF NOT EXISTS). Collection starts within 2 minutes after that.
        </div>
      )}

      {/* ── Source cards ─────────────────────────────────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button type="button" onClick={() => setSource('ALL')}
          className={cn('rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md',
            source === 'ALL' ? 'border-slate-900 ring-2 ring-slate-900/10' : 'border-slate-200')}>
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white"><Sparkles className="h-4 w-4" /></span>
            <span className="text-3xl font-extrabold text-slate-900">{stats?.total ?? '–'}</span>
          </div>
          <div className="mt-2 text-sm font-semibold text-slate-800">All channels</div>
          <div className="text-xs text-slate-500">{isRequests ? 'Every guest request in one place' : 'Every complaint in one place'}</div>
        </button>
        {(['AI_CALL', 'FORM', 'WHATSAPP'] as ComplaintSource[]).map(s => {
          const Icon = SOURCE_ICON[s]
          const st = SOURCE_STYLE[s]
          const n = stats?.bySource[s] ?? 0
          const all = (data?.items ?? []).filter(i => i.source === s)
          const resolved = all.filter(i => i.status === 'RESOLVED').length
          return (
            <button key={s} type="button" onClick={() => setSource(source === s ? 'ALL' : s)}
              className={cn('relative overflow-hidden rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md',
                source === s ? `border-transparent ring-2 ${st.ring}` : 'border-slate-200')}>
              <div className={cn('absolute inset-x-0 top-0 h-1 bg-gradient-to-r', st.grad)} />
              <div className="flex items-center justify-between">
                <span data-theme-keep className={cn('flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br text-white', st.grad)}><Icon className="h-4 w-4" /></span>
                <span className="text-3xl font-extrabold text-slate-900">{stats ? n : '–'}</span>
              </div>
              <div className="mt-2 text-sm font-semibold text-slate-800">{SOURCE_META[s].label}</div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${all.length ? (resolved / all.length) * 100 : 0}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-slate-500">{all.length ? `${resolved} of ${all.length} resolved` : 'Nothing here'}</div>
            </button>
          )
        })}
      </div>

      {/* ── Toolbar ──────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
          {(['today', 'yesterday', '7d', '30d', 'all'] as Preset[]).map(p => (
            <button key={p} type="button" onClick={() => setPreset(p)}
              className={cn('rounded-lg px-2.5 py-1 text-xs font-semibold transition', preset === p ? 'bg-white text-slate-900 shadow' : 'text-slate-500 hover:text-slate-800')}>
              {p === 'today' ? 'Today' : p === 'yesterday' ? 'Yesterday' : p === '7d' ? '7 days' : p === '30d' ? '30 days' : 'All'}
            </button>
          ))}
          <label className={cn('flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold', preset === 'custom' ? 'bg-white shadow' : 'text-slate-500')}>
            <CalendarDays className="h-3.5 w-3.5" />
            <input type="date" value={customFrom} max={data?.today}
              onChange={e => { setCustomFrom(e.target.value); setCustomTo(c => (c && c >= e.target.value ? c : e.target.value)); setPreset('custom') }}
              className="w-[118px] bg-transparent text-xs outline-none" />
            {preset === 'custom' && <>
              <span>→</span>
              <input type="date" value={customTo} min={customFrom} max={data?.today}
                onChange={e => setCustomTo(e.target.value)} className="w-[118px] bg-transparent text-xs outline-none" />
            </>}
          </label>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1" title="Country">
          <button type="button" onClick={() => setCountry('')}
            className={cn('rounded-lg px-2.5 py-1 text-xs font-semibold transition', !country ? 'bg-white text-slate-900 shadow' : 'text-slate-500 hover:text-slate-800')}>
            All countries
          </button>
          {COMPLAINT_COUNTRY_PICKS.filter(c => c.id !== 'NONE' || country === 'NONE' || (data?.byCountry?.NONE ?? 0) > 0).map(c => (
            <button key={c.id} type="button" onClick={() => setCountry(country === c.id ? '' : c.id)} title={c.label}
              className={cn('flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition',
                country === c.id ? 'bg-white text-slate-900 shadow' : 'text-slate-500 hover:text-slate-800')}>
              {c.flag ? <CountryFlag country={c.flag} className="h-3 w-4 rounded-sm" /> : <span className="text-[11px]">🌐</span>}
              <span>{c.id === 'NONE' ? 'No country' : c.id === 'SGMY' ? 'SG/MY' : c.id === 'VIETNAM' ? 'VN' : 'SL'}</span>
              {data?.byCountry && (
                <span className={cn('rounded-full px-1.5 text-[10px] font-bold', country === c.id ? 'bg-slate-900 text-white' : 'bg-white/70 text-slate-600')}>
                  {data.byCountry[c.id]}
                </span>
              )}
            </button>
          ))}
        </div>

        <button type="button" onClick={() => setShowTests(v => !v)}
          title={showTests ? 'Test-booking complaints are shown — click to hide them' : 'Complaints on bookings marked as test bookings are hidden — click to show them'}
          className={cn('flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition',
            showTests ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 text-slate-500 hover:bg-slate-50')}>
          <span className={cn('relative h-3.5 w-6 rounded-full transition', showTests ? 'bg-amber-500' : 'bg-slate-300')}>
            <span className={cn('absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all', showTests ? 'left-3' : 'left-0.5')} />
          </span>
          Test bookings
          {(data?.testCount ?? 0) > 0 && (
            <span className={cn('rounded-full px-1.5 text-[10px] font-bold', showTests ? 'bg-amber-600 text-white' : 'bg-slate-200 text-slate-600')}>{data!.testCount}</span>
          )}
        </button>

        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search booking, guest, phone, words…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-sm outline-none focus:border-indigo-300 focus:bg-white" />
        </div>

        <div className="flex items-center gap-1">
          {([['ALL', 'All'], ['ACTIVE', 'Needs action'], ['OPEN', 'Open'], ['ACKNOWLEDGED', 'In progress'], ['RESOLVED', 'Resolved']] as [StatusFilter, string][]).map(([v, l]) => (
            <button key={v} type="button" onClick={() => setStatus(v)}
              className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold transition',
                status === v ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>{l}</button>
          ))}
        </div>

        <select value={severity} onChange={e => setSeverity(e.target.value as typeof severity)}
          className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700">
          <option value="">Any severity</option><option value="high">🔴 High</option><option value="medium">🟠 Medium</option><option value="low">🔵 Low</option>
        </select>
        <select value={team} onChange={e => setTeam(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700">
          <option value="">Every team</option>
          {(data?.teams ?? []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          <option value="__none">Unassigned</option>
        </select>

        <div className="ml-auto flex items-center gap-1 rounded-xl bg-slate-100 p-1">
          <button type="button" onClick={() => setView('board')} title="Board"
            className={cn('rounded-lg p-1.5', view === 'board' ? 'bg-white shadow' : 'text-slate-500')}><LayoutGrid className="h-4 w-4" /></button>
          <button type="button" onClick={() => setView('list')} title="List"
            className={cn('rounded-lg p-1.5', view === 'list' ? 'bg-white shadow' : 'text-slate-500')}><List className="h-4 w-4" /></button>
          <button type="button" onClick={() => load()} title="Refresh" className="rounded-lg p-1.5 text-slate-500 hover:text-slate-800">
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* ── Carried over ─────────────────────────────────────────────────── */}
      {!!data?.carried.length && (
        <div className="rounded-2xl border border-orange-200 bg-orange-50/70">
          <button type="button" onClick={() => setShowCarried(v => !v)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm">
            <AlarmClock className="h-4 w-4 text-orange-600" />
            <b className="text-orange-900">{data.carried.length} still open from earlier days</b>
            <span className="text-orange-700/80">— not part of this window, but nobody has closed them</span>
            <ChevronDown className={cn('ml-auto h-4 w-4 text-orange-700 transition', showCarried && 'rotate-180')} />
          </button>
          {showCarried && (
            <div className="grid gap-2 px-3 pb-3 sm:grid-cols-2 xl:grid-cols-3">
              {data.carried.map(c => (
                <ComplaintCard key={c.id} c={c} now={now} team={c.team ? teamsById.get(c.team) : undefined}
                  onOpen={() => setOpenId(c.id)} onAck={() => quickAck(c)} busy={busyId === c.id} showDate />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Pending from earlier days, now on the board ────────────────────── */}
      {!allDates && !!data?.pendingMerged && !!data.pendingCount && (
        <div className="flex items-center gap-2 rounded-2xl border border-orange-200 bg-orange-50/70 px-4 py-2.5 text-sm">
          <AlarmClock className="h-4 w-4 text-orange-600" />
          <b className="text-orange-900">{data.pendingCount} pending from earlier days</b>
          <span className="text-orange-700/80">— still not resolved, so they are listed under today (tagged “Pending since”)</span>
          <button type="button" onClick={() => { setPreset('all'); setStatus('ACTIVE') }}
            className="ml-auto rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-orange-800 ring-1 ring-orange-200 hover:bg-orange-100">
            All pending →
          </button>
        </div>
      )}

      {/* ── Board / list ─────────────────────────────────────────────────── */}
      {loading && !data ? (
        <div className="grid gap-4 lg:grid-cols-3">{[0, 1, 2].map(i => <div key={i} className="h-72 animate-pulse rounded-2xl bg-slate-100" />)}</div>
      ) : !items.length ? (
        <EmptyState requests={isRequests} filtered={source !== 'ALL' || status !== 'ALL' || !!severity || !!team || !!country || !!q} />
      ) : view === 'board' ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {columns.map(col => {
            const list = items.filter(i => i.status === col.id)
            const st = STATUS_STYLE[col.id]
            return (
              <div key={col.id} className="flex min-h-[200px] flex-col rounded-2xl border border-slate-200 bg-slate-50/70">
                <div className="flex items-center gap-2 px-4 pb-2 pt-3">
                  <span className={cn('h-2 w-2 rounded-full', st.dot)} />
                  <col.icon className={cn('h-4 w-4', st.head)} />
                  <span className={cn('text-sm font-bold', st.head)}>{col.label}</span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-slate-700 shadow-sm">{list.length}</span>
                  <span className="ml-auto hidden text-[11px] text-slate-400 xl:inline">{col.hint}</span>
                </div>
                <div className="flex flex-1 flex-col gap-2 px-2.5 pb-3">
                  {list.map(c => (
                    <ComplaintCard key={c.id} c={c} now={now} team={c.team ? teamsById.get(c.team) : undefined}
                      fresh={fresh.has(c.id)} onOpen={() => setOpenId(c.id)} onAck={() => quickAck(c)} busy={busyId === c.id}
                      showDate={!singleDay || pendingSince(c)} pending={pendingSince(c)} />
                  ))}
                  {!list.length && (
                    <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-200 py-8 text-xs text-slate-400">
                      {col.id === 'OPEN' ? 'Nothing waiting 🎉' : 'Empty'}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr><th className="px-3 py-2">Complaint</th><th className="px-3 py-2">Guest</th><th className="px-3 py-2">Channel</th>
                <th className="px-3 py-2">Team</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Raised</th></tr>
            </thead>
            <tbody>
              {items.map(c => {
                const Icon = SOURCE_ICON[c.source]
                const t = c.team ? teamsById.get(c.team) : undefined
                return (
                  <tr key={c.id} onClick={() => setOpenId(c.id)} className="cursor-pointer border-t border-slate-100 hover:bg-indigo-50/40">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className={cn('h-8 w-1 rounded-full', SEV_STYLE[c.severity].stripe)} />
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">{c.title}</div>
                          <div className="text-xs text-slate-500">{categoryLabel(c.category)}{c.repeatCount > 1 ? ` · said ${c.repeatCount}×` : ''}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs"><div className="font-semibold text-slate-800">{c.bookingRef ?? '—'}</div><div className="text-slate-500">{c.guestName ?? ''}</div></td>
                    <td className="px-3 py-2.5"><Pill className={SOURCE_STYLE[c.source].chip}><Icon className="h-3 w-3" />{SOURCE_META[c.source].short}</Pill></td>
                    <td className="px-3 py-2.5 text-xs">{t ? <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: t.color }} />{t.name}</span> : <span className="text-slate-400">—</span>}</td>
                    <td className="px-3 py-2.5"><Pill className={STATUS_STYLE[c.status].pill}>{c.status === 'ACKNOWLEDGED' ? 'In progress' : c.status === 'OPEN' ? 'Open' : 'Resolved'}</Pill></td>
                    <td className="px-3 py-2.5 text-right text-xs text-slate-500">
                      {pendingSince(c) && <PendingTag raisedAt={c.raisedAt} />} {ago(c.raisedAt, now)} ago
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {openId && (
        <ComplaintDrawer id={openId} teams={data?.teams ?? []} onClose={() => setOpenId(null)} onChanged={() => load(true)} />
      )}
      {settingsOpen && (
        <ComplaintsSettings onClose={() => setSettingsOpen(false)} onSaved={() => load(true)} />
      )}
    </div>
  )
}

/** "Pending since 16 Dec" — raised on an earlier day, still not resolved. */
function PendingTag({ raisedAt }: { raisedAt: string }) {
  return (
    <span title="Raised on an earlier day and still not resolved — listed under today"
      className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">
      <AlarmClock className="h-3 w-3" />Pending since {new Date(raisedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
    </span>
  )
}

function ComplaintCard({
  c, now, team, onOpen, onAck, busy, fresh, showDate, pending,
}: {
  c: Complaint; now: number; team?: Team; onOpen: () => void; onAck: () => void; busy: boolean; fresh?: boolean; showDate?: boolean
  /** Raised on an earlier day, still not resolved — shown under today. */
  pending?: boolean
}) {
  const Icon = SOURCE_ICON[c.source]
  const sev = SEV_STYLE[c.severity]
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={e => { if (e.key === 'Enter') onOpen() }}
      className={cn('group relative cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white p-3 pl-4 shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md',
        fresh && 'ring-2 ring-rose-300 animate-[pulse_2s_ease-in-out_3]')}>
      <span className={cn('absolute inset-y-0 left-0 w-1', sev.stripe)} />
      <div className="flex items-center gap-1.5">
        <Pill className={SOURCE_STYLE[c.source].chip}><Icon className="h-3 w-3" />{SOURCE_META[c.source].short}</Pill>
        <Pill className={sev.pill}>{c.severity === 'high' ? <Flame className="h-3 w-3" /> : null}{c.severity}</Pill>
        {c.repeatCount > 1 && <Pill className="border-rose-200 bg-rose-50 text-rose-700">×{c.repeatCount}</Pill>}
        <span className="ml-auto flex items-center gap-1 text-[11px] text-slate-400">
          <SlaRing c={c} now={now} />
          {showDate ? new Date(c.raisedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' · ' : ''}{ago(c.raisedAt, now)}
        </span>
      </div>
      {pending && <div className="mt-1.5"><PendingTag raisedAt={c.raisedAt} /></div>}
      <div className="mt-2 line-clamp-2 text-sm font-semibold leading-snug text-slate-900">{c.title}</div>
      <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
        {c.country && <CountryFlag country={c.country as never} className="h-3 w-4 rounded-sm" />}
        <span className="truncate">{[c.bookingRef, c.guestName].filter(Boolean).join(' · ') || 'Unmatched guest'}</span>
      </div>
      {c.quote && (
        <div className="mt-2 line-clamp-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs italic text-slate-600">“{c.quote}”</div>
      )}
      {c.status === 'RESOLVED' && c.resolutionNote && (
        <div className="mt-2 line-clamp-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">✔ {c.resolutionNote}</div>
      )}
      <div className="mt-2.5 flex items-center gap-2">
        {team
          ? <span className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white" style={{ background: team.color }}><Users className="h-3 w-3" />{team.name}</span>
          : <span className="text-[11px] text-slate-400">No team</span>}
        {c.notifyState === 'sent' && <span title="Team alerted" className="text-[11px] text-emerald-600">● alerted</span>}
        {c.notifyState === 'partial' && <span title="Some team members were not reached — open for details" className="text-[11px] text-amber-600">◐ partly alerted</span>}
        {c.status === 'ACKNOWLEDGED' && c.ackByName && <span className="truncate text-[11px] text-amber-700">👀 {c.ackByName}</span>}
        {c.status === 'OPEN' && (
          <button type="button" onClick={e => { e.stopPropagation(); onAck() }} disabled={busy}
            className="ml-auto flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white opacity-90 transition hover:opacity-100 disabled:opacity-50">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />} Acknowledge
          </button>
        )}
        {c.status === 'ACKNOWLEDGED' && (
          <span className="ml-auto text-[11px] font-semibold text-indigo-600 opacity-0 transition group-hover:opacity-100">Resolve →</span>
        )}
      </div>
    </div>
  )
}

type SortCandidate = { id: string; title: string; quote: string | null; bookingRef: string | null; raisedAt: string; status: string }

/**
 * "Sort existing WhatsApp items": the AI re-reads WhatsApp items filed as
 * complaints (unresolved), lists the ones that are only requests, and moves
 * the ticked ones to Guest requests. Nothing moves before "Move".
 */
function SortRequestsDialog({ onClose, onMoved }: { onClose: () => void; onMoved: () => void }) {
  const [phase, setPhase] = useState<'checking' | 'ready' | 'moving' | 'error'>('checking')
  const [checked, setChecked] = useState(0)
  const [total, setTotal] = useState(0)
  const [list, setList] = useState<SortCandidate[]>([])
  const [pick, setPick] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        // Batch by batch until every unresolved WhatsApp item is read.
        let cursor: { at: string; id: string } | null = null
        const seen = new Map<string, SortCandidate>()
        let done = 0
        do {
          const res: Response = await fetch('/api/complaints/sort-requests', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor }),
          })
          const json = await res.json()
          if (!json.success) throw new Error(json.error)
          if (!alive) return
          for (const c of json.data.candidates as SortCandidate[]) seen.set(c.id, c)
          done += json.data.checked as number
          if (!cursor) setTotal(json.data.total as number)
          setChecked(done)
          cursor = json.data.next as { at: string; id: string } | null
        } while (cursor)
        const c = Array.from(seen.values())
        setList(c); setPick(new Set(c.map(x => x.id))); setPhase('ready')
      } catch (e) {
        if (alive) { setError(e instanceof Error ? e.message : 'Check failed'); setPhase('error') }
      }
    })()
    return () => { alive = false }
  }, [])

  const move = async () => {
    setPhase('moving')
    try {
      const ids = Array.from(pick)
      let moved = 0
      for (let i = 0; i < ids.length; i += 200) {
        const res = await fetch('/api/complaints/sort-requests', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apply: true, ids: ids.slice(i, i + 200) }),
        })
        const json = await res.json()
        if (!json.success) throw new Error(json.error)
        moved += json.data.moved as number
      }
      toast.success(`${moved} moved to Guest requests`)
      onMoved(); onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Move failed'); setPhase('ready')
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="border-b border-slate-100 px-5 py-4">
          <div className="text-base font-bold text-slate-900">Sort existing WhatsApp items</div>
          <div className="text-xs text-slate-500">
            {phase === 'checking' ? `The AI is re-reading the unresolved WhatsApp complaints… ${total ? `${checked} of ${total}` : ''}`
              : phase === 'error' ? error
              : `${checked} checked · ${list.length} look like requests, not complaints. Untick any that is a real complaint.`}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-2">
          {phase === 'checking' && <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking…</div>}
          {phase !== 'checking' && !list.length && phase !== 'error' && <div className="py-12 text-center text-sm text-slate-500">Nothing to move — every one reads as a complaint.</div>}
          {list.map(c => (
            <label key={c.id} className="flex cursor-pointer items-start gap-2.5 rounded-xl px-2 py-2 hover:bg-slate-50">
              <input type="checkbox" className="mt-1" checked={pick.has(c.id)}
                onChange={e => setPick(p => { const n = new Set(p); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n })} />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">{c.title}</div>
                <div className="text-[11px] text-slate-500">{[c.bookingRef, new Date(c.raisedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })].filter(Boolean).join(' · ')}</div>
                {c.quote && <div className="mt-0.5 line-clamp-2 text-xs italic text-slate-600">“{c.quote}”</div>}
              </div>
            </label>
          ))}
        </div>
        <div className="flex items-center gap-2 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={move} disabled={phase !== 'ready' || !pick.size}
            className="ml-auto flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-sky-700 disabled:opacity-50">
            {phase === 'moving' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Inbox className="h-4 w-4" />} Move {pick.size} to Guest requests
          </button>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ filtered, requests }: { filtered: boolean; requests?: boolean }) {
  if (requests && !filtered) {
    return (
      <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-300 bg-white py-16 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-sky-100 text-3xl">📨</div>
        <div className="mt-3 text-base font-bold text-slate-800">No guest requests</div>
        <div className="mt-1 max-w-sm text-sm text-slate-500">Asks from the AI WhatsApp chat — change a pickup, send the driver&apos;s number, arrange a transfer — land here, apart from complaints.</div>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-300 bg-white py-16 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-emerald-100 to-cyan-100 text-3xl">{filtered ? '🔎' : '🌤️'}</div>
      <div className="mt-3 text-base font-bold text-slate-800">{filtered ? 'Nothing matches these filters' : 'No complaints — happy guests!'}</div>
      <div className="mt-1 max-w-sm text-sm text-slate-500">
        {filtered ? 'Try another channel, country, status or date.' : 'AI calls, feedback forms and WhatsApp chats are scanned every 2 minutes. New complaints land here on their own.'}
      </div>
    </div>
  )
}
