'use client'

/**
 * Activity Check → Final Agenda.
 *
 * The register of every tour's final agenda — the written reconfirmation
 * (agenda PDF with all details + the "this is the final agenda… ground team
 * will not be held responsible" notice) the Reconfirmation desk sends by email
 * and WhatsApp when the AI calls cannot reach the guest.
 *
 * Read-only. The server window is the date basis (arrival / departure /
 * created / on tour / sent) + From → To; everything else — country, status,
 * file handler, agent, channel, reason, delivery, search — narrows the loaded
 * rows in the browser, and the Excel download is exactly what is on screen.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ScrollText, Send, CheckCircle2, XCircle, Hourglass, ShieldAlert, Bot, Users, FileSpreadsheet, Search, X,
  Loader2, RefreshCw, CalendarDays, ExternalLink, Copy, BarChart3, Table2, LayoutList, Mail, MessageCircle,
  ArrowUpDown, FileText, Siren, Building2, UserCog, Filter, ChevronRight, Phone, Clock, Info, Eye,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Card } from '@/components/ui/card'
import { useFollowSidebarCountry, isSgMyCountry } from '@/hooks/use-country-filter'
import FinalAgendaD7 from '@/components/activity-check/final-agenda-d7'
import {
  D7_CLASSES, D7_META, MARK_META, d7ClassOf,
  COUNTRY_GROUPS, DATE_BASES, DATE_BASIS_META, FA_STATUSES, FA_STATUS_META, FINAL_AGENDA_NOTICE, METHOD_META,
  REASON_META, SHOW_META, basisDate, countryGroup, countryLabel, isSent, shiftDay,
  type D7Class, type DateBasis, type FaPayload, type FaRow, type FaStatus, type ServiceMark, type ShowScope, type Tone,
} from '@/lib/final-agenda-shared'

// ─── Small vocab ─────────────────────────────────────────────────────────────

type Preset = 'around' | 'today' | 'tomorrow' | 'next7' | 'next14' | 'last7' | 'last30' | 'thisMonth' | 'nextMonth' | 'lastMonth' | 'custom'
const PRESETS: { id: Preset; label: string }[] = [
  { id: 'around', label: '−7 → +14 days' },
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'next7', label: 'Next 7 days' },
  { id: 'next14', label: 'Next 14 days' },
  { id: 'last7', label: 'Last 7 days' },
  { id: 'last30', label: 'Last 30 days' },
  { id: 'thisMonth', label: 'This month' },
  { id: 'nextMonth', label: 'Next month' },
  { id: 'lastMonth', label: 'Last month' },
  { id: 'custom', label: 'Custom' },
]

type Delivery = 'ALL' | 'BOTH' | 'EMAIL' | 'WHATSAPP' | 'EMAIL_FAILED' | 'WA_FAILED' | 'NONE'
const DELIVERY_LABEL: Record<Delivery, string> = {
  ALL: 'Any delivery', BOTH: 'Email + WhatsApp', EMAIL: 'Email delivered', WHATSAPP: 'WhatsApp delivered',
  EMAIL_FAILED: 'Email failed / internal only', WA_FAILED: 'A WhatsApp failed', NONE: 'Nothing delivered',
}

type View = 'register' | 'days' | 'insights'
type SortKey = 'basis' | 'ref' | 'guest' | 'country' | 'arrival' | 'created' | 'sent' | 'status' | 'handler' | 'agent' | 'tries' | 'lead'

const TONE_PILL: Record<Tone, string> = {
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  teal: 'bg-teal-50 text-teal-700 ring-teal-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
  zinc: 'bg-zinc-50 text-zinc-500 ring-zinc-200',
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
}
const TONE_BAR: Record<Tone, string> = {
  emerald: 'bg-emerald-500', rose: 'bg-rose-500', amber: 'bg-amber-500', violet: 'bg-violet-500', sky: 'bg-sky-500',
  teal: 'bg-teal-500', slate: 'bg-slate-400', zinc: 'bg-zinc-300', indigo: 'bg-indigo-500',
}

const colomboToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

function presetRange(p: Preset, today: string): { from: string; to: string } | null {
  const [y, m] = today.split('-').map(Number)
  const monthOf = (yy: number, mm: number) => {
    const first = new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10)
    const last = new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10)
    return { from: first, to: last }
  }
  switch (p) {
    case 'around': return { from: shiftDay(today, -7), to: shiftDay(today, 14) }
    case 'today': return { from: today, to: today }
    case 'tomorrow': return { from: shiftDay(today, 1), to: shiftDay(today, 1) }
    case 'next7': return { from: today, to: shiftDay(today, 7) }
    case 'next14': return { from: today, to: shiftDay(today, 14) }
    case 'last7': return { from: shiftDay(today, -7), to: today }
    case 'last30': return { from: shiftDay(today, -30), to: today }
    case 'thisMonth': return monthOf(y, m)
    case 'nextMonth': return m === 12 ? monthOf(y + 1, 1) : monthOf(y, m + 1)
    case 'lastMonth': return m === 1 ? monthOf(y - 1, 12) : monthOf(y, m - 1)
    default: return null
  }
}

const fmtDay = (d: string | null | undefined) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '—'
const fmtDayLong = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
const fmtStamp = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' }) : '—'

function deliveryOf(r: FaRow): Delivery[] {
  const out: Delivery[] = []
  const emailGood = !!r.emailOk && !!r.emailReachedClient
  if (emailGood && r.waSent) out.push('BOTH')
  if (emailGood) out.push('EMAIL')
  if (r.waSent) out.push('WHATSAPP')
  if (r.emailOk === false || (r.emailOk && !r.emailReachedClient)) out.push('EMAIL_FAILED')
  if (r.waFailed) out.push('WA_FAILED')
  if (isSent(r) && !emailGood && !r.waSent) out.push('NONE')
  return out
}

const PREFS_KEY = 'activity-check:final-agenda:prefs'
interface Prefs { basis: DateBasis; preset: Preset; show: ShowScope; view: View; hideTest: boolean }

// ─── Board ───────────────────────────────────────────────────────────────────

export default function FinalAgendaBoard() {
  const today = colomboToday()
  const [prefs, setPrefs] = useState<Prefs>({ basis: 'arrival', preset: 'around', show: 'desk', view: 'register', hideTest: true })
  const [{ from, to }, setRange] = useState(() => presetRange('around', today)!)
  const [includeCancelled, setIncludeCancelled] = useState(false)

  const [data, setData] = useState<FaPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  const [q, setQ] = useState('')
  const [country, setCountry] = useState('ALL')
  useFollowSidebarCountry(c => setCountry(isSgMyCountry(c) ? 'SG_MY' : c === 'ALL' ? 'ALL' : c))
  const [statuses, setStatuses] = useState<Set<FaStatus>>(new Set())
  const [channel, setChannel] = useState<'ALL' | 'B2B' | 'B2C'>('ALL')
  const [handler, setHandler] = useState('')
  const [agent, setAgent] = useState('')
  const [reason, setReason] = useState('')
  const [delivery, setDelivery] = useState<Delivery>('ALL')
  const [urgentOnly, setUrgentOnly] = useState(false)
  const [mark, setMark] = useState<'' | ServiceMark | 'NONE'>('')
  const [recon, setRecon] = useState<'' | D7Class | 'NO_REASON'>('')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'basis', dir: 1 })
  const [openRef, setOpenRef] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [showMore, setShowMore] = useState(false)

  // Remember the basis / window / view between visits.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY)
      if (!raw) return
      const p = JSON.parse(raw) as Partial<Prefs>
      const next: Prefs = {
        basis: DATE_BASES.includes(p.basis as DateBasis) ? (p.basis as DateBasis) : 'arrival',
        preset: PRESETS.some(x => x.id === p.preset) && p.preset !== 'custom' ? (p.preset as Preset) : 'around',
        show: p.show === 'sent' || p.show === 'all' ? p.show : 'desk',
        view: p.view === 'days' || p.view === 'insights' ? p.view : 'register',
        hideTest: p.hideTest !== false,
      }
      setPrefs(next)
      setRange(presetRange(next.preset, today)!)
    } catch { /* first visit */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const patchPrefs = (p: Partial<Prefs>) => setPrefs(prev => {
    const next = { ...prev, ...p }
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)) } catch { /* private mode */ }
    return next
  })

  const load = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      const sp = new URLSearchParams({ basis: prefs.basis, from, to })
      if (includeCancelled) sp.set('cancelled', '1')
      const res = await fetch(`/api/activity-check/final-agenda?${sp}`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Could not load the register')
      setData(json.data as FaPayload)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load the register')
    } finally {
      setLoading(false)
    }
  }, [prefs.basis, from, to, includeCancelled])
  useEffect(() => { load() }, [load])

  const pickPreset = (p: Preset) => {
    patchPrefs({ preset: p })
    const r = presetRange(p, today)
    if (r) setRange(r)
  }
  const setCustom = (k: 'from' | 'to', v: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return
    patchPrefs({ preset: 'custom' })
    setRange(prev => ({ ...prev, [k]: v }))
  }

  // ── Narrowing, in two stages: everything but status (for the chip counts), then status. ──
  const all = useMemo(() => data?.rows ?? [], [data])
  const base = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const digits = needle.replace(/\D/g, '')
    return all.filter(r => {
      if (prefs.hideTest && r.test) return false
      if (prefs.show === 'sent' && !isSent(r)) return false
      if (prefs.show === 'desk' && r.status === 'NOT_OPENED') return false
      if (country !== 'ALL' && countryGroup(r.country) !== country) return false
      if (channel !== 'ALL' && r.channel !== channel) return false
      if (handler && (handler === '__none' ? !!r.fileHandler : r.fileHandler !== handler)) return false
      if (agent && r.agent !== agent) return false
      if (reason && r.reason !== reason) return false
      if (delivery !== 'ALL' && !deliveryOf(r).includes(delivery)) return false
      if (urgentOnly && !isUrgent(r)) return false
      if (mark && (mark === 'NONE' ? !!r.mark : r.mark !== mark)) return false
      if (recon && (recon === 'NO_REASON' ? d7ClassOf(r) !== 'WAITING' || !!r.delay : d7ClassOf(r) !== recon)) return false
      if (needle) {
        const hay = [r.ref, r.isNumber, r.cntlNumber, r.agentBookingId, r.guest, r.agent, r.fileHandler, r.emailTo, ...r.emailCc, r.pdfName, r.delay?.label, r.delay?.note]
          .filter(Boolean).join(' ').toLowerCase()
        const phoneHit = digits.length >= 6 && r.whatsapp.some(w => w.phone.includes(digits))
        if (!hay.includes(needle) && !phoneHit) return false
      }
      return true
    })
  }, [all, q, prefs.hideTest, prefs.show, country, channel, handler, agent, reason, delivery, urgentOnly, mark, recon])

  const rows = useMemo(() => {
    const list = statuses.size ? base.filter(r => statuses.has(r.status)) : base
    const val = (r: FaRow): string | number => {
      switch (sort.key) {
        case 'basis': return basisDate(r, prefs.basis)
        case 'ref': return r.ref
        case 'guest': return r.guest.toLowerCase()
        case 'country': return r.country ?? ''
        case 'arrival': return r.arrival
        case 'created': return r.created
        case 'sent': return r.sentAt ?? ''
        case 'status': return FA_STATUSES.indexOf(r.status)
        case 'handler': return (r.fileHandler ?? '~').toLowerCase()
        case 'agent': return (r.agent ?? '~').toLowerCase()
        case 'tries': return r.tries
        case 'lead': return r.sentLeadDays ?? -999
      }
    }
    return [...list].sort((a, b) => {
      const x = val(a), y = val(b)
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.ref.localeCompare(b.ref)
    })
  }, [base, statuses, sort, prefs.basis])

  const statusCounts = useMemo(() => {
    const m = new Map<FaStatus, number>()
    for (const r of base) m.set(r.status, (m.get(r.status) ?? 0) + 1)
    return m
  }, [base])
  const countryCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of all) {
      if (prefs.hideTest && r.test) continue
      if (prefs.show === 'sent' && !isSent(r)) continue
      if (prefs.show === 'desk' && r.status === 'NOT_OPENED') continue
      m.set(countryGroup(r.country), (m.get(countryGroup(r.country)) ?? 0) + 1)
    }
    return m
  }, [all, prefs.hideTest, prefs.show])

  const stats = useMemo(() => {
    const sent = rows.filter(isSent)
    const reached = rows.filter(r => r.status === 'REACHED').length
    const leads = sent.map(r => r.sentLeadDays).filter((x): x is number => x != null)
    return {
      files: rows.length,
      pax: rows.reduce((s, r) => s + r.totalPax, 0),
      sent: sent.length,
      reached,
      notReached: rows.filter(r => r.status === 'NOT_REACHED').length,
      pending: rows.filter(r => r.status === 'DUE' || r.status === 'ATTENTION').length,
      calling: rows.filter(r => r.status === 'IN_CALLS').length,
      callOk: rows.filter(r => r.status === 'CALL_OK' || r.status === 'OTHER_OK').length,
      rate: sent.length ? Math.round((reached / sent.length) * 100) : null,
      avgLead: leads.length ? leads.reduce((s, x) => s + x, 0) / leads.length : null,
      urgent: rows.filter(isUrgent).length,
    }
  }, [rows])

  const activeFilters = [
    country !== 'ALL' && { k: 'country', label: COUNTRY_GROUPS.find(c => c.key === country)?.label ?? country, clear: () => setCountry('ALL') },
    channel !== 'ALL' && { k: 'channel', label: channel, clear: () => setChannel('ALL') },
    handler && { k: 'handler', label: `Handler: ${handler === '__none' ? 'none' : handler}`, clear: () => setHandler('') },
    agent && { k: 'agent', label: `Agent: ${agent}`, clear: () => setAgent('') },
    reason && { k: 'reason', label: REASON_META[reason as keyof typeof REASON_META] ?? reason, clear: () => setReason('') },
    delivery !== 'ALL' && { k: 'delivery', label: DELIVERY_LABEL[delivery], clear: () => setDelivery('ALL') },
    urgentOnly && { k: 'urgent', label: 'Urgent only', clear: () => setUrgentOnly(false) },
    mark && { k: 'mark', label: mark === 'NONE' ? 'No Only-mark' : MARK_META[mark].label, clear: () => setMark('') },
    recon && { k: 'recon', label: recon === 'NO_REASON' ? 'Pending, no reason' : D7_META[recon].label, clear: () => setRecon('') },
    statuses.size > 0 && { k: 'status', label: Array.from(statuses).map(s => FA_STATUS_META[s].short).join(' + '), clear: () => setStatuses(new Set()) },
    q.trim() && { k: 'q', label: `“${q.trim()}”`, clear: () => setQ('') },
  ].filter(Boolean) as { k: string; label: string; clear: () => void }[]
  const clearAll = () => { activeFilters.forEach(f => f.clear()) }

  const toggleStatus = (s: FaStatus) => setStatuses(prev => {
    const n = new Set(prev)
    if (n.has(s)) n.delete(s); else n.add(s)
    return n
  })
  const onlyStatus = (...s: FaStatus[]) => setStatuses(new Set(s))

  const doExport = async () => {
    if (!rows.length) { toast.error('Nothing to export — loosen the filters'); return }
    setExporting(true)
    try {
      const { downloadFinalAgendaWorkbook } = await import('@/lib/final-agenda-workbook')
      await downloadFinalAgendaWorkbook({
        rows, basis: prefs.basis, from, to,
        filterLabel: [SHOW_META[prefs.show].label, ...activeFilters.map(f => f.label), prefs.hideTest ? 'test bookings hidden' : ''].filter(Boolean).join(' · '),
      })
      toast.success(`Excel ready — ${rows.length} files`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setExporting(false)
    }
  }

  const copyNotice = async () => {
    try {
      await navigator.clipboard.writeText(FINAL_AGENDA_NOTICE.join('\n\n'))
      toast.success('Notice copied')
    } catch { toast.error('Could not copy') }
  }

  const open = openRef ? all.find(r => r.ref === openRef) ?? null : null

  return (
    <div className="space-y-4">
      {/* ── The notice ─────────────────────────────────────────────────────── */}
      <div className="relative overflow-hidden rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-rose-50 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="rounded-xl bg-amber-500/15 p-2.5 text-amber-700"><ScrollText className="h-5 w-5" /></span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-700">Final agenda notice · sent word for word</p>
              <div className="mt-1.5 space-y-1.5 text-sm leading-relaxed text-slate-800">
                {FINAL_AGENDA_NOTICE.map((l, i) => <p key={i} className={i === 1 ? 'font-semibold text-rose-800' : undefined}>{l}</p>)}
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Goes with the agenda PDF (all details) by email + WhatsApp when the D-7 AI reconfirmation calls cannot reach the guest.
                Work a booking on the <Link href="/dashboard/te/reconfirmation" className="font-semibold text-brand-700 hover:underline">Reconfirmation desk</Link>.
              </p>
            </div>
          </div>
          <button onClick={copyNotice} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50">
            <Copy className="h-3.5 w-3.5" /> Copy notice
          </button>
        </div>
      </div>

      {/* ── D-7 check ──────────────────────────────────────────────────────── */}
      <FinalAgendaD7 />

      {/* ── Window ─────────────────────────────────────────────────────────── */}
      <Card className="p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 w-16">Date by</span>
          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {DATE_BASES.map(b => (
              <button key={b} title={DATE_BASIS_META[b].hint} onClick={() => patchPrefs({ basis: b })}
                className={cn('rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                  prefs.basis === b ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
                {DATE_BASIS_META[b].label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <input type="date" value={from} onChange={e => setCustom('from', e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
            <span className="text-slate-400 text-xs">→</span>
            <input type="date" value={to} onChange={e => setCustom('to', e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
            <button onClick={load} title="Reload" className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50">
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 w-16">Window</span>
          {PRESETS.filter(p => p.id !== 'custom' || prefs.preset === 'custom').map(p => (
            <button key={p.id} onClick={() => pickPreset(p.id)}
              className={cn('rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 transition-colors',
                prefs.preset === p.id ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300')}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 w-16">Show</span>
          {(Object.keys(SHOW_META) as ShowScope[]).map(s => (
            <button key={s} title={SHOW_META[s].hint} onClick={() => patchPrefs({ show: s })}
              className={cn('rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1',
                prefs.show === s ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300')}>
              {SHOW_META[s].label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          {[{ key: 'ALL', label: 'All countries', flag: '🌏' }, ...COUNTRY_GROUPS].map(c => (
            <button key={c.key} onClick={() => setCountry(c.key)}
              className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1',
                country === c.key ? 'bg-brand-50 text-brand-700 ring-brand-300' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300')}>
              <span>{c.flag}</span>{c.label}
              <span className="tabular-nums text-slate-400">{c.key === 'ALL' ? Array.from(countryCounts.values()).reduce((s, x) => s + x, 0) : countryCounts.get(c.key) ?? 0}</span>
            </button>
          ))}
        </div>
      </Card>

      {err && (
        <Card className="border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4" /> {err}
          <button onClick={load} className="ml-auto text-xs font-semibold underline">Try again</button>
        </Card>
      )}

      {/* ── KPIs (click to filter) ─────────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        <Kpi icon={FileText} label="Files" value={stats.files} sub={`${stats.pax} guests`} tone="slate" onClick={() => setStatuses(new Set())} active={!statuses.size} />
        <Kpi icon={Send} label="Final agenda sent" value={stats.sent} tone="indigo" onClick={() => onlyStatus('REACHED', 'NOT_REACHED')} active={statuses.size === 2 && statuses.has('REACHED') && statuses.has('NOT_REACHED')} />
        <Kpi icon={CheckCircle2} label="Delivered" value={stats.reached} tone="emerald" onClick={() => onlyStatus('REACHED')} active={statuses.size === 1 && statuses.has('REACHED')} />
        <Kpi icon={XCircle} label="Reached nobody" value={stats.notReached} tone={stats.notReached ? 'rose' : 'slate'} onClick={() => onlyStatus('NOT_REACHED')} active={statuses.size === 1 && statuses.has('NOT_REACHED')} />
        <Kpi icon={Hourglass} label="Due / attention" value={stats.pending} tone={stats.pending ? 'amber' : 'slate'} onClick={() => onlyStatus('DUE', 'ATTENTION')} active={statuses.size === 2 && statuses.has('DUE') && statuses.has('ATTENTION')} />
        <Kpi icon={Bot} label="Reconfirmed, no FA" value={stats.callOk} tone="sky" onClick={() => onlyStatus('CALL_OK', 'OTHER_OK')} active={statuses.size === 2 && statuses.has('CALL_OK')} />
        <Kpi icon={BarChart3} label="Delivery rate" value={stats.rate == null ? '—' : `${stats.rate}%`} tone={stats.rate == null ? 'slate' : stats.rate >= 90 ? 'emerald' : stats.rate >= 60 ? 'amber' : 'rose'} />
        <Kpi icon={Clock} label="Avg days before arrival" value={stats.avgLead == null ? '—' : stats.avgLead.toFixed(1)} tone="violet" />
      </div>

      {stats.urgent > 0 && !urgentOnly && (
        <button onClick={() => setUrgentOnly(true)}
          className="flex w-full items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-left text-sm text-rose-800 hover:bg-rose-100">
          <Siren className="h-4 w-4 flex-shrink-0 animate-pulse" />
          <span><b>{stats.urgent}</b> {stats.urgent === 1 ? 'file arrives' : 'files arrive'} within 3 days with the final agenda not delivered (reached nobody, due or needs attention).</span>
          <span className="ml-auto inline-flex items-center gap-1 text-xs font-bold">Show them <ChevronRight className="h-3.5 w-3.5" /></span>
        </button>
      )}

      {/* ── Filters ────────────────────────────────────────────────────────── */}
      <Card className="p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="File: tour ref, IS no., CNTL, agent ref, guest, email, phone…"
              className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-7 text-xs focus:border-brand-400 focus:outline-none" />
            {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"><X className="h-3.5 w-3.5" /></button>}
          </div>
          <Select icon={UserCog} value={handler} onChange={setHandler} placeholder="All file handlers"
            options={[{ v: '__none', l: '— No file handler —' }, ...(data?.handlers ?? []).map(h => ({ v: h, l: h }))]} />
          <Select icon={Building2} value={agent} onChange={setAgent} placeholder="All agents"
            options={(data?.agents ?? []).map(a => ({ v: a, l: a }))} />
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            {(['ALL', 'B2B', 'B2C'] as const).map(c => (
              <button key={c} onClick={() => setChannel(c)}
                className={cn('rounded-md px-2.5 py-1 text-[11px] font-semibold', channel === c ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500')}>
                {c === 'ALL' ? 'B2B + B2C' : c}
              </button>
            ))}
          </div>
          <button onClick={() => setShowMore(v => !v)}
            className={cn('inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold',
              showMore ? 'border-brand-300 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600')}>
            <Filter className="h-3.5 w-3.5" /> More
          </button>
        </div>
        {showMore && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
            <Select icon={Info} value={reason} onChange={setReason} placeholder="Any send reason"
              options={Object.entries(REASON_META).map(([v, l]) => ({ v, l }))} />
            <Select icon={Mail} value={delivery === 'ALL' ? '' : delivery} onChange={v => setDelivery((v || 'ALL') as Delivery)} placeholder="Any delivery"
              options={(Object.keys(DELIVERY_LABEL) as Delivery[]).filter(d => d !== 'ALL').map(d => ({ v: d, l: DELIVERY_LABEL[d] }))} />
            <Select icon={Filter} value={mark} onChange={v => setMark(v as typeof mark)} placeholder="Any booking mark"
              options={[...(Object.keys(MARK_META) as ServiceMark[]).map(m => ({ v: m, l: MARK_META[m].label })), { v: 'NONE', l: 'No Only-mark (full tour)' }]} />
            <Select icon={CheckCircle2} value={recon} onChange={v => setRecon(v as typeof recon)} placeholder="Any reconfirmation"
              options={[...D7_CLASSES.map(k => ({ v: k, l: D7_META[k].label })), { v: 'NO_REASON', l: 'Pending — no reason recorded' }]} />
            <Toggle on={urgentOnly} onChange={setUrgentOnly} label="Urgent only (≤ 3 days, not delivered)" />
            <Toggle on={prefs.hideTest} onChange={v => patchPrefs({ hideTest: v })} label="Hide test bookings" />
            <Toggle on={includeCancelled} onChange={setIncludeCancelled} label="Include cancelled files" />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {FA_STATUSES.filter(s => prefs.show === 'all' || s !== 'NOT_OPENED').filter(s => prefs.show !== 'sent' || FA_STATUS_META[s].group === 'sent').map(s => {
            const m = FA_STATUS_META[s]
            const on = statuses.has(s)
            const n = statusCounts.get(s) ?? 0
            return (
              <button key={s} onClick={() => toggleStatus(s)} title={m.hint}
                className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 transition',
                  on ? TONE_PILL[m.tone] + ' ring-2' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300', !n && !on && 'opacity-50')}>
                <span className={cn('h-2 w-2 rounded-full', TONE_BAR[m.tone])} />{m.short}<span className="tabular-nums text-slate-400">{n}</span>
              </button>
            )
          })}
        </div>
        {activeFilters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-semibold text-slate-500">{rows.length} of {all.length} files ·</span>
            {activeFilters.map(f => (
              <span key={f.k} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                {f.label}<button onClick={f.clear} className="text-slate-400 hover:text-slate-700"><X className="h-3 w-3" /></button>
              </span>
            ))}
            <button onClick={clearAll} className="font-semibold text-brand-700 hover:underline">Clear all</button>
          </div>
        )}
      </Card>

      {/* ── Toolbar ────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1">
          {([
            { id: 'register' as const, label: 'Register', icon: Table2 },
            { id: 'days' as const, label: `By ${DATE_BASIS_META[prefs.basis].label.toLowerCase()} day`, icon: LayoutList },
            { id: 'insights' as const, label: 'Insights', icon: BarChart3 },
          ]).map(v => (
            <button key={v.id} onClick={() => patchPrefs({ view: v.id })}
              className={cn('inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold',
                prefs.view === v.id ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
              <v.icon className="h-3.5 w-3.5" /> {v.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          {data && <span>{fmtDay(data.from)} → {fmtDay(data.to)} · {DATE_BASIS_META[data.basis].label} · loaded {fmtStamp(data.generatedAt)}</span>}
          {data?.truncated && <span className="font-semibold text-amber-600">first 4,000 files — narrow the window</span>}
          <button onClick={doExport} disabled={exporting || loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />} Excel report
          </button>
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────────────────── */}
      {loading && !data ? (
        <Card className="flex items-center justify-center gap-2 p-12 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading the register…</Card>
      ) : !rows.length ? (
        <Card className="p-10 text-center">
          <ScrollText className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-2 text-sm font-semibold text-slate-600">No files for these filters</p>
          <p className="mt-1 text-xs text-slate-400">
            {prefs.show === 'sent' ? 'No final agenda went out in this window. Try "On the desk", a wider window or the "Final agenda sent" date basis.' : 'Widen the window or clear a filter.'}
          </p>
        </Card>
      ) : prefs.view === 'register' ? (
        <Register rows={rows} basis={prefs.basis} sort={sort} setSort={setSort} onOpen={setOpenRef} />
      ) : prefs.view === 'days' ? (
        <Days rows={rows} basis={prefs.basis} today={today} onOpen={setOpenRef} />
      ) : (
        <Insights rows={rows} onPick={{ handler: setHandler, agent: setAgent, reason: setReason, country: setCountry }} />
      )}

      {open && <Drawer row={open} onClose={() => setOpenRef(null)} />}
    </div>
  )
}

function isUrgent(r: FaRow): boolean {
  return r.dMinus >= 0 && r.dMinus <= 3 && (r.status === 'NOT_REACHED' || r.status === 'DUE' || r.status === 'ATTENTION')
}

// ─── Pieces ──────────────────────────────────────────────────────────────────

const KPI_TONE: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-600', indigo: 'bg-indigo-50 text-indigo-600', emerald: 'bg-emerald-50 text-emerald-600',
  rose: 'bg-rose-50 text-rose-600', amber: 'bg-amber-50 text-amber-600', sky: 'bg-sky-50 text-sky-600', violet: 'bg-violet-50 text-violet-600',
}

function Kpi({ icon: Icon, label, value, sub, tone, onClick, active }: {
  icon: React.ComponentType<{ className?: string }>; label: string; value: number | string; sub?: string
  tone: keyof typeof KPI_TONE; onClick?: () => void; active?: boolean
}) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      className={cn('flex items-center gap-3 rounded-xl border bg-white p-3 text-left transition',
        onClick ? 'hover:border-slate-300 hover:shadow-sm' : 'cursor-default',
        active && onClick ? 'border-brand-400 ring-2 ring-brand-100' : 'border-slate-200')}>
      <span className={cn('flex-shrink-0 rounded-lg p-2', KPI_TONE[tone])}><Icon className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block text-xl font-bold leading-none tabular-nums text-slate-900">{typeof value === 'number' ? value.toLocaleString() : value}</span>
        <span className="mt-1 block truncate text-[10px] uppercase tracking-wider text-slate-400">{label}{sub ? ` · ${sub}` : ''}</span>
      </span>
    </button>
  )
}

function Select({ icon: Icon, value, onChange, placeholder, options }: {
  icon: React.ComponentType<{ className?: string }>; value: string; onChange: (v: string) => void; placeholder: string
  options: { v: string; l: string }[]
}) {
  return (
    <label className={cn('relative inline-flex items-center rounded-lg border text-[11px]', value ? 'border-brand-300 bg-brand-50' : 'border-slate-200 bg-white')}>
      <Icon className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
      <select value={value} onChange={e => onChange(e.target.value)} className="max-w-[220px] appearance-none bg-transparent py-1.5 pl-7 pr-6 font-semibold text-slate-700 focus:outline-none">
        <option value="">{placeholder}</option>
        {options.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
      <ChevronRight className="pointer-events-none absolute right-1.5 h-3 w-3 rotate-90 text-slate-400" />
    </label>
  )
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button onClick={() => onChange(!on)} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
      <span className={cn('relative h-4 w-7 rounded-full transition', on ? 'bg-brand-600' : 'bg-slate-300')}>
        <span className={cn('absolute top-0.5 h-3 w-3 rounded-full bg-white transition', on ? 'left-3.5' : 'left-0.5')} />
      </span>
      {label}
    </button>
  )
}

function StatusPill({ s }: { s: FaStatus }) {
  const m = FA_STATUS_META[s]
  return (
    <span title={m.hint} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ring-1', TONE_PILL[m.tone])}>
      <span className={cn('h-1.5 w-1.5 rounded-full', TONE_BAR[m.tone])} />{m.short}
    </span>
  )
}

function Channels({ r }: { r: FaRow }) {
  if (!isSent(r)) return <span className="text-slate-300">—</span>
  const emailGood = !!r.emailOk && !!r.emailReachedClient
  return (
    <span className="inline-flex items-center gap-1">
      {r.emailOk != null && (
        <span title={r.emailTo ? `${r.emailTo}${r.emailError ? ` — ${r.emailError}` : ''}` : 'No email'}
          className={cn('inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-bold', emailGood ? 'bg-sky-50 text-sky-700' : 'bg-rose-50 text-rose-600 line-through')}>
          <Mail className="h-3 w-3" />
        </span>
      )}
      {r.whatsapp.map((w, i) => (
        <span key={i} title={`${w.who} +${w.phone}${w.error ? ` — ${w.error}` : ''}`}
          className={cn('inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-bold', w.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600 line-through')}>
          <MessageCircle className="h-3 w-3" />{w.who === 'agent' ? 'A' : w.who === 'test' ? 'T' : 'G'}
        </span>
      ))}
    </span>
  )
}

// ─── Register ────────────────────────────────────────────────────────────────

function Register({ rows, basis, sort, setSort, onOpen }: {
  rows: FaRow[]; basis: DateBasis; sort: { key: SortKey; dir: 1 | -1 }
  setSort: (s: { key: SortKey; dir: 1 | -1 }) => void; onOpen: (ref: string) => void
}) {
  const [limit, setLimit] = useState(300)
  const Th = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={cn('whitespace-nowrap px-3 py-2 text-left font-semibold', className)}>
      <button onClick={() => setSort({ key: k, dir: sort.key === k ? (sort.dir === 1 ? -1 : 1) : 1 })}
        className={cn('inline-flex items-center gap-1 hover:text-slate-800', sort.key === k && 'text-brand-700')}>
        {children}<ArrowUpDown className="h-3 w-3 opacity-50" />
      </button>
    </th>
  )
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <Th k="ref">File</Th>
              <Th k="guest">Guest</Th>
              <Th k="country">Country</Th>
              <Th k="arrival">Tour</Th>
              <th className="px-3 py-2 text-left font-semibold">Client</th>
              <Th k="status">Status</Th>
              <Th k="sent">Final agenda sent</Th>
              <Th k="lead">D-</Th>
              <th className="px-3 py-2 text-left font-semibold">Delivered to</th>
              <Th k="tries">AI tries</Th>
              <Th k="handler">File handler</Th>
              <Th k="agent">Agent</Th>
              <Th k="created">Created</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.slice(0, limit).map(r => (
              <tr key={r.ref} onClick={() => onOpen(r.ref)}
                className={cn('cursor-pointer hover:bg-brand-50/40', r.status === 'NOT_REACHED' && 'bg-rose-50/40', isUrgent(r) && 'border-l-2 border-l-rose-500')}>
                <td className="px-3 py-2">
                  <p className="font-bold text-slate-900">{r.ref}{r.mark && <MarkTag mark={r.mark} />}{r.test && <span className="ml-1 rounded bg-zinc-100 px-1 text-[9px] text-zinc-500">TEST</span>}</p>
                  <p className="text-[10px] text-slate-400">{[r.isNumber, r.cntlNumber, r.agentBookingId].filter(Boolean).join(' · ') || '—'}</p>
                </td>
                <td className="px-3 py-2">
                  <p className="max-w-[180px] truncate font-medium text-slate-800">{r.guest}</p>
                  <p className="text-[10px] text-slate-400">{r.pax} · {r.channel}</p>
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-slate-600">{countryLabel(r.country)}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <p className="font-medium text-slate-700">{fmtDay(r.arrival)} → {fmtDay(r.departure)}</p>
                  <p className={cn('text-[10px]', r.dMinus < 0 ? 'text-slate-400' : r.dMinus <= 3 ? 'font-bold text-rose-600' : 'text-slate-400')}>
                    {r.dMinus < 0 ? (r.departure >= colomboToday() ? 'on tour' : 'finished') : r.dMinus === 0 ? 'arrives today' : `D-${r.dMinus}`} · {r.nights}N
                  </p>
                </td>
                <td className="px-3 py-2"><ClientCell r={r} /></td>
                <td className="px-3 py-2"><StatusPill s={r.status} /></td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {r.sentAt ? (
                    <>
                      <p className="font-medium text-slate-700">{fmtStamp(r.sentAt)}</p>
                      <p className="max-w-[170px] truncate text-[10px] text-slate-400">{r.reason ? REASON_META[r.reason] : ''}</p>
                    </>
                  ) : <span className="text-slate-300">—</span>}
                </td>
                <td className="px-3 py-2 tabular-nums text-slate-600">{r.sentLeadDays ?? '—'}</td>
                <td className="px-3 py-2"><Channels r={r} /></td>
                <td className="px-3 py-2 tabular-nums text-slate-600">{r.tries || '—'}{r.answeredTries ? <span className="ml-1 text-sky-600">✓</span> : null}</td>
                <td className="px-3 py-2 max-w-[140px] truncate text-slate-600">{r.fileHandler ?? <span className="text-slate-300">—</span>}</td>
                <td className="px-3 py-2 max-w-[160px] truncate text-slate-600">{r.agent ?? '—'}</td>
                <td className="px-3 py-2 whitespace-nowrap text-slate-500">{fmtDay(r.created)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button onClick={() => setLimit(l => l + 300)} className="w-full border-t border-slate-100 py-2 text-xs font-semibold text-brand-700 hover:bg-slate-50">
          Show more ({rows.length - limit} left) — the Excel report always has all {rows.length}
        </button>
      )}
      <p className="border-t border-slate-100 px-3 py-1.5 text-[10px] text-slate-400">
        Sorted by {basis === 'sent' ? 'send' : DATE_BASIS_META[basis].label.toLowerCase()} date by default · click a row for the full receipt · red edge = arrives within 3 days and not delivered
      </p>
    </Card>
  )
}

// ─── By day ──────────────────────────────────────────────────────────────────

function Days({ rows, basis, today, onOpen }: { rows: FaRow[]; basis: DateBasis; today: string; onOpen: (ref: string) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, FaRow[]>()
    for (const r of rows) {
      const d = basisDate(r, basis)
      m.set(d, [...(m.get(d) ?? []), r])
    }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows, basis])
  return (
    <div className="space-y-3">
      {groups.map(([d, rs]) => {
        const sent = rs.filter(isSent).length
        const bad = rs.filter(r => r.status === 'NOT_REACHED' || r.status === 'ATTENTION' || r.status === 'DUE').length
        return (
          <Card key={d} className={cn('overflow-hidden', d === today && 'ring-2 ring-brand-300')}>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-2">
              <CalendarDays className="h-4 w-4 text-slate-400" />
              <p className="text-sm font-bold text-slate-800">{fmtDayLong(d)}{d === today && <span className="ml-2 rounded bg-brand-600 px-1.5 py-0.5 text-[9px] text-white">TODAY</span>}</p>
              <span className="text-[11px] text-slate-500">{rs.length} files · {rs.reduce((s, r) => s + r.totalPax, 0)} guests · {sent} sent</span>
              {bad > 0 && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">{bad} not delivered</span>}
              <StackBar rows={rs} className="ml-auto w-40" />
            </div>
            <div className="grid gap-px bg-slate-100 sm:grid-cols-2 xl:grid-cols-3">
              {rs.map(r => (
                <button key={r.ref} onClick={() => onOpen(r.ref)} className="flex items-start gap-3 bg-white px-4 py-2.5 text-left hover:bg-brand-50/40">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-xs font-bold text-slate-900">{r.ref}<StatusPill s={r.status} /></p>
                    <p className="truncate text-[11px] text-slate-600">{r.guest} · {r.pax}</p>
                    <p className="truncate text-[10px] text-slate-400">{countryLabel(r.country)} · {r.agent ?? '—'}{r.fileHandler ? ` · ${r.fileHandler}` : ''}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Channels r={r} />
                    {r.sentAt && <span className="text-[10px] text-slate-400">{fmtStamp(r.sentAt)}</span>}
                  </div>
                </button>
              ))}
            </div>
          </Card>
        )
      })}
    </div>
  )
}

function StackBar({ rows, className }: { rows: FaRow[]; className?: string }) {
  const total = rows.length || 1
  const parts = FA_STATUSES.map(s => ({ s, n: rows.filter(r => r.status === s).length })).filter(p => p.n)
  return (
    <div className={cn('flex h-2 overflow-hidden rounded-full bg-slate-100', className)}>
      {parts.map(p => (
        <span key={p.s} title={`${FA_STATUS_META[p.s].label}: ${p.n}`} className={TONE_BAR[FA_STATUS_META[p.s].tone]} style={{ width: `${(p.n / total) * 100}%` }} />
      ))}
    </div>
  )
}

// ─── Insights ────────────────────────────────────────────────────────────────

function Insights({ rows, onPick }: {
  rows: FaRow[]
  onPick: { handler: (v: string) => void; agent: (v: string) => void; reason: (v: string) => void; country: (v: string) => void }
}) {
  const sent = rows.filter(isSent)
  const group = (key: (r: FaRow) => string, list = rows) => {
    const m = new Map<string, FaRow[]>()
    for (const r of list) m.set(key(r), [...(m.get(key(r)) ?? []), r])
    return Array.from(m.entries()).sort((a, b) => b[1].length - a[1].length)
  }
  const leadBuckets = [
    { label: 'After arrival', test: (d: number) => d < 0 },
    { label: 'Arrival day', test: (d: number) => d === 0 },
    { label: 'D-1', test: (d: number) => d === 1 },
    { label: 'D-2 to D-3', test: (d: number) => d >= 2 && d <= 3 },
    { label: 'D-4 to D-6', test: (d: number) => d >= 4 && d <= 6 },
    { label: 'D-7 or earlier', test: (d: number) => d >= 7 },
  ].map(b => ({ label: b.label, n: sent.filter(r => r.sentLeadDays != null && b.test(r.sentLeadDays)).length }))

  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
      <Panel title="Where every final agenda stands" icon={ScrollText}>
        {FA_STATUSES.map(s => ({ s, n: rows.filter(r => r.status === s).length })).filter(x => x.n).map(x => (
          <Bar key={x.s} label={FA_STATUS_META[x.s].label} n={x.n} total={rows.length} tone={FA_STATUS_META[x.s].tone} />
        ))}
      </Panel>
      <Panel title="By country · delivery rate" icon={Building2}>
        {group(r => countryGroup(r.country)).map(([k, rs]) => {
          const s = rs.filter(isSent); const ok = s.filter(r => r.status === 'REACHED').length
          return (
            <Bar key={k} label={COUNTRY_GROUPS.find(c => c.key === k)?.label ?? countryLabel(k)} n={rs.length} total={rows.length} tone="indigo"
              extra={s.length ? `${Math.round((ok / s.length) * 100)}% delivered` : 'none sent'} onClick={() => onPick.country(k)} />
          )
        })}
      </Panel>
      <Panel title="Why the final agenda went" icon={Info} empty={!sent.length ? 'No final agenda sent in this view.' : undefined}>
        {group(r => r.reason ?? 'UNKNOWN', sent).map(([k, rs]) => (
          <Bar key={k} label={REASON_META[k as keyof typeof REASON_META] ?? 'Unknown'} n={rs.length} total={sent.length} tone="amber" onClick={k !== 'UNKNOWN' ? () => onPick.reason(k) : undefined} />
        ))}
      </Panel>
      <Panel title="File handlers" icon={UserCog}>
        {group(r => r.fileHandler ?? '__none').slice(0, 12).map(([k, rs]) => {
          const bad = rs.filter(r => r.status === 'NOT_REACHED' || r.status === 'ATTENTION' || r.status === 'DUE').length
          return <Bar key={k} label={k === '__none' ? 'No file handler' : k} n={rs.length} total={rows.length} tone="sky" extra={bad ? `${bad} not delivered` : undefined} extraBad={!!bad} onClick={() => onPick.handler(k)} />
        })}
      </Panel>
      <Panel title="Agents" icon={Building2}>
        {group(r => r.agent ?? 'No agent').slice(0, 12).map(([k, rs]) => (
          <Bar key={k} label={k} n={rs.length} total={rows.length} tone="violet" extra={`${rs.filter(isSent).length} sent`} onClick={k !== 'No agent' ? () => onPick.agent(k) : undefined} />
        ))}
      </Panel>
      <Panel title="How early it went (sent vs arrival)" icon={Clock} empty={!sent.length ? 'No final agenda sent in this view.' : undefined}>
        {leadBuckets.map(b => <Bar key={b.label} label={b.label} n={b.n} total={sent.length} tone={b.label === 'After arrival' || b.label === 'Arrival day' ? 'rose' : 'teal'} />)}
      </Panel>
      <Panel title="Delivery channels" icon={Send} empty={!sent.length ? 'No final agenda sent in this view.' : undefined}>
        {(['Email + WhatsApp', 'Email', 'WhatsApp', '—'] as const).map(k => ({ k, n: sent.filter(r => r.deliveredBy === k).length })).filter(x => x.n).map(x => (
          <Bar key={x.k} label={x.k === '—' ? 'Nothing delivered' : x.k} n={x.n} total={sent.length} tone={x.k === '—' ? 'rose' : 'emerald'} />
        ))}
        {sent.length > 0 && (
          <p className="pt-1 text-[11px] text-slate-500">
            WhatsApp: {sent.reduce((s, r) => s + r.waSent, 0)} sent · {sent.reduce((s, r) => s + r.waFailed, 0)} failed ·
            Email: {sent.filter(r => r.emailOk && r.emailReachedClient).length} delivered · {sent.filter(r => r.emailOk === false || (r.emailOk && !r.emailReachedClient)).length} failed / internal
          </p>
        )}
      </Panel>
      <Panel title="B2B vs B2C" icon={Users}>
        {group(r => r.channel).map(([k, rs]) => <Bar key={k} label={k} n={rs.length} total={rows.length} tone={k === 'B2C' ? 'violet' : 'indigo'} extra={`${rs.filter(isSent).length} sent`} />)}
      </Panel>
      <Panel title="Reconfirmed without a final agenda" icon={Bot}>
        {(['AI_CALL', 'MANUAL_PHONE', 'MANUAL_EMAIL', 'MANUAL_WHATSAPP', 'AGENT'] as const).map(m => ({ m, n: rows.filter(r => !isSent(r) && r.doneMethod === m).length })).filter(x => x.n).map(x => (
          <Bar key={x.m} label={METHOD_META[x.m].label} n={x.n} total={rows.length} tone="sky" />
        ))}
        {!rows.some(r => !isSent(r) && r.doneMethod) && <p className="text-xs text-slate-400">None in this view.</p>}
      </Panel>
    </div>
  )
}

function Panel({ title, icon: Icon, children, empty }: { title: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; empty?: string }) {
  return (
    <Card className="p-4">
      <p className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500"><Icon className="h-3.5 w-3.5" />{title}</p>
      <div className="space-y-2">{empty ? <p className="text-xs text-slate-400">{empty}</p> : children}</div>
    </Card>
  )
}

function Bar({ label, n, total, tone, extra, extraBad, onClick }: { label: string; n: number; total: number; tone: Tone; extra?: string; extraBad?: boolean; onClick?: () => void }) {
  const pct = total ? Math.round((n / total) * 100) : 0
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className={cn('block w-full text-left', onClick ? 'group' : 'cursor-default')}>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className={cn('truncate font-medium text-slate-700', onClick && 'group-hover:text-brand-700 group-hover:underline')}>{label}</span>
        <span className="flex-shrink-0 tabular-nums text-slate-500">
          {extra && <span className={cn('mr-2', extraBad ? 'font-semibold text-rose-600' : 'text-slate-400')}>{extra}</span>}
          <b className="text-slate-800">{n}</b> · {pct}%
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className={cn('h-full rounded-full', TONE_BAR[tone])} style={{ width: `${Math.max(pct, n ? 2 : 0)}%` }} />
      </div>
    </button>
  )
}

// ─── Drawer ──────────────────────────────────────────────────────────────────

function Drawer({ row: r, onClose }: { row: FaRow; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const ref = encodeURIComponent(r.ref)
  const steps: { label: string; at: string | null; done: boolean; tone: string; note?: string }[] = [
    { label: 'Opened on the Reconfirmation desk', at: r.openedAt, done: !!r.openedAt, tone: 'bg-slate-500' },
    { label: `AI reconfirmation calls — ${r.tries} ${r.tries === 1 ? 'try' : 'tries'}`, at: r.lastTry, done: r.tries > 0, tone: r.answeredTries ? 'bg-sky-500' : 'bg-violet-500', note: r.answeredTries ? 'Answered' : r.tries ? 'Not answered' : undefined },
    { label: 'Final agenda sent', at: r.sentAt, done: !!r.sentAt, tone: r.status === 'NOT_REACHED' ? 'bg-rose-500' : 'bg-emerald-500', note: r.reason ? REASON_META[r.reason] : undefined },
    { label: r.doneMethod ? METHOD_META[r.doneMethod].label : 'Reconfirmed', at: r.doneAt, done: !!r.doneAt, tone: 'bg-teal-500', note: r.doneBy ? `by ${r.doneBy}` : undefined },
  ]
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}>
      <div className="h-full w-full max-w-xl overflow-y-auto bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 border-b border-slate-100 bg-white px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-lg font-bold text-slate-900">{r.ref}<StatusPill s={r.status} /></p>
              <p className="text-sm text-slate-600">{r.guest} · {r.pax} · {countryLabel(r.country)} · {r.channel}</p>
              <p className="text-[11px] text-slate-400">{[r.isNumber && `IS ${r.isNumber}`, r.cntlNumber && `CNTL ${r.cntlNumber}`, r.agentBookingId && `Agent ref ${r.agentBookingId}`].filter(Boolean).join(' · ')}</p>
            </div>
            <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <LinkBtn href={`/dashboard/bookings/${ref}`} icon={ExternalLink}>Booking</LinkBtn>
            <LinkBtn href={`/dashboard/bookings/${ref}/agenda`} icon={CalendarDays}>Movement chart</LinkBtn>
            <LinkBtn href={`/dashboard/te/reconfirmation?ref=${ref}`} icon={Phone}>Reconfirmation desk</LinkBtn>
            {r.agendaItems > 0 && <LinkBtn href={`/api/reconfirmation/${ref}/preview?pdf=1`} icon={Eye} external>Final agenda PDF</LinkBtn>}
          </div>
        </div>

        <div className="space-y-5 px-5 py-4">
          <section className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
            <Fact label="Arrival" value={fmtDayLong(r.arrival)} />
            <Fact label="Departure" value={fmtDayLong(r.departure)} />
            <Fact label="Created" value={fmtDayLong(r.created)} />
            <Fact label="Agent" value={r.agent ?? '—'} />
            <Fact label="File handler" value={r.fileHandler ?? '—'} />
            <Fact label="Agenda" value={r.agendaItems ? `${r.agendaItems} items` : 'No movement chart'} bad={!r.agendaItems} />
            <Fact label="Booking mark" value={r.mark ? MARK_META[r.mark].label : 'Full tour'} />
            <Fact label="Client confirmed" value={r.mark === 'HOTEL_ONLY' || r.mark === 'FLIGHT_ONLY' ? 'N/A' : r.clientConfirmed ? 'Yes' : `No — ${r.bookingStatus.replace(/_/g, ' ')}`} bad={!r.clientConfirmed && r.mark !== 'HOTEL_ONLY' && r.mark !== 'FLIGHT_ONLY'} />
            <Fact label="Called" value={r.called ? `${r.calledVia} · ${fmtStamp(r.calledAt)}` : 'No call logged'} bad={!r.called && d7ClassOf(r) === 'WAITING'} />
          </section>

          <section>
            <h3 className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Journey</h3>
            <ol className="relative space-y-3 border-l-2 border-slate-100 pl-4">
              {steps.map((s, i) => (
                <li key={i} className="relative">
                  <span className={cn('absolute -left-[23px] top-0.5 h-3 w-3 rounded-full ring-2 ring-white', s.done ? s.tone : 'bg-slate-200')} />
                  <p className={cn('text-xs font-semibold', s.done ? 'text-slate-800' : 'text-slate-400')}>{s.label}</p>
                  <p className="text-[11px] text-slate-400">{s.at ? fmtStamp(s.at) : 'not yet'}{s.note ? ` · ${s.note}` : ''}</p>
                </li>
              ))}
            </ol>
          </section>

          {isSent(r) ? (
            <section className="space-y-2">
              <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Delivery receipt</h3>
              <div className={cn('rounded-xl border p-3 text-xs', r.emailOk && r.emailReachedClient ? 'border-sky-200 bg-sky-50/50' : 'border-rose-200 bg-rose-50/50')}>
                <p className="flex items-center gap-1.5 font-semibold text-slate-800"><Mail className="h-3.5 w-3.5" /> Email
                  <span className="ml-auto text-[10px] font-bold">{r.emailOk == null ? 'not sent' : r.emailOk ? (r.emailReachedClient ? 'Delivered' : 'Internal inbox only') : 'Failed'}</span>
                </p>
                <p className="mt-1 text-slate-600">To: {r.emailTo ?? '—'}{r.emailSource ? ` (${r.emailSource})` : ''}</p>
                {r.emailCc.length > 0 && <p className="text-slate-500">CC: {r.emailCc.join(', ')}</p>}
                {r.emailError && <p className="mt-1 text-rose-600">{r.emailError}</p>}
              </div>
              {r.whatsapp.length ? r.whatsapp.map((w, i) => (
                <div key={i} className={cn('rounded-xl border p-3 text-xs', w.ok ? 'border-emerald-200 bg-emerald-50/50' : 'border-rose-200 bg-rose-50/50')}>
                  <p className="flex items-center gap-1.5 font-semibold text-slate-800"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp · {w.who} +{w.phone}
                    <span className="ml-auto text-[10px] font-bold">{w.ok ? 'Sent' : 'Failed'}</span>
                  </p>
                  {w.via && <p className="mt-1 text-slate-500">via {w.via.replace(/_/g, ' ')}</p>}
                  {w.error && <p className="mt-1 text-rose-600">{w.error}</p>}
                </div>
              )) : <p className="text-xs text-slate-400">No WhatsApp was sent.</p>}
              <p className="text-[11px] text-slate-500">
                Sent {fmtStamp(r.sentAt)} by {r.sentBy ?? '—'} · {r.sentLeadDays != null ? `${r.sentLeadDays} days before arrival` : ''}{r.sendTries > 1 ? ` · ${r.sendTries} send attempts` : ''}{r.pdfName ? ` · ${r.pdfName}` : ''}
              </p>
            </section>
          ) : (
            <section className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <p className="font-semibold text-slate-800">{FA_STATUS_META[r.status].label}</p>
              <p className="mt-0.5">{FA_STATUS_META[r.status].hint}</p>
              {r.attention && <p className="mt-1.5 font-medium text-rose-700">{r.attention}</p>}
            </section>
          )}

          <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-700"><ScrollText className="h-3.5 w-3.5" /> Notice on this final agenda</p>
            <div className="space-y-1.5 text-xs leading-relaxed text-slate-700">
              {FINAL_AGENDA_NOTICE.map((l, i) => <p key={i}>{l}</p>)}
            </div>
          </section>

          {(r.delay || d7ClassOf(r) === 'WAITING') && (
            <section className={cn('rounded-xl border p-3 text-xs', r.delay ? 'border-amber-200 bg-amber-50/50' : 'border-rose-200 bg-rose-50/50')}>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Pending reason (recorded on the booking)</p>
              {r.delay ? (
                <>
                  <p className="mt-1 font-semibold text-slate-800">{r.delay.label}{r.delay.stale && <span className="ml-1 rounded bg-amber-100 px-1 text-[9px] text-amber-800">STALE</span>}</p>
                  {r.delay.note && <p className="text-slate-700">{r.delay.note}</p>}
                  <p className="text-[10px] text-slate-400">{r.delay.recordedBy ?? '—'} · {fmtStamp(r.delay.recordedAt)}</p>
                </>
              ) : <p className="mt-1 font-semibold text-rose-700">Waiting for client confirmation — no reason recorded. Record it in the D-7 Check above or on the booking page.</p>}
            </section>
          )}

          {r.lastEvent && (
            <p className="text-[11px] text-slate-400">Last activity: {r.lastEvent.text} — {r.lastEvent.by}, {fmtStamp(r.lastEvent.at)}</p>
          )}
        </div>
      </div>
    </div>
  )
}

function Fact({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <div className="rounded-lg bg-slate-50 px-2.5 py-2">
      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={cn('truncate font-semibold', bad ? 'text-rose-600' : 'text-slate-800')} title={value}>{value}</p>
    </div>
  )
}

function LinkBtn({ href, icon: Icon, children, external }: { href: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; external?: boolean }) {
  const cls = 'inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-700'
  return external
    ? <a href={href} target="_blank" rel="noreferrer" className={cls}><Icon className="h-3.5 w-3.5" />{children}</a>
    : <Link href={href} className={cls}><Icon className="h-3.5 w-3.5" />{children}</Link>
}

function MarkTag({ mark }: { mark: ServiceMark }) {
  const m = MARK_META[mark]
  return <span className={cn('ml-1 rounded px-1 py-0.5 text-[9px] font-bold ring-1', TONE_PILL[m.tone])}>{m.label.toUpperCase()}</span>
}

function ClientCell({ r }: { r: FaRow }) {
  const k = d7ClassOf(r)
  if (k === 'HOTEL_ONLY' || k === 'FLIGHT_ONLY') return <span className="text-[10px] text-slate-300">N/A</span>
  return (
    <div className="space-y-0.5 text-[10px]" title={D7_META[k].hint}>
      <p className={r.clientConfirmed ? 'font-semibold text-emerald-700' : 'text-rose-600'}>{r.clientConfirmed ? '✓' : '✗'} Confirmed</p>
      <p className={r.called ? 'font-semibold text-emerald-700' : 'text-slate-400'}>{r.called ? '✓' : '✗'} Called</p>
      {k === 'WAITING' && <p className={cn('max-w-[140px] truncate', r.delay ? 'text-amber-700' : 'font-bold text-rose-700')}>{r.delay ? r.delay.label : 'No reason'}</p>}
    </div>
  )
}
