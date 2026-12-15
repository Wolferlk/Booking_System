'use client'

/**
 * Agenda Confirmation — left panel. The D-10 arrival queue with smart views,
 * search and advanced filters, grouped by arrival day.
 */
import { forwardRef, useMemo, useState } from 'react'
import {
  Search, X, SlidersHorizontal, ShieldCheck, Zap, Sparkles, CalendarDays, MessageCircle,
  PhoneCall, ListChecks, Loader2, ChevronDown, FlaskConical, AlertTriangle, Inbox, RotateCcw, Briefcase,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  COUNTRY_SHORT, STAGE_META, dLabel, isUrgent, stageOf,
  type QueueRow,
} from '@/lib/agenda-confirmation/shared'

// ─── Filters ────────────────────────────────────────────────────────────────

export type SmartView = 'needs' | 'urgent' | 'no_agenda' | 'confirmed' | 'last_minute' | 'all'
export type WindowPreset = 'today' | 'tomorrow' | '3' | '7' | '10' | '14' | 'custom'
export type SortKey = 'arrival' | 'urgency' | 'created' | 'ref'

export interface QueueFilters {
  view: SmartView
  countries: string[]
  channel: 'ALL' | 'B2B' | 'B2C'
  /** Agent names (see agentKey); empty = every agent. */
  agents: string[]
  text: string
  hideCancelled: boolean
  hideNotNeeded: boolean
  hideTest: boolean
  onlyNew: boolean
  replied: boolean
  silent: boolean
  sort: SortKey
}

export const DEFAULT_FILTERS: QueueFilters = {
  view: 'all', countries: [], channel: 'ALL', agents: [], text: '',
  hideCancelled: true, hideNotNeeded: true, hideTest: true,
  onlyNew: false, replied: false, silent: false, sort: 'arrival',
}

const VIEWS: { key: SmartView; label: string; icon: typeof ShieldCheck; tone: string }[] = [
  { key: 'all',         label: 'All',           icon: ListChecks,    tone: 'text-slate-600' },
  { key: 'needs',       label: 'To confirm',    icon: ShieldCheck,   tone: 'text-amber-600' },
  { key: 'urgent',      label: 'Urgent ≤ D-3',  icon: AlertTriangle, tone: 'text-rose-600' },
  { key: 'no_agenda',   label: 'No agenda',     icon: Inbox,         tone: 'text-rose-500' },
  { key: 'last_minute', label: 'Last minute',   icon: Zap,           tone: 'text-orange-500' },
  { key: 'confirmed',   label: 'Confirmed',     icon: ShieldCheck,   tone: 'text-emerald-600' },
]

function matchesView(r: QueueRow, v: SmartView): boolean {
  const s = stageOf(r)
  switch (v) {
    case 'needs':       return s === 'needs'
    case 'urgent':      return isUrgent(r)
    case 'no_agenda':   return s === 'no_agenda'
    case 'confirmed':   return s === 'confirmed'
    case 'last_minute': return r.lastMinute
    default:            return true
  }
}

/** Agent name as filtered on — '' stands for "no agent on the file". */
export const agentKey = (r: QueueRow): string => (r.agent ?? '').trim()

/** Everything except the smart view — the view chips (and the page header) count against this. */
export function baseFilter(rows: QueueRow[], f: QueueFilters): QueueRow[] {
  const t = f.text.trim().toLowerCase()
  return rows.filter(r => {
    if (f.hideCancelled && r.cancelled) return false
    if (f.hideNotNeeded && !r.cancelled && !r.sealed && (r.hotelOnly || r.flightOnly)) return false
    if (f.hideTest && r.isTest) return false
    if (f.countries.length && !f.countries.includes(r.country ?? '')) return false
    if (f.channel !== 'ALL' && r.channel !== f.channel) return false
    if (f.agents?.length && !f.agents.includes(agentKey(r))) return false
    if (f.onlyNew && !r.isNew) return false
    if (f.replied && !r.messages.in) return false
    if (f.silent && (r.messages.out || r.calls.placed)) return false
    if (t && !`${r.ref} ${r.isNumber ?? ''} ${r.guest} ${r.agent ?? ''} ${r.destination ?? ''}`.toLowerCase().includes(t)) return false
    return true
  })
}

const STAGE_RANK = { no_agenda: 0, needs: 1, not_needed: 3, confirmed: 4, cancelled: 5 } as const

export function applyQueueFilters(rows: QueueRow[], f: QueueFilters): QueueRow[] {
  const out = baseFilter(rows, f).filter(r => matchesView(r, f.view))
  const byArrival = (a: QueueRow, b: QueueRow) => a.arrival.localeCompare(b.arrival) || a.ref.localeCompare(b.ref)
  switch (f.sort) {
    case 'urgency':
      return out.sort((a, b) => (STAGE_RANK[stageOf(a)] - STAGE_RANK[stageOf(b)]) || byArrival(a, b))
    case 'created':
      return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    case 'ref':
      return out.sort((a, b) => a.ref.localeCompare(b.ref))
    default:
      // Arrival day, and inside a day the work first: no agenda → to confirm → done.
      return out.sort((a, b) => a.arrival.localeCompare(b.arrival) || (STAGE_RANK[stageOf(a)] - STAGE_RANK[stageOf(b)]) || a.ref.localeCompare(b.ref))
  }
}

function activeAdvanced(f: QueueFilters): number {
  let n = 0
  if (!f.hideCancelled) n++
  if (!f.hideNotNeeded) n++
  if (f.hideTest) n++
  if (f.onlyNew) n++
  if (f.replied) n++
  if (f.silent) n++
  if (f.sort !== 'arrival') n++
  if (f.channel !== 'ALL') n++
  if (f.agents?.length) n++
  return n
}

// ─── Bits ───────────────────────────────────────────────────────────────────

const fmtDay = (ymd: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: '2-digit', month: 'short' }) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' })

function dTone(r: QueueRow): string {
  const s = stageOf(r)
  if (s === 'confirmed') return 'bg-emerald-50 text-emerald-700 ring-emerald-200'
  if (r.dMinus <= 1) return 'bg-rose-600 text-white ring-rose-600'
  if (r.dMinus <= 3) return 'bg-rose-50 text-rose-700 ring-rose-200'
  if (r.dMinus <= 6) return 'bg-amber-50 text-amber-800 ring-amber-200'
  return 'bg-slate-50 text-slate-600 ring-slate-200'
}

function StageIcon({ row }: { row: QueueRow }) {
  const s = stageOf(row)
  if (s === 'confirmed') {
    return (
      <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-sm shadow-emerald-200">
        <ShieldCheck className="h-4 w-4" />
      </span>
    )
  }
  if (s === 'no_agenda') {
    return (
      <span className="grid h-8 w-8 place-items-center rounded-full bg-rose-50 text-rose-500 ring-1 ring-rose-200">
        {row.agendaGen === 'running' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Inbox className="h-4 w-4" />}
      </span>
    )
  }
  if (s === 'needs') {
    return (
      <span className="relative grid h-8 w-8 place-items-center rounded-full bg-amber-50 text-amber-600 ring-1 ring-amber-200">
        <ShieldCheck className="h-4 w-4" />
        {isUrgent(row) && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white animate-pulse" />}
      </span>
    )
  }
  return <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-50 text-slate-400 ring-1 ring-slate-200"><ListChecks className="h-4 w-4" /></span>
}

function RowCard({ row, selected, onSelect }: { row: QueueRow; selected: boolean; onSelect: () => void }) {
  const s = stageOf(row)
  return (
    <button
      type="button"
      data-ref={row.ref}
      onClick={onSelect}
      className={cn(
        'group w-full text-left rounded-xl border px-3 py-2.5 transition-all',
        selected
          ? 'border-indigo-300 bg-indigo-50/70 shadow-sm ring-2 ring-indigo-200'
          : 'border-transparent bg-white hover:border-slate-200 hover:shadow-sm',
        row.cancelled && 'opacity-60',
      )}
    >
      <div className="flex items-start gap-2.5">
        <StageIcon row={row} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[13px] font-bold tracking-tight text-slate-900">{row.ref}</span>
            {row.lastMinute && (
              <span title={`Sold ${row.leadDays} day(s) before arrival`} className="inline-flex items-center gap-0.5 rounded-full bg-orange-500 px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-white">
                <Zap className="h-2.5 w-2.5" />LM
              </span>
            )}
            {row.isNew && <span className="rounded-full bg-violet-100 px-1.5 py-px text-[9px] font-bold uppercase text-violet-700">New</span>}
            {(row.amendedOpen ?? 0) > 0 && (
              <span title={`Booking changed after the agenda was confirmed${row.sealed?.by ? ` by ${row.sealed.by}` : ''} — review needed`}
                className="animate-pulse rounded-full bg-amber-500 px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-white">
                Amended{row.amendedOpen! > 1 ? ` ×${row.amendedOpen}` : ''}
              </span>
            )}
            {row.isTest && <FlaskConical className="h-3 w-3 text-slate-400" aria-label="Test booking" />}
            <span className={cn('ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1', dTone(row))}>{dLabel(row.dMinus)}</span>
          </div>
          <div className="mt-0.5 truncate text-[12.5px] font-medium text-slate-700">
            {row.guest}
            {row.agent?.trim() && <span className="font-normal text-slate-400"> · {row.agent.trim()}</span>}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
            <span className="rounded bg-slate-100 px-1 font-semibold text-slate-600">{COUNTRY_SHORT[row.country ?? ''] ?? '—'}</span>
            {row.channel === 'B2C' && <span className="rounded bg-pink-50 px-1 font-semibold text-pink-600">B2C</span>}
            <span className="truncate">{fmtDay(row.arrival, { day: '2-digit', month: 'short' })} → {fmtDay(row.departure, { day: '2-digit', month: 'short' })} · {row.nights}N · {row.pax}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2.5 text-[10.5px]">
            <span className={cn('inline-flex items-center gap-1 rounded-full px-1.5 py-px font-semibold ring-1', STAGE_META[s].chip)}>
              <span className={cn('h-1.5 w-1.5 rounded-full', STAGE_META[s].dot)} />
              {s === 'confirmed' && row.sealed?.by ? `By ${row.sealed.by.split(' ')[0]}` : STAGE_META[s].label}
            </span>
            {row.agendaItems > 0 && (
              <span className="inline-flex items-center gap-0.5 text-slate-500" title="Movements on the chart">
                <CalendarDays className="h-3 w-3" />{row.agendaItems}
              </span>
            )}
            <span className={cn('inline-flex items-center gap-0.5', row.messages.in ? 'text-emerald-600 font-semibold' : 'text-slate-400')} title={`${row.messages.out} sent · ${row.messages.in} replies`}>
              <MessageCircle className="h-3 w-3" />{row.messages.out}{row.messages.in ? `/${row.messages.in}` : ''}
            </span>
            <span className={cn('inline-flex items-center gap-0.5', row.calls.answered ? 'text-sky-600 font-semibold' : 'text-slate-400')} title={`${row.calls.answered} of ${row.calls.placed} AI calls answered`}>
              <PhoneCall className="h-3 w-3" />{row.calls.answered}/{row.calls.placed}
            </span>
          </div>
        </div>
      </div>
    </button>
  )
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={cn('rounded-lg border px-2 py-1 text-[11px] font-medium transition',
        on ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}>
      {children}
    </button>
  )
}

// ─── Panel ──────────────────────────────────────────────────────────────────

export interface QueuePanelProps {
  rows: QueueRow[]
  visible: QueueRow[]
  loading: boolean
  selected: string | null
  onSelect: (ref: string) => void
  filters: QueueFilters
  setFilters: (f: QueueFilters) => void
  preset: WindowPreset
  setPreset: (p: WindowPreset) => void
  range: { from: string; to: string }
  setRange: (r: { from: string; to: string }) => void
  search: string
  setSearch: (q: string) => void
  mode: 'window' | 'search'
}

const PRESETS: { key: WindowPreset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tmrw' },
  { key: '3', label: '3d' },
  { key: '7', label: '7d' },
  { key: '10', label: 'D-10' },
  { key: '14', label: '14d' },
  { key: 'custom', label: 'Custom' },
]

const QueuePanel = forwardRef<HTMLInputElement, QueuePanelProps>(function QueuePanel(p, searchRef) {
  const [advOpen, setAdvOpen] = useState(false)
  const f = p.filters
  const set = (patch: Partial<QueueFilters>) => p.setFilters({ ...f, ...patch })

  const base = useMemo(() => baseFilter(p.rows, { ...f, text: '' }), [p.rows, f])
  const counts = useMemo(() => {
    const c = {} as Record<SmartView, number>
    for (const v of VIEWS) c[v.key] = base.filter(r => matchesView(r, v.key)).length
    return c
  }, [base])
  // Agents with how many files each has under every other filter (agent itself ignored).
  const agents = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of baseFilter(p.rows, { ...f, text: '', agents: [] })) m.set(agentKey(r), (m.get(agentKey(r)) ?? 0) + 1)
    for (const a of f.agents ?? []) if (!m.has(a)) m.set(a, 0)
    return Array.from(m, ([name, n]) => ({ name, n }))
      .sort((a, b) => b.n - a.n || (a.name || '~').localeCompare(b.name || '~'))
  }, [p.rows, f])
  const [agentQ, setAgentQ] = useState('')
  const toggleAgent = (a: string) =>
    set({ agents: f.agents.includes(a) ? f.agents.filter(x => x !== a) : [...f.agents, a] })
  const countries = useMemo(() => Array.from(new Set([...p.rows.map(r => r.country), ...f.countries].filter((c): c is string => !!c))).sort(), [p.rows, f.countries])

  const groups = useMemo(() => {
    if (f.sort !== 'arrival') return [{ key: 'all', rows: p.visible }]
    const m = new Map<string, QueueRow[]>()
    for (const r of p.visible) m.set(r.arrival, [...(m.get(r.arrival) ?? []), r])
    return Array.from(m, ([key, rows]) => ({ key, rows }))
  }, [p.visible, f.sort])

  const adv = activeAdvanced(f)

  return (
    <aside className="flex h-full min-h-0 flex-col border-r border-slate-200 bg-slate-50/80">
      {/* Search */}
      <div className="space-y-2.5 border-b border-slate-200 bg-white px-3 pb-3 pt-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchRef}
            value={p.search}
            onChange={e => p.setSearch(e.target.value)}
            placeholder="Booking ID, IS no. or guest…  ( / )"
            className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-8 text-[13px] outline-none transition focus:border-indigo-300 focus:bg-white focus:ring-2 focus:ring-indigo-100"
          />
          {p.search && (
            <button type="button" onClick={() => p.setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {p.mode === 'search' ? (
          <div className="rounded-lg bg-indigo-50 px-2.5 py-1.5 text-[11px] text-indigo-700">
            Searching every date for “{p.search.trim()}” — clear the search to go back to the arrival window.
          </div>
        ) : (
          <>
            {/* Arrival window */}
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-0.5">
              {PRESETS.map(x => (
                <button key={x.key} type="button" onClick={() => p.setPreset(x.key)}
                  className={cn('flex-1 rounded-lg px-1 py-1 text-[11px] font-semibold transition',
                    p.preset === x.key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
                  {x.label}
                </button>
              ))}
            </div>
            {p.preset === 'custom' && (
              <div className="flex items-center gap-1.5 text-[11px]">
                <input type="date" value={p.range.from} onChange={e => e.target.value && p.setRange({ ...p.range, from: e.target.value })}
                  className="h-8 flex-1 rounded-lg border border-slate-200 px-2" />
                <span className="text-slate-400">→</span>
                <input type="date" value={p.range.to} onChange={e => e.target.value && p.setRange({ ...p.range, to: e.target.value })}
                  className="h-8 flex-1 rounded-lg border border-slate-200 px-2" />
              </div>
            )}
          </>
        )}

        {/* Smart views */}
        <div className="grid grid-cols-3 gap-1">
          {VIEWS.map(v => {
            const Icon = v.icon
            const on = f.view === v.key
            return (
              <button key={v.key} type="button" onClick={() => set({ view: v.key })}
                className={cn('flex items-center gap-1 rounded-lg border px-1.5 py-1.5 text-left transition',
                  on ? 'border-indigo-300 bg-indigo-600 text-white shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300')}>
                <Icon className={cn('h-3.5 w-3.5 shrink-0', on ? 'text-white' : v.tone)} />
                <span className={cn('truncate text-[10.5px] font-semibold', on ? 'text-white' : 'text-slate-600')}>{v.label}</span>
                <span className={cn('ml-auto text-[11px] font-bold tabular-nums', on ? 'text-white' : 'text-slate-800')}>{counts[v.key]}</span>
              </button>
            )
          })}
        </div>

        {/* Countries + advanced */}
        <div className="flex flex-wrap items-center gap-1">
          {(countries.length > 1 || f.countries.length > 0) && countries.map(c => (
            <Toggle key={c} on={f.countries.includes(c)}
              onClick={() => set({ countries: f.countries.includes(c) ? f.countries.filter(x => x !== c) : [...f.countries, c] })}>
              {COUNTRY_SHORT[c] ?? c}
            </Toggle>
          ))}
          <button type="button" onClick={() => setAdvOpen(o => !o)}
            className={cn('ml-auto inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold',
              adv ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600')}>
            <SlidersHorizontal className="h-3 w-3" /> Filters{adv ? ` · ${adv}` : ''}
            <ChevronDown className={cn('h-3 w-3 transition', advOpen && 'rotate-180')} />
          </button>
        </div>

        {!!f.agents?.length && (
          <div className="flex flex-wrap items-center gap-1">
            <Briefcase className="h-3 w-3 text-slate-400" />
            {f.agents.map(a => (
              <button key={a || '_none'} type="button" onClick={() => toggleAgent(a)} title="Remove agent filter"
                className="inline-flex max-w-[180px] items-center gap-0.5 rounded-full bg-indigo-600 px-2 py-0.5 text-[10.5px] font-semibold text-white">
                <span className="truncate">{a || 'No agent'}</span><X className="h-3 w-3 shrink-0" />
              </button>
            ))}
            {f.agents.length > 1 && (
              <button type="button" onClick={() => set({ agents: [] })} className="text-[10.5px] font-semibold text-slate-500 hover:text-slate-800">Clear</button>
            )}
          </div>
        )}

        {advOpen && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            <div>
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Channel</div>
              <div className="flex gap-1">
                {(['ALL', 'B2B', 'B2C'] as const).map(c => <Toggle key={c} on={f.channel === c} onClick={() => set({ channel: c })}>{c === 'ALL' ? 'All' : c}</Toggle>)}
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Agent
                {!!f.agents.length && (
                  <button type="button" onClick={() => set({ agents: [] })} className="ml-auto normal-case tracking-normal text-indigo-600 hover:underline">
                    All agents
                  </button>
                )}
              </div>
              {agents.length > 6 && (
                <div className="relative mb-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                  <input value={agentQ} onChange={e => setAgentQ(e.target.value)} placeholder="Find agent…"
                    className="h-7 w-full rounded-lg border border-slate-200 bg-white pl-6 pr-2 text-[11px] outline-none focus:border-indigo-300" />
                </div>
              )}
              <div className="max-h-40 space-y-px overflow-y-auto rounded-lg border border-slate-200 bg-white p-1">
                {agents
                  .filter(a => !agentQ.trim() || (a.name || 'no agent').toLowerCase().includes(agentQ.trim().toLowerCase()))
                  .map(a => {
                    const on = f.agents.includes(a.name)
                    return (
                      <button key={a.name || '_none'} type="button" onClick={() => toggleAgent(a.name)}
                        className={cn('flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] transition',
                          on ? 'bg-indigo-50 font-semibold text-indigo-700' : 'text-slate-600 hover:bg-slate-50')}>
                        <span className={cn('grid h-3 w-3 shrink-0 place-items-center rounded border',
                          on ? 'border-indigo-500 bg-indigo-500' : 'border-slate-300')}>
                          {on && <span className="h-1.5 w-1.5 rounded-sm bg-white" />}
                        </span>
                        <span className={cn('truncate', !a.name && 'italic text-slate-400')}>{a.name || 'No agent'}</span>
                        <span className="ml-auto tabular-nums text-slate-400">{a.n}</span>
                      </button>
                    )
                  })}
                {!agents.length && <div className="px-1.5 py-1 text-[11px] text-slate-400">No agents in this window</div>}
              </div>
            </div>
            <div>
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Show</div>
              <div className="flex flex-wrap gap-1">
                <Toggle on={f.onlyNew} onClick={() => set({ onlyNew: !f.onlyNew })}><Sparkles className="mr-0.5 inline h-3 w-3" />New · 24h</Toggle>
                <Toggle on={f.replied} onClick={() => set({ replied: !f.replied })}>Guest replied</Toggle>
                <Toggle on={f.silent} onClick={() => set({ silent: !f.silent })}>No contact yet</Toggle>
                <Toggle on={!f.hideCancelled} onClick={() => set({ hideCancelled: !f.hideCancelled })}>Cancelled</Toggle>
                <Toggle on={!f.hideNotNeeded} onClick={() => set({ hideNotNeeded: !f.hideNotNeeded })}>Hotel / flight only</Toggle>
                <Toggle on={f.hideTest} onClick={() => set({ hideTest: !f.hideTest })}>Hide tests</Toggle>
              </div>
            </div>
            <div>
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Sort</div>
              <div className="flex flex-wrap gap-1">
                {([['arrival', 'Arrival day'], ['urgency', 'Work first'], ['created', 'Newest file'], ['ref', 'Booking ID']] as const).map(([k, l]) => (
                  <Toggle key={k} on={f.sort === k} onClick={() => set({ sort: k })}>{l}</Toggle>
                ))}
              </div>
            </div>
            <button type="button" onClick={() => p.setFilters({ ...DEFAULT_FILTERS, view: f.view })}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800">
              <RotateCcw className="h-3 w-3" /> Reset filters
            </button>
          </div>
        )}
      </div>

      {/* List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6" id="agenda-queue-list">
        {p.loading && !p.rows.length ? (
          <div className="space-y-2 pt-3">
            {Array.from({ length: 7 }).map((_, i) => <div key={i} className="h-[92px] animate-pulse rounded-xl bg-white" />)}
          </div>
        ) : !p.visible.length ? (
          <div className="mt-16 px-6 text-center">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-500"><ShieldCheck className="h-6 w-6" /></div>
            <div className="mt-3 text-sm font-semibold text-slate-700">Nothing here</div>
            <div className="mt-1 text-xs text-slate-500">No booking matches this view and these filters.</div>
          </div>
        ) : groups.map(g => {
          const confirmed = g.rows.filter(r => stageOf(r) === 'confirmed').length
          const first = g.rows[0]
          return (
            <section key={g.key}>
              {g.key !== 'all' && (
                <div className="sticky top-0 z-10 -mx-2 flex items-center gap-2 bg-slate-50/95 px-3.5 pb-1.5 pt-3 backdrop-blur">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">{fmtDay(g.key)}</span>
                  <span className="text-[10px] font-semibold text-slate-400">{dLabel(first.dMinus)}</span>
                  <span className="ml-auto text-[10px] font-semibold text-slate-400">{confirmed}/{g.rows.length}</span>
                  <span className="h-1 w-12 overflow-hidden rounded-full bg-slate-200">
                    <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${(confirmed / g.rows.length) * 100}%` }} />
                  </span>
                </div>
              )}
              <div className="space-y-1.5 pt-1">
                {g.rows.map(r => <RowCard key={r.ref} row={r} selected={p.selected === r.ref} onSelect={() => p.onSelect(r.ref)} />)}
              </div>
            </section>
          )
        })}
      </div>
      <div className="border-t border-slate-200 bg-white px-3 py-1.5 text-[10.5px] text-slate-400">
        {p.visible.length} of {p.rows.length} · <kbd className="rounded border px-1">↑</kbd> <kbd className="rounded border px-1">↓</kbd> move · <kbd className="rounded border px-1">E</kbd> edit
      </div>
    </aside>
  )
})

export default QueuePanel
