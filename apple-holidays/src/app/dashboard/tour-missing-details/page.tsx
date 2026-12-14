'use client'

/**
 * Tour Missing Details — every file arriving in the next 11 days (D-11) that is
 * missing flights, an own-arrangement hotel name, or the guest's phone / email.
 *
 * Read-mostly. Sends happen only from the drawer / bulk button (each confirmed)
 * or from the daily automation in Settings → Tour Missing Details.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import {
  AlertTriangle, Bot, CheckCircle2, ChevronDown, Download, FileWarning, Filter, Hotel, Loader2, Mail, Phone,
  Plane, RefreshCw, Search, Send, Settings2, SlidersHorizontal, X,
} from 'lucide-react'
import Header from '@/components/layout/header'
import { cn } from '@/lib/utils'
import { useFollowSidebarCountry, isSgMyCountry, type CountryFilter } from '@/hooks/use-country-filter'
import MissingDetailsDrawer from '@/components/missing-details/booking-drawer'
import {
  MISSING_KEYS, MISSING_META, STAGE_META,
  type MdListPayload, type MdRow, type MissingKey, type OutreachStage,
} from '@/lib/missing-details/shared'

type Country = 'ALL' | 'VIETNAM' | 'SRILANKA' | 'SGMY'
type Sort = 'arrival' | 'most' | 'lastSent' | 'agent'
type Contact = 'any' | 'noEmail' | 'noPhone' | 'noContactAtAll' | 'agentOnly'

interface Filters {
  preset: number | 'custom'
  from: string
  to: string
  country: Country
  keys: MissingKey[]
  match: 'any' | 'all'
  stages: OutreachStage[]
  onlyMissing: boolean
  agents: string[]
  handlers: string[]
  source: 'ALL' | 'B2B' | 'B2C'
  dMin: number
  dMax: number
  contact: Contact
  minReminders: number
  pendingAi: boolean
  showTests: boolean
  sort: Sort
}

const PRESETS = [3, 7, 11, 14, 30]
const STORAGE = 'tour-missing-details:filters:v1'

const todayStr = () => new Date().toISOString().slice(0, 10)
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

const DEFAULTS: Filters = {
  preset: 11, from: '', to: '', country: 'ALL', keys: [], match: 'any', stages: [], onlyMissing: true,
  agents: [], handlers: [], source: 'ALL', dMin: -1, dMax: 60, contact: 'any', minReminders: 0, pendingAi: false,
  showTests: false, sort: 'arrival',
}

const COUNTRY_OF = (c: string | null): Country =>
  c === 'VIETNAM' ? 'VIETNAM' : c === 'SRILANKA' ? 'SRILANKA' : c && /SINGAPORE|MALAYSIA/.test(c) ? 'SGMY' : 'ALL'

const FLAG: Record<string, string> = { VIETNAM: '🇻🇳', SRILANKA: '🇱🇰', SINGAPORE: '🇸🇬', MALAYSIA: '🇲🇾', SINGAPORE_MALAYSIA: '🇸🇬' }

function dBadge(d: number) {
  return d <= 3 ? 'bg-rose-600 text-white' : d <= 7 ? 'bg-amber-500 text-white' : d <= 11 ? 'bg-sky-600 text-white' : 'bg-slate-400 text-white'
}

function ago(iso: string | null) {
  if (!iso) return null
  const h = (Date.now() - Date.parse(iso)) / 3600000
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m ago`
  if (h < 36) return `${Math.round(h)}h ago`
  return `${Math.round(h / 24)}d ago`
}

function csv(rows: MdRow[]): string {
  const head = ['Booking', 'IS number', 'Country', 'Arrival', 'Departure', 'D-', 'Lead guest', 'Agent', 'File handler', 'Missing', 'Guest email', 'Guest phone', 'Agent email', 'Stage', 'Mails', 'Reminders', 'WhatsApp', 'Replies', 'Uploads', 'Last asked']
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = rows.map(r => [
    r.bookingRef, r.isNumber, r.country, r.arrival, r.departure, r.daysToGo, r.leadName, r.agent, r.fileHandler,
    r.missing.map(m => m.key === 'own_hotel' ? `Hotel ${m.city}` : MISSING_META[m.key].label).join('; '),
    r.contacts.guestEmails.join('; '), r.contacts.guestPhone, r.contacts.agentEmail, STAGE_META[r.outreach.stage].label,
    r.outreach.mails, r.outreach.reminders, r.outreach.whatsapps, r.outreach.replies, r.outreach.uploads, r.outreach.lastSentAt,
  ].map(q).join(','))
  return [head.map(q).join(','), ...lines].join('\n')
}

function Page() {
  const router = useRouter()
  const sp = useSearchParams()
  const [f, setF] = useState<Filters>(DEFAULTS)
  const [loaded, setLoaded] = useState(false)
  const [data, setData] = useState<MdListPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [agentSearch, setAgentSearch] = useState('')
  const [open, setOpen] = useState<string | null>(sp.get('ref'))
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<{ done: number; total: number; ok: number } | null>(null)

  // Restore saved filters once.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE)
      if (raw) setF({ ...DEFAULTS, ...JSON.parse(raw) })
    } catch { /* ignore */ }
    setLoaded(true)
  }, [])
  useEffect(() => { if (loaded) localStorage.setItem(STORAGE, JSON.stringify(f)) }, [f, loaded])

  useFollowSidebarCountry((c: CountryFilter) => {
    setF(prev => ({ ...prev, country: c === 'ALL' ? 'ALL' : c === 'VIETNAM' ? 'VIETNAM' : c === 'SRILANKA' ? 'SRILANKA' : isSgMyCountry(c) ? 'SGMY' : 'ALL' }))
  })

  const range = useMemo(() => {
    const t = todayStr()
    return f.preset === 'custom' ? { from: f.from || t, to: f.to || shift(t, 11) } : { from: t, to: shift(t, f.preset) }
  }, [f.preset, f.from, f.to])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams(q ? { q } : { from: range.from, to: range.to })
      const j = await fetch(`/api/missing-details?${qs}`).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setData(j.data)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not load')
    } finally { setLoading(false) }
  }, [q, range.from, range.to])

  useEffect(() => { if (loaded) void load() }, [load, loaded])

  const set = (patch: Partial<Filters>) => setF(prev => ({ ...prev, ...patch }))
  const toggle = <T,>(list: T[], v: T) => list.includes(v) ? list.filter(x => x !== v) : [...list, v]

  const rows = useMemo(() => data?.rows ?? [], [data])
  const base = useMemo(() => rows.filter(r =>
    (f.showTests || !r.marks.test) && (f.country === 'ALL' || COUNTRY_OF(r.country) === f.country)), [rows, f.showTests, f.country])

  const filtered = useMemo(() => {
    const out = base.filter(r => {
      if (f.onlyMissing && !r.missing.length && !f.stages.includes('resolved')) return false
      if (f.keys.length) {
        const has = (k: MissingKey) => r.missing.some(m => m.key === k)
        if (f.match === 'all' ? !f.keys.every(has) : !f.keys.some(has)) return false
      }
      if (f.stages.length && !f.stages.includes(r.outreach.stage)) return false
      if (f.agents.length && !f.agents.includes(r.agent ?? '')) return false
      if (f.handlers.length && !f.handlers.includes(r.fileHandler ?? '')) return false
      if (f.source !== 'ALL' && r.source !== f.source) return false
      if (!q && (r.daysToGo < f.dMin || r.daysToGo > f.dMax)) return false
      const anyEmail = r.contacts.guestEmails.length > 0 || !!r.contacts.agentEmail
      const anyPhone = !!r.contacts.guestPhone || !!r.contacts.agentPhone
      if (f.contact === 'noEmail' && anyEmail) return false
      if (f.contact === 'noPhone' && anyPhone) return false
      if (f.contact === 'noContactAtAll' && (anyEmail || anyPhone)) return false
      if (f.contact === 'agentOnly' && (r.contacts.guestEmails.length > 0 || !!r.contacts.guestPhone || !(r.contacts.agentEmail || r.contacts.agentPhone))) return false
      if (r.outreach.reminders < f.minReminders) return false
      if (f.pendingAi && !r.outreach.pendingSuggestions) return false
      return true
    })
    const cmp: Record<Sort, (a: MdRow, b: MdRow) => number> = {
      arrival: (a, b) => a.arrival.localeCompare(b.arrival) || a.bookingRef.localeCompare(b.bookingRef),
      most: (a, b) => b.missing.length - a.missing.length || a.arrival.localeCompare(b.arrival),
      lastSent: (a, b) => (a.outreach.lastSentAt ?? '').localeCompare(b.outreach.lastSentAt ?? ''),
      agent: (a, b) => (a.agent ?? '~').localeCompare(b.agent ?? '~') || a.arrival.localeCompare(b.arrival),
    }
    return out.sort(cmp[f.sort])
  }, [base, f, q])

  const kpi = useMemo(() => {
    const k = { total: base.length, withMissing: 0, arr: 0, dep: 0, hotel: 0, phone: 0, email: 0, asked: 0, replied: 0, pendingAi: 0, urgent: 0 }
    for (const r of base) {
      if (r.missing.length) k.withMissing++
      if (r.missing.length && r.daysToGo <= 3) k.urgent++
      if (r.missing.some(m => m.key === 'arrival_flight')) k.arr++
      if (r.missing.some(m => m.key === 'departure_flight')) k.dep++
      if (r.missing.some(m => m.key === 'own_hotel')) k.hotel++
      if (r.missing.some(m => m.key === 'guest_phone')) k.phone++
      if (r.missing.some(m => m.key === 'guest_email')) k.email++
      if (r.outreach.mails || r.outreach.whatsapps) k.asked++
      if (r.outreach.replies || r.outreach.uploads) k.replied++
      k.pendingAi += r.outreach.pendingSuggestions
    }
    return k
  }, [base])

  const agentCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of base) if (r.missing.length) m.set(r.agent ?? '', (m.get(r.agent ?? '') ?? 0) + 1)
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1])
  }, [base])
  const handlerList = useMemo(() => Array.from(new Set(base.map(r => r.fileHandler ?? '').filter(Boolean))).sort(), [base])

  const activePills: { label: string; clear: () => void }[] = [
    ...f.keys.map(k => ({ label: MISSING_META[k].label, clear: () => set({ keys: f.keys.filter(x => x !== k) }) })),
    ...f.stages.map(s => ({ label: STAGE_META[s].label, clear: () => set({ stages: f.stages.filter(x => x !== s) }) })),
    ...f.agents.map(a => ({ label: `Agent: ${a || '(none)'}`, clear: () => set({ agents: f.agents.filter(x => x !== a) }) })),
    ...f.handlers.map(h => ({ label: `Handler: ${h}`, clear: () => set({ handlers: f.handlers.filter(x => x !== h) }) })),
    ...(f.source !== 'ALL' ? [{ label: f.source, clear: () => set({ source: 'ALL' }) }] : []),
    ...(f.contact !== 'any' ? [{ label: ({ noEmail: 'No email anywhere', noPhone: 'No phone anywhere', noContactAtAll: 'No contact at all', agentOnly: 'Only agent reachable', any: '' } as const)[f.contact], clear: () => set({ contact: 'any' }) }] : []),
    ...(f.dMin > -1 || f.dMax < 60 ? [{ label: `D-${Math.max(0, f.dMin)} … D-${f.dMax}`, clear: () => set({ dMin: -1, dMax: 60 }) }] : []),
    ...(f.minReminders > 0 ? [{ label: `≥ ${f.minReminders} reminders`, clear: () => set({ minReminders: 0 }) }] : []),
    ...(f.pendingAi ? [{ label: 'AI review waiting', clear: () => set({ pendingAi: false }) }] : []),
  ]

  async function bulkSend() {
    const refs = filtered.filter(r => selected.has(r.bookingRef) && r.missing.length && !r.marks.test).map(r => r.bookingRef)
    if (!refs.length) return
    if (!window.confirm(`Send the missing-details request (email + WhatsApp) to ${refs.length} booking(s) now?`)) return
    setBulk({ done: 0, total: refs.length, ok: 0 })
    let ok = 0
    for (let i = 0; i < refs.length; i++) {
      try {
        const j = await fetch(`/api/missing-details/${encodeURIComponent(refs[i])}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send' }),
        }).then(r => r.json())
        if (j.success) ok++
      } catch { /* counted as failed */ }
      setBulk({ done: i + 1, total: refs.length, ok })
    }
    toast.success(`Sent ${ok} of ${refs.length}`)
    setSelected(new Set()); setBulk(null); void load()
  }

  function exportCsv() {
    const blob = new Blob([csv(filtered)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `tour-missing-details-${range.from}_${range.to}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const openRow = (ref: string | null) => {
    setOpen(ref)
    const u = new URL(globalThis.location.href)
    if (ref) u.searchParams.set('ref', ref); else u.searchParams.delete('ref')
    router.replace(u.pathname + u.search, { scroll: false })
  }

  const Tile = ({ label, value, icon, tone, active, onClick, sub }: { label: string; value: number; icon: React.ReactNode; tone: string; active?: boolean; onClick?: () => void; sub?: string }) => (
    <button type="button" onClick={onClick}
      className={cn('flex min-w-0 flex-col rounded-2xl border bg-white p-3 text-left shadow-sm transition hover:shadow', active ? 'ring-2 ring-teal-500 border-teal-300' : 'border-slate-200')}>
      <span className={cn('mb-1 inline-flex h-7 w-7 items-center justify-center rounded-lg', tone)}>{icon}</span>
      <span className="text-2xl font-bold tabular-nums text-slate-900">{value}</span>
      <span className="truncate text-xs font-medium text-slate-500">{label}</span>
      {sub && <span className="truncate text-[11px] text-slate-400">{sub}</span>}
    </button>
  )

  const keyTile = (k: MissingKey) => ({ active: f.keys.length === 1 && f.keys[0] === k, onClick: () => set({ keys: f.keys.length === 1 && f.keys[0] === k ? [] : [k], onlyMissing: true }) })
  const coverage = kpi.total ? Math.round(((kpi.total - kpi.withMissing) / kpi.total) * 100) : 100

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header
        title={<span className="flex items-center gap-2"><FileWarning className="h-5 w-5 text-rose-600" /> Tour Missing Details</span>}
        subtitle="Flights, own-arrangement hotel names and guest contacts missing on files arriving soon — ask guest & agent by email + WhatsApp, AI reads the replies"
        actions={
          <div className="flex items-center gap-2">
            {data && (
              <Link href="/dashboard/admin/config#setting-missing-details" className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold',
                data.config.enabled ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-300 bg-white text-slate-500')}>
                <Settings2 className="h-3.5 w-3.5" /> Auto {data.config.enabled ? `ON · D-${data.config.triggerDays}` : 'OFF'}
              </Link>
            )}
            <button onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"><Download className="h-4 w-4" /> CSV</button>
            <button onClick={() => load()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} /> Refresh
            </button>
          </div>
        }
      />

      <div className="mx-auto w-full max-w-[1700px] space-y-4 px-4 py-5 sm:px-6">
        {/* KPIs */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          <div className="col-span-2 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Files in window</span>
              <span className="text-xs text-slate-400">{q ? `search "${q}"` : `${range.from} → ${range.to}`}</span>
            </div>
            <div className="mt-1 flex items-end gap-3">
              <span className="text-3xl font-bold text-slate-900">{kpi.total}</span>
              <span className="pb-1 text-sm text-slate-500"><b className="text-rose-600">{kpi.withMissing}</b> missing something · <b className="text-rose-700">{kpi.urgent}</b> within D-3</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-rose-100" title={`${coverage}% complete`}>
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${coverage}%` }} />
            </div>
            <span className="mt-1 text-[11px] text-slate-400">{coverage}% of files complete</span>
          </div>
          <Tile label="Arrival flight" value={kpi.arr} icon={<Plane className="h-4 w-4" />} tone="bg-sky-100 text-sky-700" {...keyTile('arrival_flight')} />
          <Tile label="Departure flight" value={kpi.dep} icon={<Plane className="h-4 w-4 rotate-45" />} tone="bg-indigo-100 text-indigo-700" {...keyTile('departure_flight')} />
          <Tile label="Hotel name (own)" value={kpi.hotel} icon={<Hotel className="h-4 w-4" />} tone="bg-amber-100 text-amber-700" {...keyTile('own_hotel')} />
          <Tile label="Guest phone" value={kpi.phone} icon={<Phone className="h-4 w-4" />} tone="bg-rose-100 text-rose-700" {...keyTile('guest_phone')} />
          <Tile label="Guest email" value={kpi.email} icon={<Mail className="h-4 w-4" />} tone="bg-violet-100 text-violet-700" {...keyTile('guest_email')} />
          <Tile label="AI review waiting" value={kpi.pendingAi} icon={<Bot className="h-4 w-4" />} tone="bg-fuchsia-100 text-fuchsia-700"
            sub={`${kpi.asked} asked · ${kpi.replied} answered`} active={f.pendingAi} onClick={() => set({ pendingAi: !f.pendingAi })} />
        </div>

        {/* Toolbar */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={e => { e.preventDefault(); setQ(search.trim()) }} className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input value={search} onChange={e => { setSearch(e.target.value); if (!e.target.value) setQ('') }} placeholder="Booking / IS no. / guest — Enter"
                className="w-64 rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm focus:border-teal-500 focus:outline-none" />
            </form>
            <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm">
              {PRESETS.map(p => (
                <button key={p} onClick={() => set({ preset: p })} className={cn('px-3 py-1.5 font-medium', f.preset === p ? 'bg-teal-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50')}>D-{p}</button>
              ))}
              <button onClick={() => set({ preset: 'custom', from: f.from || range.from, to: f.to || range.to })} className={cn('px-3 py-1.5 font-medium', f.preset === 'custom' ? 'bg-teal-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50')}>Custom</button>
            </div>
            {f.preset === 'custom' && (
              <div className="flex items-center gap-1 text-sm">
                <input type="date" value={f.from} onChange={e => set({ from: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1.5" />
                <span className="text-slate-400">→</span>
                <input type="date" value={f.to} onChange={e => set({ to: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1.5" />
              </div>
            )}
            <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm">
              {(['ALL', 'VIETNAM', 'SRILANKA', 'SGMY'] as Country[]).map(c => (
                <button key={c} onClick={() => set({ country: c })} className={cn('px-3 py-1.5 font-medium', f.country === c ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50')}>
                  {c === 'ALL' ? 'All' : c === 'VIETNAM' ? '🇻🇳 VN' : c === 'SRILANKA' ? '🇱🇰 SL' : '🇸🇬 SG & MY'}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-sm text-slate-600">
              <input type="checkbox" checked={f.onlyMissing} onChange={e => set({ onlyMissing: e.target.checked })} /> Only files with something missing
            </label>
            <div className="ml-auto flex items-center gap-2">
              <select value={f.sort} onChange={e => set({ sort: e.target.value as Sort })} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
                <option value="arrival">Sort: arrival</option>
                <option value="most">Sort: most missing</option>
                <option value="lastSent">Sort: asked longest ago</option>
                <option value="agent">Sort: agent</option>
              </select>
              <button onClick={() => setAdvanced(v => !v)} className={cn('inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium', advanced ? 'border-teal-400 bg-teal-50 text-teal-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50')}>
                <SlidersHorizontal className="h-4 w-4" /> Advanced <ChevronDown className={cn('h-3.5 w-3.5 transition', advanced && 'rotate-180')} />
              </button>
            </div>
          </div>

          {/* Missing type + stage chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-400"><Filter className="mr-1 inline h-3 w-3" />Missing</span>
            {MISSING_KEYS.map(k => (
              <button key={k} onClick={() => set({ keys: toggle(f.keys, k) })}
                className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold', f.keys.includes(k) ? MISSING_META[k].tone + ' ring-2 ring-offset-1 ring-teal-400' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}>
                {MISSING_META[k].icon} {MISSING_META[k].short}
              </button>
            ))}
            {f.keys.length > 1 && (
              <button onClick={() => set({ match: f.match === 'any' ? 'all' : 'any' })} className="rounded-full border border-dashed border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-500">
                match {f.match === 'any' ? 'ANY' : 'ALL'}
              </button>
            )}
            <span className="mx-2 h-4 w-px bg-slate-200" />
            <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Status</span>
            {(Object.keys(STAGE_META) as OutreachStage[]).map(s => (
              <button key={s} onClick={() => set({ stages: toggle(f.stages, s) })}
                className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold', f.stages.includes(s) ? STAGE_META[s].tone + ' ring-2 ring-offset-1 ring-teal-400' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}>
                {STAGE_META[s].label}
              </button>
            ))}
          </div>

          {advanced && (
            <div className="grid gap-4 border-t border-slate-100 pt-3 md:grid-cols-2 xl:grid-cols-4">
              <div>
                <p className="mb-1 text-xs font-semibold text-slate-500">Agent ({agentCounts.length})</p>
                <input value={agentSearch} onChange={e => setAgentSearch(e.target.value)} placeholder="Search agents" className="mb-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <div className="max-h-40 space-y-0.5 overflow-y-auto pr-1">
                  {agentCounts.filter(([a]) => !agentSearch || a.toLowerCase().includes(agentSearch.toLowerCase())).map(([a, n]) => (
                    <label key={a || '_'} className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-slate-50">
                      <input type="checkbox" checked={f.agents.includes(a)} onChange={() => set({ agents: toggle(f.agents, a) })} />
                      <span className="flex-1 truncate">{a || <i className="text-slate-400">No agent</i>}</span>
                      <span className="text-xs text-slate-400">{n}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <div>
                  <p className="mb-1 text-xs font-semibold text-slate-500">File handler</p>
                  <select multiple value={f.handlers} onChange={e => set({ handlers: Array.from(e.target.selectedOptions).map(o => o.value) })} className="h-24 w-full rounded-lg border border-slate-300 px-2 py-1 text-sm">
                    {handlerList.map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold text-slate-500">Source</p>
                  <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm">
                    {(['ALL', 'B2B', 'B2C'] as const).map(s => (
                      <button key={s} onClick={() => set({ source: s })} className={cn('flex-1 px-2 py-1', f.source === s ? 'bg-slate-800 text-white' : 'bg-white text-slate-600')}>{s === 'ALL' ? 'All' : s}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="space-y-3">
                <div>
                  <p className="mb-1 text-xs font-semibold text-slate-500">Days to arrival: D-{Math.max(0, f.dMin)} … D-{f.dMax}</p>
                  <div className="flex items-center gap-2">
                    <input type="number" min={-1} max={60} value={f.dMin} onChange={e => set({ dMin: Number(e.target.value) })} className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                    <span className="text-slate-400">to</span>
                    <input type="number" min={0} max={60} value={f.dMax} onChange={e => set({ dMax: Number(e.target.value) })} className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                  </div>
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold text-slate-500">Reachability</p>
                  <select value={f.contact} onChange={e => set({ contact: e.target.value as Contact })} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
                    <option value="any">Any</option>
                    <option value="noEmail">No email for guest or agent</option>
                    <option value="noPhone">No phone for guest or agent</option>
                    <option value="noContactAtAll">Nobody reachable (call the agent!)</option>
                    <option value="agentOnly">Only the agent reachable</option>
                  </select>
                </div>
              </div>
              <div className="space-y-3">
                <div>
                  <p className="mb-1 text-xs font-semibold text-slate-500">At least N reminders sent</p>
                  <input type="number" min={0} max={30} value={f.minReminders} onChange={e => set({ minReminders: Number(e.target.value) })} className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={f.pendingAi} onChange={e => set({ pendingAi: e.target.checked })} /> AI suggestion waiting for review</label>
                <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={f.showTests} onChange={e => set({ showTests: e.target.checked })} /> Show test bookings</label>
                <button onClick={() => setF({ ...DEFAULTS, preset: f.preset, from: f.from, to: f.to, country: f.country })} className="text-xs font-semibold text-rose-600 hover:underline">Reset advanced filters</button>
              </div>
            </div>
          )}

          {activePills.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
              {activePills.map(p => (
                <span key={p.label} className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-800">
                  {p.label}<button onClick={p.clear}><X className="h-3 w-3" /></button>
                </span>
              ))}
              <button onClick={() => set({ keys: [], stages: [], agents: [], handlers: [], source: 'ALL', contact: 'any', dMin: -1, dMax: 60, minReminders: 0, pendingAi: false })} className="text-xs text-slate-500 hover:underline">Clear all</button>
            </div>
          )}
        </div>

        {/* Bulk bar */}
        {selected.size > 0 && (
          <div className="sticky top-2 z-10 flex items-center justify-between rounded-xl border border-teal-300 bg-teal-50 px-4 py-2 shadow">
            <span className="text-sm font-medium text-teal-900">{selected.size} selected</span>
            <div className="flex items-center gap-2">
              {bulk && <span className="text-xs text-teal-800">{bulk.done}/{bulk.total} · {bulk.ok} sent</span>}
              <button disabled={!!bulk} onClick={bulkSend} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
                {bulk ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Ask selected now
              </button>
              <button onClick={() => setSelected(new Set())} className="text-sm text-slate-600 hover:underline">Clear</button>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2 text-sm text-slate-500">
            <span><b className="text-slate-800">{filtered.length}</b> of {base.length} files</span>
            {loading && <span className="inline-flex items-center gap-1 text-xs"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-3 py-2">
                    <input type="checkbox" checked={filtered.length > 0 && filtered.every(r => selected.has(r.bookingRef))}
                      onChange={e => setSelected(e.target.checked ? new Set(filtered.filter(r => r.missing.length).map(r => r.bookingRef)) : new Set())} />
                  </th>
                  <th className="px-3 py-2">Arrival</th>
                  <th className="px-3 py-2">Booking</th>
                  <th className="px-3 py-2">Missing</th>
                  <th className="px-3 py-2">Reach</th>
                  <th className="px-3 py-2">Outreach</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && !loading && (
                  <tr><td colSpan={7} className="px-4 py-16 text-center text-slate-400">
                    <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-400" />
                    {rows.length ? 'Nothing matches these filters.' : 'No files arriving in this window.'}
                  </td></tr>
                )}
                {filtered.map(r => (
                  <tr key={r.bookingRef} onClick={() => openRow(r.bookingRef)}
                    className={cn('cursor-pointer border-t border-slate-100 hover:bg-teal-50/40', open === r.bookingRef && 'bg-teal-50/70')}>
                    <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                      <input type="checkbox" disabled={!r.missing.length} checked={selected.has(r.bookingRef)}
                        onChange={() => setSelected(s => { const n = new Set(s); if (n.has(r.bookingRef)) n.delete(r.bookingRef); else n.add(r.bookingRef); return n })} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <span className={cn('mr-2 inline-block min-w-[44px] rounded-md px-1.5 py-0.5 text-center text-xs font-bold', dBadge(r.daysToGo))}>D-{r.daysToGo}</span>
                      <span className="text-slate-700">{r.arrival.slice(5)}</span>
                    </td>
                    <td className="max-w-[280px] px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span>{FLAG[r.country ?? ''] ?? '🌏'}</span>
                        <span className="font-semibold text-slate-900">{r.bookingRef}</span>
                        {r.isNumber && <span className="text-xs text-slate-400">{r.isNumber}</span>}
                        {r.source === 'B2C' && <span className="rounded bg-pink-100 px-1 text-[10px] font-bold text-pink-700">B2C</span>}
                        {r.marks.test && <span className="rounded bg-zinc-200 px-1 text-[10px] font-bold text-zinc-700">TEST</span>}
                        {r.marks.hotelOnly && <span className="rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800">HO</span>}
                        {r.marks.flightOnly && <span className="rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800">FO</span>}
                        {r.marks.activityOnly && <span className="rounded bg-violet-100 px-1 text-[10px] font-bold text-violet-800">AO</span>}
                      </div>
                      <p className="truncate text-xs text-slate-500">{r.leadName ?? '—'} · {r.pax} pax · {r.agent ?? 'No agent'}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      {r.missing.length === 0 ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Complete</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {MISSING_KEYS.map(k => {
                            const items = r.missing.filter(m => m.key === k)
                            if (!items.length) return null
                            return (
                              <span key={k} title={items.map(i => i.detail).join('\n')} className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold', MISSING_META[k].tone)}>
                                {MISSING_META[k].icon} {k === 'own_hotel' ? `Hotel${items.length > 1 ? ` ×${items.length}` : ` · ${items[0].city}`}` : MISSING_META[k].short}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                      <span title={r.contacts.guestEmails.join(', ') || 'No guest email'} className={r.contacts.guestEmails.length ? 'text-emerald-600' : 'text-slate-300'}>✉G</span>{' '}
                      <span title={r.contacts.guestPhone ?? 'No guest phone'} className={r.contacts.guestPhone ? 'text-emerald-600' : 'text-slate-300'}>☎G</span>{' '}
                      <span title={r.contacts.agentEmail ?? 'No agent email'} className={r.contacts.agentEmail ? 'text-sky-600' : 'text-slate-300'}>✉A</span>{' '}
                      <span title={r.contacts.agentPhone ?? 'No agent phone'} className={r.contacts.agentPhone ? 'text-sky-600' : 'text-slate-300'}>☎A</span>
                      {!r.contacts.guestEmails.length && !r.contacts.agentEmail && !r.contacts.guestPhone && !r.contacts.agentPhone && (
                        <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-rose-500" />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold', STAGE_META[r.outreach.stage].tone)}>{STAGE_META[r.outreach.stage].label}</span>
                      {(r.outreach.mails > 0 || r.outreach.whatsapps > 0) && (
                        <span className="ml-2 text-xs text-slate-500">
                          {r.outreach.mails}✉ {r.outreach.whatsapps}💬{r.outreach.replies ? ` ${r.outreach.replies}↩` : ''}{r.outreach.uploads ? ` ${r.outreach.uploads}📥` : ''} · {ago(r.outreach.lastSentAt)}
                        </span>
                      )}
                      {r.outreach.pendingSuggestions > 0 && (
                        <span className="ml-2 rounded-full bg-fuchsia-100 px-2 py-0.5 text-[11px] font-bold text-fuchsia-700">🧠 {r.outreach.pendingSuggestions} to review</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <span className="text-xs font-semibold text-teal-700">Open →</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {open && <MissingDetailsDrawer bookingRef={open} onClose={() => openRow(null)} onChanged={() => load()} />}
    </div>
  )
}

export default function TourMissingDetailsPage() {
  return <Suspense fallback={null}><Page /></Suspense>
}
