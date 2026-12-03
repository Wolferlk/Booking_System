'use client'

/**
 * MC Report → Automate.
 *
 *   header button   a clock icon with how many automations are live
 *   rail            every automation: on/off, when it sends, how the last run went
 *   editor          When · Filter · Count · Deliver · Design
 *   preview         the exact email (desktop / phone), the WhatsApp message, the run history
 *
 * Everything here goes through /api/mc-report/automations. The preview builds
 * the real report from the live chart on every change (read-only) — what you
 * see is what the 5 AM send will look like today.
 */

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  X, CalendarClock, Mail, MessageCircle, Send, Plus, Trash2, Copy, Loader2, FileSpreadsheet,
  Smartphone, Monitor, History, Tag, Search, Palette, CheckCircle2, AlertTriangle, RefreshCw,
  Sparkles, Clock, Filter, Zap, Download, Save, Lock, Power, Hash,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { SERVICE_TYPE_VALUES, SERVICE_TYPE_LABELS } from '@/lib/service-types'
import type { AdvancedFilters } from '@/lib/mc-report-filters'
import {
  MC_ACCENTS, PHU_QUOC_TRACKERS, TIMEZONES, TRACKER_COLORS, WINDOW_MODES,
  automationProblems, blankAutomation, describeSchedule, normalizeEmails, normalizePhones,
  type McAccentKey, type McAutoReport, type McAutoSections, type McTracker, type McWindowMode,
} from '@/lib/mc-auto-report/types'

type Row = McAutoReport & { canEdit?: boolean; dueNow?: boolean }

export interface McCurrentView {
  deepSearch: string
  search: string
  serviceType: string
  country: string
  adv: AdvancedFilters
  /** The page's quick range label: Today / Tomorrow / This Week / This Month. */
  range: string | null
}

interface Preview {
  subject: string
  html: string
  whatsapp: string
  window: { from: string; to: string; label: string; modeLabel: string }
  stats: { movements: number; tours: number; guests: number; adults: number; children: number; arrivals: number; departures: number; needsDriver: number; cancelled: number; noAgendaStarts: number; loaded: number }
  trackers: { id: string; label: string; emoji: string; color: string; movements: number; tours: number; adults: number; children: number; guests: number; needsDriver: number }[]
  other: { movements: number; tours: number; guests: number } | null
  filterChips: string[]
  waWindow: { phone: string; open: boolean }[]
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const EMOJIS = ['🌅', '☀️', '🛬', '🛫', '🎢', '🏝️', '📊', '🚐', '📬', '⚡', '🗓️', '🌴']
const TRACKER_EMOJIS = ['🎢', '🎆', '🦒', '🚡', '🏝️', '🎡', '🐬', '🍽️', '⛵', '🏨', '🎟️', '🌊']
const SUBJECT_TOKENS = ['{emoji}', '{name}', '{date}', '{window}', '{total}', '{tours}', '{guests}', '{top}']

const SECTION_META: { key: keyof McAutoSections; label: string; hint: string }[] = [
  { key: 'kpis', label: 'KPI tiles', hint: 'Movements, tours, guests, arrivals, departures, needs driver' },
  { key: 'trackers', label: 'Keyword cards', hint: 'One card per keyword with counts and a share bar' },
  { key: 'trackerTables', label: 'Keyword tables', hint: 'The movements each keyword caught, keyword highlighted' },
  { key: 'otherTable', label: '"Other" table', hint: 'Movements that matched no keyword' },
  { key: 'needsDriver', label: 'Needs a driver', hint: 'Red callout of unallocated movements' },
  { key: 'timeline', label: 'Day timeline', hint: 'Movements per hour on the first day' },
  { key: 'locations', label: 'Locations', hint: 'Busiest locations league table' },
]

const FLOW_CHOICES: { key: AdvancedFilters['flow']; label: string }[] = [
  { key: 'all', label: 'All movements' }, { key: 'arrivals', label: 'Arrivals' },
  { key: 'departures', label: 'Departures' }, { key: 'airport', label: 'Any airport' }, { key: 'touring', label: 'In-tour' },
]

const COUNTRY_CHOICES = [
  { key: '', label: 'All countries' }, { key: 'VIETNAM', label: 'Vietnam' }, { key: 'SRILANKA', label: 'Sri Lanka' },
  { key: 'SINGAPORE', label: 'Singapore' }, { key: 'MALAYSIA', label: 'Malaysia' }, { key: 'SINGAPORE_MALAYSIA', label: 'Singapore + Malaysia' },
]

// ─── Time helpers (client) ───────────────────────────────────────────────────

function partsIn(at: Date, tz: string) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(at)
  const g = (t: string) => p.find(x => x.type === t)?.value ?? ''
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) % 24, minute: Number(g('minute')) }
}

/** The next moment this schedule fires, as a friendly label. */
function nextRunLabel(a: McAutoReport): string | null {
  if (!a.enabled || !a.schedule.days.length) return null
  const now = new Date()
  const tz = a.schedule.timezone
  const cur = partsIn(now, tz)
  const sendMin = a.schedule.hour * 60 + a.schedule.minute
  for (let i = 0; i < 8; i++) {
    const d = new Date(Date.UTC(+cur.date.slice(0, 4), +cur.date.slice(5, 7) - 1, +cur.date.slice(8, 10) + i))
    const iso = d.toISOString().slice(0, 10)
    if (!a.schedule.days.includes(d.getUTCDay())) continue
    if (i === 0 && (cur.hour * 60 + cur.minute > sendMin || a.lastRunKey === iso)) continue
    const when = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : DAY_NAMES[d.getUTCDay()]
    return `${when} ${String(a.schedule.hour).padStart(2, '0')}:${String(a.schedule.minute).padStart(2, '0')}`
  }
  return null
}

function ago(iso: string | null): string {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.round(m / 60)} h ago`
  return `${Math.round(m / 1440)} d ago`
}

function windowFromRange(range: string | null): McWindowMode {
  return range === 'Tomorrow' ? 'tomorrow' : range === 'This Week' ? 'thisWeek' : 'today'
}

const editable = (a: McAutoReport) => JSON.stringify({
  name: a.name, emoji: a.emoji, description: a.description, enabled: a.enabled, schedule: a.schedule, window: a.window,
  filters: a.filters, trackers: a.trackers, trackerScope: a.trackerScope, showOther: a.showOther,
  email: a.email, whatsapp: a.whatsapp, content: a.content,
})

// ─── Small pieces ─────────────────────────────────────────────────────────────

function Switch({ on, onChange, disabled, size = 'md' }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; size?: 'sm' | 'md' }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled}
      onClick={e => { e.stopPropagation(); onChange(!on) }}
      className={cn('relative inline-flex flex-shrink-0 rounded-full transition-colors disabled:opacity-50',
        size === 'sm' ? 'h-4 w-7' : 'h-5 w-9', on ? 'bg-emerald-500' : 'bg-slate-300')}>
      <span className={cn('absolute top-0.5 rounded-full bg-white shadow transition-all',
        size === 'sm' ? 'h-3 w-3' : 'h-4 w-4', on ? (size === 'sm' ? 'left-3.5' : 'left-[18px]') : 'left-0.5')} />
    </button>
  )
}

function ChipInput({ values, onChange, placeholder, parse, tone = 'slate', disabled, decorate }: {
  values: string[]; onChange: (v: string[]) => void; placeholder: string
  parse: (raw: string) => string[]; tone?: 'slate' | 'emerald' | 'violet'; disabled?: boolean
  decorate?: (v: string) => ReactNode
}) {
  const [text, setText] = useState('')
  const commit = (raw: string) => {
    const add = parse(raw).filter(v => !values.includes(v))
    if (add.length) onChange([...values, ...add])
    else if (raw.trim()) toast.error(`"${raw.trim()}" doesn't look valid`)
    setText('')
  }
  const toneCls = tone === 'emerald' ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
    : tone === 'violet' ? 'bg-violet-50 text-violet-800 border-violet-200' : 'bg-slate-100 text-slate-700 border-slate-200'
  return (
    <div className={cn('form-input flex flex-wrap items-center gap-1.5 min-h-[40px] py-1.5 h-auto', disabled && 'opacity-60')}>
      {values.map(v => (
        <span key={v} className={cn('inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-medium', toneCls)}>
          {decorate?.(v)}{v}
          {!disabled && <button type="button" onClick={() => onChange(values.filter(x => x !== v))} className="opacity-60 hover:opacity-100"><X className="w-3 h-3" /></button>}
        </span>
      ))}
      <input value={text} disabled={disabled} placeholder={values.length ? '' : placeholder}
        onChange={e => { const v = e.target.value; if (/[,;\n]$/.test(v)) commit(v.slice(0, -1)); else setText(v) }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) commit(text) }
          if (e.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1))
        }}
        onBlur={() => text.trim() && commit(text)}
        onPaste={e => { const t = e.clipboardData.getData('text'); if (/[,;\n]/.test(t)) { e.preventDefault(); commit(t) } }}
        className="flex-1 min-w-[120px] bg-transparent outline-none text-sm py-0.5" />
    </div>
  )
}

function Section({ title, icon: Icon, children, hint, right }: { title: string; icon: typeof Clock; children: ReactNode; hint?: string; right?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex items-start gap-2">
        <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0"><Icon className="w-3.5 h-3.5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-900 leading-tight">{title}</p>
          {hint && <p className="text-[11px] text-slate-500 mt-0.5">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </div>
  )
}

function Seg<T extends string>({ value, options, onChange, disabled }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(o => (
        <button key={o.key} type="button" disabled={disabled} onClick={() => onChange(o.key)}
          className={cn('px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all',
            value === o.key ? 'bg-slate-900 text-white border-slate-900 shadow' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ─── Header button + studio ───────────────────────────────────────────────────

export default function AutomateButton({ view }: { view: McCurrentView }) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<Row[] | null>(null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/mc-report/automations')
      const json = await res.json()
      if (json.success) setList(json.data.automations)
    } catch { /* the badge is a nicety */ }
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  const live = (list ?? []).filter(a => a.enabled).length
  const failing = (list ?? []).some(a => a.enabled && a.lastStatus === 'error')

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn btn-secondary btn-sm relative group"
        title="Automate this report — email / WhatsApp it daily or weekly">
        <span className="relative">
          <CalendarClock className="w-4 h-4 text-sky-600 group-hover:scale-110 transition-transform" />
          {live > 0 && <span className={cn('absolute -top-1 -right-1 w-2 h-2 rounded-full ring-2 ring-white', failing ? 'bg-red-500' : 'bg-emerald-500 animate-pulse')} />}
        </span>
        Automate
        {live > 0 && <span className={cn('text-[10px] font-bold rounded-full px-1.5', failing ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700')}>{live}</span>}
      </button>
      {/* Portalled to <body>: the page header is sticky with a backdrop blur, which
          makes it the containing block for `fixed` children and clipped the studio
          to the header's height. */}
      {open && typeof document !== 'undefined' && createPortal(
        <AutomationStudio view={view} initial={list} onClose={() => { setOpen(false); void refresh() }} onList={setList} />,
        document.body,
      )}
    </>
  )
}

type EditorTab = 'when' | 'filter' | 'count' | 'deliver' | 'design'
type PreviewTab = 'email' | 'whatsapp' | 'history'

function AutomationStudio({ view, initial, onClose, onList }: {
  view: McCurrentView; initial: Row[] | null; onClose: () => void; onList: (l: Row[]) => void
}) {
  const [list, setListState] = useState<Row[]>(initial ?? [])
  const [me, setMe] = useState<{ email: string | null; name: string | null; lockedCountry: string | null }>({ email: null, name: null, lockedCountry: null })
  const [loadingList, setLoadingList] = useState(true)
  const [draft, setDraft] = useState<Row | null>(null)
  const [saved, setSaved] = useState<string>('')
  const [tab, setTab] = useState<EditorTab>('when')
  const [pTab, setPTab] = useState<PreviewTab>('email')
  const [device, setDevice] = useState<'desktop' | 'phone'>('desktop')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [pLoading, setPLoading] = useState(false)
  const [pError, setPError] = useState<string | null>(null)
  const [busy, setBusy] = useState<null | 'save' | 'test' | 'now' | 'xlsx' | 'delete'>(null)
  const [testTo, setTestTo] = useState<string[]>([])
  const [testPhones, setTestPhones] = useState<string[]>([])
  const [showTest, setShowTest] = useState(false)
  const [railQuery, setRailQuery] = useState('')
  const [nonce, setNonce] = useState(0)

  const setList = useCallback((l: Row[]) => { setListState(l); onList(l) }, [onList])

  const loadList = useCallback(async (selectId?: string) => {
    setLoadingList(true)
    try {
      const res = await fetch('/api/mc-report/automations')
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setList(json.data.automations)
      setMe(json.data.me)
      setTestTo(t => (t.length ? t : json.data.me.email ? [json.data.me.email] : []))
      if (selectId) {
        const hit = (json.data.automations as Row[]).find(a => a.id === selectId)
        if (hit) { setDraft(hit); setSaved(editable(hit)) }
      }
      return json.data.automations as Row[]
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load automations')
      return []
    } finally { setLoadingList(false) }
  }, [setList])

  useEffect(() => {
    void loadList().then(rows => {
      if (rows.length) { setDraft(rows[0]); setSaved(editable(rows[0])) }
    })
  }, [loadList])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    // The page behind must not scroll while the studio is open.
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  const dirty = !!draft && (draft.id === '' || editable(draft) !== saved)
  const canEdit = !draft || draft.id === '' || draft.canEdit !== false
  const problems = draft ? automationProblems(draft) : []

  const patch = useCallback((fn: (d: Row) => Row) => setDraft(d => (d ? fn(d) : d)), [])

  // ── Starters ──────────────────────────────────────────────────────────────
  function startFromView() {
    const d: Row = {
      ...blankAutomation(),
      name: view.deepSearch ? `${view.deepSearch.replace(/\b\w/g, c => c.toUpperCase())} — daily brief` : 'MC daily brief',
      emoji: '🌅',
      window: windowFromRange(view.range),
      filters: { deepSearch: view.deepSearch, search: view.search, serviceType: view.serviceType, country: me.lockedCountry ?? view.country, adv: view.adv },
      trackers: /phu\s*qu/i.test(view.deepSearch) ? PHU_QUOC_TRACKERS.map(t => ({ ...t, keywords: [...t.keywords] })) : [],
      email: { ...blankAutomation().email, to: me.email ? [me.email] : [] },
      canEdit: true,
    }
    setDraft(d); setSaved(''); setTab('when'); setPTab('email')
  }

  function startPreset(kind: 'phuquoc' | 'arrivals' | 'weekly') {
    const base = blankAutomation({ email: { ...blankAutomation().email, to: me.email ? [me.email] : [] } })
    const d: Row = kind === 'phuquoc' ? { ...base, canEdit: true }
      : kind === 'arrivals' ? {
        ...base, name: "Today's arrivals", emoji: '🛬', trackers: [],
        filters: { ...base.filters, deepSearch: '', adv: { ...base.filters.adv, flow: 'arrivals' } },
        schedule: { ...base.schedule, hour: 6 }, canEdit: true,
      } : {
        ...base, name: 'Weekly look-ahead', emoji: '🗓️', window: 'next7', trackers: [],
        filters: { ...base.filters, deepSearch: '' },
        schedule: { ...base.schedule, days: [1], hour: 7 },
        content: { ...base.content, sections: { ...base.content.sections, timeline: false, locations: true } }, canEdit: true,
      }
    setDraft(d); setSaved(''); setTab('when')
  }

  // ── Persistence ───────────────────────────────────────────────────────────
  async function save(next?: Row): Promise<Row | null> {
    const d = next ?? draft
    if (!d) return null
    setBusy('save')
    try {
      const res = await fetch('/api/mc-report/automations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) })
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Save failed')
      const row = json.data as Row
      await loadList(row.id)
      toast.success(d.id ? 'Automation saved' : `“${row.name}” is ${row.enabled ? 'live' : 'saved (paused)'}`)
      return row
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
      return null
    } finally { setBusy(null) }
  }

  async function toggle(a: Row) {
    if (a.canEdit === false) return toast.error('Only the owner or an admin can switch this one')
    const next = { ...a, enabled: !a.enabled }
    const res = await fetch('/api/mc-report/automations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) })
    const json = await res.json()
    if (!json.success) return toast.error(json.error ?? 'Could not switch it')
    toast.success(next.enabled ? `“${a.name}” is live` : `“${a.name}” paused`)
    const rows = await loadList()
    const hit = rows.find(r => r.id === a.id)
    if (hit && draft?.id === a.id) {
      // Keep unsaved edits; only the switch follows the server.
      if (dirty) setDraft(d => (d ? { ...d, enabled: hit.enabled } : d)); else setDraft(hit)
      setSaved(editable(hit))
    }
  }

  async function remove() {
    if (!draft?.id) { setDraft(list[0] ?? null); return }
    if (!window.confirm(`Delete “${draft.name}”? It will stop sending.`)) return
    setBusy('delete')
    try {
      const res = await fetch(`/api/mc-report/automations/${draft.id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Automation deleted')
      const rows = await loadList()
      setDraft(rows[0] ?? null); setSaved(rows[0] ? editable(rows[0]) : '')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Delete failed') } finally { setBusy(null) }
  }

  async function sendTest() {
    if (!draft) return
    let target: Row | null = draft
    if (dirty) target = await save()
    if (!target?.id) return
    setBusy('test')
    try {
      const res = await fetch(`/api/mc-report/automations/${target.id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'test', emails: testTo, phones: testPhones }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const r = json.data
      toast.success(`Test sent — ${r.emails} email${r.emails === 1 ? '' : 's'}${testPhones.length ? `, ${r.whatsapp} WhatsApp` : ''} · ${r.movements} movements`)
      if (r.whatsappErrors?.length) toast.error(r.whatsappErrors.join('\n'))
      setShowTest(false)
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Test send failed') } finally { setBusy(null) }
  }

  async function sendNow() {
    if (!draft) return
    const n = (draft.email.enabled ? draft.email.to.length + draft.email.cc.length + draft.email.bcc.length : 0)
    const w = draft.whatsapp.enabled ? draft.whatsapp.numbers.length : 0
    if (!window.confirm(`Send “${draft.name}” now to ${n} email recipient${n === 1 ? '' : 's'}${w ? ` and ${w} WhatsApp number${w === 1 ? '' : 's'}` : ''}?\n\nThis is the real send — it does not change tomorrow's schedule.`)) return
    let target: Row | null = draft
    if (dirty) target = await save()
    if (!target?.id) return
    setBusy('now')
    try {
      const res = await fetch(`/api/mc-report/automations/${target.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'now' }) })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success(json.message ?? 'Sent')
      if (json.data.whatsappErrors?.length) toast.error(json.data.whatsappErrors.join('\n'))
      await loadList(target.id)
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Send failed') } finally { setBusy(null) }
  }

  async function downloadXlsx() {
    if (!draft) return
    setBusy('xlsx')
    try {
      const res = await fetch('/api/mc-report/automations/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ automation: draft, format: 'xlsx' }) })
      if (!res.ok) { const j = await res.json().catch(() => null); throw new Error(j?.error ?? 'Excel failed') }
      const blob = await res.blob()
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'mc-automation.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = name; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Excel failed') } finally { setBusy(null) }
  }

  // ── Live preview (debounced, read-only) ───────────────────────────────────
  const previewKey = useDeferredValue(draft ? editable(draft) : '')
  const seq = useRef(0)
  useEffect(() => {
    if (!draft || !previewKey) { setPreview(null); return }
    const my = ++seq.current
    const t = setTimeout(async () => {
      setPLoading(true); setPError(null)
      try {
        const res = await fetch('/api/mc-report/automations/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ automation: JSON.parse(previewKey) }) })
        const json = await res.json()
        if (my !== seq.current) return
        if (!json.success) throw new Error(json.error ?? 'Preview failed')
        setPreview(json.data)
      } catch (err) {
        if (my === seq.current) setPError(err instanceof Error ? err.message : 'Preview failed')
      } finally { if (my === seq.current) setPLoading(false) }
    }, 900)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, nonce])

  const accent = MC_ACCENTS[draft?.content.accent ?? 'ocean']
  const filteredRail = useMemo(() => {
    const q = railQuery.trim().toLowerCase()
    return q ? list.filter(a => `${a.name} ${a.filters.deepSearch}`.toLowerCase().includes(q)) : list
  }, [list, railQuery])

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="fixed left-0 top-0 z-[100] flex h-[100dvh] w-screen items-stretch justify-center bg-slate-900/50 backdrop-blur-sm p-3 md:p-5" style={{ position: 'fixed', inset: 0 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="relative flex flex-col w-full max-w-[1600px] bg-slate-50 rounded-2xl shadow-2xl overflow-hidden">

        {/* ── Top bar ─────────────────────────────────────────────────────── */}
        <div className="flex items-center gap-3 px-5 py-3 bg-white border-b border-slate-200">
          <span className="w-10 h-10 rounded-xl flex items-center justify-center text-white shadow-lg" style={{ background: `linear-gradient(135deg, ${accent.from}, ${accent.via} 55%, ${accent.to})` }}>
            <CalendarClock className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 leading-tight">Automations</h2>
            <p className="text-xs text-slate-500 truncate">Send this movement chart by email &amp; WhatsApp on a timetable — with keyword counts and the Excel attached</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={startFromView} className="btn btn-secondary btn-sm"><Plus className="w-4 h-4" /> New from current view</button>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500" title="Close (Esc)"><X className="w-5 h-5" /></button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex">

          {/* ── Rail ──────────────────────────────────────────────────────── */}
          <aside className="w-72 flex-shrink-0 border-r border-slate-200 bg-slate-100/60 flex flex-col">
            <div className="p-3 border-b border-slate-200">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={railQuery} onChange={e => setRailQuery(e.target.value)} placeholder="Find an automation" className="form-input w-full pl-8 py-1.5 text-sm" />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {loadingList && !list.length && <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>}
              {filteredRail.map(a => {
                const next = nextRunLabel(a)
                const active = draft?.id === a.id
                return (
                  <button key={a.id} onClick={() => { if (dirty && !window.confirm('Discard unsaved changes?')) return; setDraft(a); setSaved(editable(a)) }}
                    className={cn('w-full text-left rounded-xl border p-3 transition-all',
                      active ? 'bg-white border-sky-300 shadow-md ring-2 ring-sky-100' : 'bg-white/70 border-slate-200 hover:bg-white hover:shadow-sm')}>
                    <div className="flex items-start gap-2">
                      <span className="text-xl leading-none">{a.emoji}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900 truncate">{a.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">{describeSchedule(a.schedule)}</p>
                      </div>
                      <Switch size="sm" on={a.enabled} onChange={() => toggle(a)} disabled={a.canEdit === false} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className={cn('inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-bold',
                        a.lastStatus === 'ok' ? 'bg-emerald-50 text-emerald-700' : a.lastStatus === 'error' ? 'bg-red-50 text-red-700' : a.lastStatus === 'skipped' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500')}>
                        <span className={cn('w-1.5 h-1.5 rounded-full', a.lastStatus === 'ok' ? 'bg-emerald-500' : a.lastStatus === 'error' ? 'bg-red-500' : a.lastStatus === 'skipped' ? 'bg-amber-500' : 'bg-slate-400')} />
                        {a.lastStatus ? `${a.lastStatus} · ${ago(a.lastRunAt)}` : 'not sent yet'}
                      </span>
                      {next && <span className="rounded-full bg-sky-50 text-sky-700 px-1.5 py-0.5 font-bold">next {next}</span>}
                      {a.email.enabled && <Mail className="w-3 h-3 text-slate-400" />}
                      {a.whatsapp.enabled && <MessageCircle className="w-3 h-3 text-emerald-500" />}
                      {a.canEdit === false && <Lock className="w-3 h-3 text-slate-400" />}
                    </div>
                  </button>
                )
              })}
              {!loadingList && !list.length && (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-center">
                  <Sparkles className="w-6 h-6 text-sky-500 mx-auto" />
                  <p className="text-sm font-bold text-slate-800 mt-2">Automate your first report</p>
                  <p className="text-[11px] text-slate-500 mt-1">Pick a starter or build one from the chart you are looking at.</p>
                </div>
              )}
              <div className="pt-2 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1">Starters</p>
                {([
                  ['phuquoc', '🌅', 'Phu Quoc morning brief', 'Daily 05:00 · today · VinWonders / Symphony / Safari counts'],
                  ['arrivals', '🛬', "Today's arrivals", 'Daily 06:00 · tours starting today'],
                  ['weekly', '🗓️', 'Weekly look-ahead', 'Mondays 07:00 · next 7 days'],
                ] as const).map(([k, e, t, s]) => (
                  <button key={k} onClick={() => startPreset(k)} className="w-full text-left rounded-xl border border-slate-200 bg-white/60 hover:bg-white p-2.5 flex items-start gap-2 transition-colors">
                    <span className="text-lg leading-none">{e}</span>
                    <span className="min-w-0"><span className="block text-xs font-bold text-slate-800">{t}</span><span className="block text-[10px] text-slate-500">{s}</span></span>
                  </button>
                ))}
              </div>
            </div>
          </aside>

          {!draft ? (
            <div className="flex-1 flex items-center justify-center p-10">
              <div className="max-w-md text-center">
                <div className="w-16 h-16 mx-auto rounded-2xl flex items-center justify-center text-white shadow-xl" style={{ background: `linear-gradient(135deg, ${accent.from}, ${accent.to})` }}><CalendarClock className="w-8 h-8" /></div>
                <h3 className="text-lg font-bold text-slate-900 mt-4">Put this report on autopilot</h3>
                <p className="text-sm text-slate-500 mt-1">Every morning at 5 AM, the chart you choose — filtered, counted by keyword and with the Excel attached — lands in the inboxes and WhatsApps you pick.</p>
                <div className="mt-5 flex justify-center gap-2">
                  <button onClick={startFromView} className="btn btn-primary btn-sm"><Plus className="w-4 h-4" /> From current view</button>
                  <button onClick={() => startPreset('phuquoc')} className="btn btn-secondary btn-sm">🌅 Phu Quoc starter</button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* ── Editor ──────────────────────────────────────────────────── */}
              <section className="w-[460px] flex-shrink-0 border-r border-slate-200 bg-slate-50 flex flex-col">
                <div className="px-4 pt-3 pb-2 bg-white border-b border-slate-200">
                  <div className="flex items-center gap-2">
                    <select value={draft.emoji} disabled={!canEdit} onChange={e => patch(d => ({ ...d, emoji: e.target.value }))}
                      className="text-xl bg-slate-100 rounded-lg px-1 py-0.5 border-0 cursor-pointer">
                      {Array.from(new Set([draft.emoji, ...EMOJIS])).map(e => <option key={e} value={e}>{e}</option>)}
                    </select>
                    <input value={draft.name} disabled={!canEdit} onChange={e => patch(d => ({ ...d, name: e.target.value }))}
                      className="flex-1 min-w-0 text-base font-bold text-slate-900 bg-transparent border-0 border-b-2 border-transparent focus:border-sky-400 outline-none py-1" />
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                      <Power className={cn('w-3.5 h-3.5', draft.enabled ? 'text-emerald-500' : 'text-slate-400')} />
                      {draft.enabled ? 'Live' : 'Paused'}
                      <Switch on={draft.enabled} disabled={!canEdit} onChange={v => patch(d => ({ ...d, enabled: v }))} />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5">
                    <Clock className="w-3 h-3" /> {describeSchedule(draft.schedule)}
                    {nextRunLabel(draft) && <span className="text-sky-700 font-semibold">· next {nextRunLabel(draft)}</span>}
                    {draft.ownerName && <span className="ml-auto text-slate-400">by {draft.ownerName}</span>}
                  </p>
                  {!canEdit && <p className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 flex items-center gap-1.5"><Lock className="w-3 h-3" /> Read-only — made by {draft.ownerName ?? 'someone else'}. You can still preview and send yourself a test.</p>}
                </div>

                <div className="flex bg-white border-b border-slate-200 px-2">
                  {([
                    ['when', 'When', Clock], ['filter', 'Filter', Filter], ['count', 'Count', Tag],
                    ['deliver', 'Deliver', Send], ['design', 'Design', Palette],
                  ] as const).map(([k, label, Icon]) => (
                    <button key={k} onClick={() => setTab(k)}
                      className={cn('flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors',
                        tab === k ? 'border-sky-500 text-sky-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
                      <Icon className="w-3.5 h-3.5" /> {label}
                      {k === 'count' && draft.trackers.length > 0 && <span className="text-[10px] bg-violet-100 text-violet-700 rounded-full px-1.5">{draft.trackers.length}</span>}
                    </button>
                  ))}
                </div>

                <fieldset disabled={!canEdit} className="flex-1 overflow-y-auto p-4 space-y-3">
                  {tab === 'when' && (<>
                    <Section title="Send on" icon={CalendarClock} hint="Pick the days. All seven = daily; one day = weekly.">
                      <div className="flex gap-1.5">
                        {DAY_LETTERS.map((l, i) => {
                          const on = draft.schedule.days.includes(i)
                          return (
                            <button key={i} type="button" title={DAY_NAMES[i]}
                              onClick={() => patch(d => ({ ...d, schedule: { ...d.schedule, days: on ? d.schedule.days.filter(x => x !== i) : [...d.schedule.days, i].sort() } }))}
                              className={cn('w-10 h-10 rounded-xl text-sm font-bold border transition-all', on ? 'text-white border-transparent shadow' : 'bg-white text-slate-400 border-slate-200 hover:border-slate-400')}
                              style={on ? { background: `linear-gradient(135deg, ${accent.via}, ${accent.to})` } : undefined}>
                              {l}
                            </button>
                          )
                        })}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {([['Every day', [0, 1, 2, 3, 4, 5, 6]], ['Weekdays', [1, 2, 3, 4, 5]], ['Weekly · Mon', [1]], ['Weekends', [0, 6]]] as const).map(([l, ds]) => (
                          <button key={l} type="button" onClick={() => patch(d => ({ ...d, schedule: { ...d.schedule, days: [...ds] } }))}
                            className="text-[11px] font-semibold px-2 py-1 rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200">{l}</button>
                        ))}
                      </div>
                    </Section>
                    <Section title="At" icon={Clock} hint="Local time in the zone you pick.">
                      <div className="flex items-center gap-2">
                        <input type="time" className="form-input w-32 text-lg font-bold"
                          value={`${String(draft.schedule.hour).padStart(2, '0')}:${String(draft.schedule.minute).padStart(2, '0')}`}
                          onChange={e => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h)) patch(d => ({ ...d, schedule: { ...d.schedule, hour: h, minute: m || 0 } })) }} />
                        <select className="form-input flex-1" value={draft.schedule.timezone} onChange={e => patch(d => ({ ...d, schedule: { ...d.schedule, timezone: e.target.value } }))}>
                          {Array.from(new Map<string, string>([[draft.schedule.timezone, draft.schedule.timezone], ...TIMEZONES.map(t => [t.key, t.label] as [string, string])])).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[[5, 0], [6, 0], [7, 0], [8, 30], [18, 0]].map(([h, m]) => (
                          <button key={`${h}${m}`} type="button" onClick={() => patch(d => ({ ...d, schedule: { ...d.schedule, hour: h, minute: m } }))}
                            className="text-[11px] font-semibold px-2 py-1 rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200">{String(h).padStart(2, '0')}:{String(m).padStart(2, '0')}</button>
                        ))}
                      </div>
                    </Section>
                    <Section title="Covering" icon={Zap} hint="Which movement dates the report reads, counted from the send day.">
                      <div className="grid grid-cols-2 gap-1.5">
                        {WINDOW_MODES.map(w => (
                          <button key={w.key} type="button" onClick={() => patch(d => ({ ...d, window: w.key }))}
                            className={cn('text-left rounded-xl border px-3 py-2 transition-all', draft.window === w.key ? 'border-sky-400 bg-sky-50 ring-2 ring-sky-100' : 'border-slate-200 bg-white hover:border-slate-300')}>
                            <span className="block text-xs font-bold text-slate-800">{w.label}</span>
                            <span className="block text-[10px] text-slate-500">{w.hint}</span>
                          </button>
                        ))}
                      </div>
                      {preview && <p className="text-[11px] text-slate-500">Today this covers <b className="text-slate-700">{preview.window.label}</b>.</p>}
                    </Section>
                  </>)}

                  {tab === 'filter' && (<>
                    <button type="button" onClick={() => patch(d => ({ ...d, window: windowFromRange(view.range), filters: { deepSearch: view.deepSearch, search: view.search, serviceType: view.serviceType, country: me.lockedCountry ?? view.country, adv: view.adv } }))}
                      className="w-full rounded-xl border border-dashed border-sky-300 bg-sky-50 text-sky-800 text-xs font-semibold py-2.5 hover:bg-sky-100 flex items-center justify-center gap-1.5">
                      <Copy className="w-3.5 h-3.5" /> Copy the filters on the page right now{view.deepSearch ? ` (“${view.deepSearch}”)` : ''}
                    </button>
                    <Section title="Deep search" icon={Search} hint="Same as the box on the page — location, route, details, hotel, driver… Separate several with commas to match ANY of them.">
                      <input className="form-input w-full" placeholder="e.g. phu quoc" value={draft.filters.deepSearch}
                        onChange={e => patch(d => ({ ...d, filters: { ...d.filters, deepSearch: e.target.value } }))} />
                    </Section>
                    <Section title="Movements" icon={Filter}>
                      <Seg value={draft.filters.adv.flow} options={FLOW_CHOICES} onChange={v => patch(d => ({ ...d, filters: { ...d.filters, adv: { ...d.filters.adv, flow: v } } }))} />
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="form-label text-[11px]">Service type</label>
                          <select className="form-input w-full" value={draft.filters.serviceType} onChange={e => patch(d => ({ ...d, filters: { ...d.filters, serviceType: e.target.value } }))}>
                            <option value="">All types</option>
                            {SERVICE_TYPE_VALUES.map(v => <option key={v} value={v}>{SERVICE_TYPE_LABELS[v] ?? v}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="form-label text-[11px]">Country {me.lockedCountry && <Lock className="inline w-3 h-3" />}</label>
                          <select className="form-input w-full" disabled={!!me.lockedCountry} value={me.lockedCountry ?? draft.filters.country} onChange={e => patch(d => ({ ...d, filters: { ...d.filters, country: e.target.value } }))}>
                            {COUNTRY_CHOICES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                            {me.lockedCountry && !COUNTRY_CHOICES.some(c => c.key === me.lockedCountry) && <option value={me.lockedCountry}>{me.lockedCountry}</option>}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="form-label text-[11px] flex items-center gap-1"><Hash className="w-3 h-3" /> Tour ref / IS / Agent ID</label>
                        <input className="form-input w-full" placeholder="optional" value={draft.filters.search} onChange={e => patch(d => ({ ...d, filters: { ...d.filters, search: e.target.value } }))} />
                      </div>
                      <div>
                        <label className="form-label text-[11px]">Driver allocation</label>
                        <div className="flex flex-wrap gap-1.5">
                          {([['needs', 'Needs a driver'], ['assigned', 'Allocated'], ['na', 'No driver needed']] as const).map(([k, l]) => {
                            const on = draft.filters.adv.driver.includes(k)
                            return <button key={k} type="button" onClick={() => patch(d => ({ ...d, filters: { ...d.filters, adv: { ...d.filters.adv, driver: on ? d.filters.adv.driver.filter(x => x !== k) : [...d.filters.adv.driver, k] } } }))}
                              className={cn('px-2.5 py-1 rounded-lg text-xs font-semibold border', on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200')}>{l}</button>
                          })}
                        </div>
                      </div>
                      <div>
                        <label className="form-label text-[11px]">Cancelled files</label>
                        <Seg value={draft.filters.adv.cancelled} options={[{ key: 'hide', label: 'Hide' }, { key: 'show', label: 'Include' }, { key: 'only', label: 'Only cancelled' }]}
                          onChange={v => patch(d => ({ ...d, filters: { ...d.filters, adv: { ...d.filters.adv, cancelled: v } } }))} />
                      </div>
                      {(draft.filters.adv.locations.length + draft.filters.adv.agents.length + draft.filters.adv.drivers.length + draft.filters.adv.airports.length + draft.filters.adv.times.length + draft.filters.adv.flags.length) > 0 && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11px] text-slate-600 flex items-start gap-2">
                          <span className="flex-1">Also carries page filters: {[
                            draft.filters.adv.locations.length && `${draft.filters.adv.locations.length} location(s)`,
                            draft.filters.adv.agents.length && `${draft.filters.adv.agents.length} agent(s)`,
                            draft.filters.adv.drivers.length && `${draft.filters.adv.drivers.length} driver(s)`,
                            draft.filters.adv.airports.length && `${draft.filters.adv.airports.length} airport(s)`,
                            draft.filters.adv.times.length && 'time of day',
                            draft.filters.adv.flags.length && 'flags',
                          ].filter(Boolean).join(', ')}</span>
                          <button type="button" className="text-red-600 font-semibold" onClick={() => patch(d => ({ ...d, filters: { ...d.filters, adv: { ...d.filters.adv, locations: [], agents: [], drivers: [], airports: [], times: [], flags: [] } } }))}>Clear</button>
                        </div>
                      )}
                    </Section>
                    {preview && (
                      <div className="rounded-xl bg-white border border-slate-200 p-3 text-xs text-slate-600">
                        <b className="text-slate-900 text-base">{preview.stats.movements}</b> movements match today · {preview.stats.tours} tours · {preview.stats.guests} guests
                        <span className="text-slate-400"> (of {preview.stats.loaded} chart rows in the window)</span>
                      </div>
                    )}
                  </>)}

                  {tab === 'count' && (<>
                    <div className="rounded-2xl p-4 text-white" style={{ background: `linear-gradient(135deg, ${accent.from}, ${accent.via} 60%, ${accent.to})` }}>
                      <p className="text-sm font-bold flex items-center gap-1.5"><Tag className="w-4 h-4" /> Keyword counts</p>
                      <p className="text-[11px] opacity-90 mt-1">Every movement is checked for each group&apos;s keywords and counted separately — movements, tours, adults, children. Spacing, capitals and accents don&apos;t matter (“VinWonders” = “Vin Wonders”).</p>
                    </div>
                    {draft.trackers.map((t, idx) => {
                      const live = preview?.trackers.find(x => x.id === t.id)
                      const upd = (fn: (t: McTracker) => McTracker) => patch(d => ({ ...d, trackers: d.trackers.map(x => (x.id === t.id ? fn(x) : x)) }))
                      return (
                        <div key={t.id} className="rounded-2xl border bg-white p-3 space-y-2" style={{ borderColor: `${t.color}55` }}>
                          <div className="flex items-center gap-2">
                            <select value={t.emoji} onChange={e => upd(x => ({ ...x, emoji: e.target.value }))} className="text-lg bg-slate-100 rounded-lg px-1 border-0">
                              {Array.from(new Set([t.emoji, ...TRACKER_EMOJIS])).map(e => <option key={e}>{e}</option>)}
                            </select>
                            <input value={t.label} onChange={e => upd(x => ({ ...x, label: e.target.value }))} className="flex-1 min-w-0 font-bold text-sm bg-transparent outline-none border-b border-transparent focus:border-slate-300" style={{ color: t.color }} />
                            {live && <span className="text-xs font-bold rounded-full px-2 py-0.5 text-white" style={{ background: t.color }}>{live.movements}</span>}
                            <button type="button" onClick={() => patch(d => ({ ...d, trackers: d.trackers.filter(x => x.id !== t.id) }))} className="p-1 text-slate-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                          </div>
                          <ChipInput values={t.keywords} tone="violet" placeholder="Type a keyword and press Enter"
                            parse={raw => raw.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean)}
                            onChange={v => upd(x => ({ ...x, keywords: v }))} />
                          <div className="flex items-center gap-1">
                            {TRACKER_COLORS.map(c => <button key={c} type="button" onClick={() => upd(x => ({ ...x, color: c }))} className={cn('w-4 h-4 rounded-full transition-transform', t.color === c && 'ring-2 ring-offset-1 ring-slate-400 scale-110')} style={{ background: c }} />)}
                            {live && <span className="ml-auto text-[10px] text-slate-500">{live.tours} tours · {live.adults}A {live.children}C{live.needsDriver ? <span className="text-red-600 font-bold"> · {live.needsDriver} need driver</span> : null}</span>}
                          </div>
                          {idx === 0 && !t.keywords.length && <p className="text-[10px] text-amber-600">A group with no keywords is dropped on save.</p>}
                        </div>
                      )
                    })}
                    <button type="button" disabled={draft.trackers.length >= 12}
                      onClick={() => patch(d => ({ ...d, trackers: [...d.trackers, { id: `t${Date.now().toString(36)}`, label: 'New group', emoji: TRACKER_EMOJIS[d.trackers.length % TRACKER_EMOJIS.length], color: TRACKER_COLORS[d.trackers.length % TRACKER_COLORS.length], keywords: [] }] }))}
                      className="w-full rounded-xl border-2 border-dashed border-slate-300 py-2.5 text-xs font-semibold text-slate-600 hover:border-violet-400 hover:text-violet-700 flex items-center justify-center gap-1.5">
                      <Plus className="w-3.5 h-3.5" /> Add keyword group
                    </button>
                    {!draft.trackers.some(t => t.id === 'vinwonders') && (
                      <button type="button" onClick={() => patch(d => ({ ...d, trackers: [...d.trackers, ...PHU_QUOC_TRACKERS.filter(p => !d.trackers.some(x => x.id === p.id)).map(t => ({ ...t, keywords: [...t.keywords] }))] }))}
                        className="w-full text-[11px] font-semibold text-sky-700 hover:underline">+ Add the Phu Quoc set (VinWonders · Symphony of the Sea · Vinpearl Safari)</button>
                    )}
                    <Section title="Look for keywords in" icon={Search}>
                      <Seg value={draft.trackerScope} options={[{ key: 'movement', label: 'Movement text (route, details, tickets)' }, { key: 'everything', label: 'Everything deep search reads' }]}
                        onChange={v => patch(d => ({ ...d, trackerScope: v }))} />
                      <label className="flex items-center justify-between text-xs text-slate-700">
                        <span>Show an <b>“Other movements”</b> group for rows no keyword caught{preview?.other ? <span className="text-slate-400"> · {preview.other.movements} today</span> : null}</span>
                        <Switch on={draft.showOther} onChange={v => patch(d => ({ ...d, showOther: v }))} />
                      </label>
                    </Section>
                  </>)}

                  {tab === 'deliver' && (<>
                    <Section title="Email" icon={Mail} right={<Switch on={draft.email.enabled} onChange={v => patch(d => ({ ...d, email: { ...d.email, enabled: v } }))} />}>
                      <div className={cn('space-y-2', !draft.email.enabled && 'opacity-50 pointer-events-none')}>
                        {(['to', 'cc', 'bcc'] as const).map(k => (
                          <div key={k}>
                            <label className="form-label text-[11px] uppercase">{k}{k === 'to' && <span className="text-red-500"> *</span>}</label>
                            <ChipInput values={draft.email[k]} placeholder="name@aahaas.com — Enter or comma to add" parse={normalizeEmails}
                              onChange={v => patch(d => ({ ...d, email: { ...d.email, [k]: v } }))} />
                          </div>
                        ))}
                        <div>
                          <label className="form-label text-[11px]">Subject</label>
                          <input className="form-input w-full text-sm" value={draft.email.subject} onChange={e => patch(d => ({ ...d, email: { ...d.email, subject: e.target.value } }))} />
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {SUBJECT_TOKENS.map(t => <button key={t} type="button" onClick={() => patch(d => ({ ...d, email: { ...d.email, subject: `${d.email.subject} ${t}`.trim() } }))} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 hover:bg-sky-100 hover:text-sky-700">{t}</button>)}
                          </div>
                          {preview && <p className="text-[11px] text-slate-500 mt-1.5 truncate" title={preview.subject}>→ {preview.subject}</p>}
                        </div>
                        <div>
                          <label className="form-label text-[11px]">Note at the top (optional)</label>
                          <textarea rows={3} className="form-input w-full text-sm" placeholder="e.g. Please confirm VinWonders tickets by 9 AM." value={draft.email.intro} onChange={e => patch(d => ({ ...d, email: { ...d.email, intro: e.target.value } }))} />
                        </div>
                      </div>
                    </Section>
                    <Section title="WhatsApp" icon={MessageCircle} hint="Summary text + the Excel as a document, from the business number."
                      right={<Switch on={draft.whatsapp.enabled} onChange={v => patch(d => ({ ...d, whatsapp: { ...d.whatsapp, enabled: v } }))} />}>
                      <div className={cn('space-y-2', !draft.whatsapp.enabled && 'opacity-50 pointer-events-none')}>
                        <ChipInput values={draft.whatsapp.numbers} tone="emerald" placeholder="94771234567 — with country code" parse={normalizePhones}
                          onChange={v => patch(d => ({ ...d, whatsapp: { ...d.whatsapp, numbers: v } }))}
                          decorate={v => { const w = preview?.waWindow.find(x => x.phone === v); return w ? <span className={cn('w-1.5 h-1.5 rounded-full', w.open ? 'bg-emerald-500' : 'bg-amber-500')} title={w.open ? 'Inside 24 h window' : 'Outside 24 h window'} /> : null }} />
                        <label className="flex items-center justify-between text-xs text-slate-700">
                          <span className="flex items-center gap-1.5"><FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Attach the Excel to WhatsApp</span>
                          <Switch on={draft.whatsapp.attachExcel} onChange={v => patch(d => ({ ...d, whatsapp: { ...d.whatsapp, attachExcel: v } }))} />
                        </label>
                        {preview?.waWindow.some(w => !w.open) && (
                          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 flex gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                            <span>WhatsApp only delivers free-form messages to numbers that messaged the business number in the last 24 hours. Amber numbers haven&apos;t — ask them to send any message (“hi”) each day, or rely on email.</span>
                          </p>
                        )}
                      </div>
                    </Section>
                    <Section title="Attachment & rules" icon={FileSpreadsheet}>
                      <label className="flex items-center justify-between text-xs text-slate-700"><span>Attach Excel (overview, one tab per keyword, every movement)</span><Switch on={draft.content.attachExcel} onChange={v => patch(d => ({ ...d, content: { ...d.content, attachExcel: v } }))} /></label>
                      <label className="flex items-center justify-between text-xs text-slate-700"><span>Full MC workbook tabs too (Needs Allocation, Day by Day, Drivers…)</span><Switch on={draft.content.fullWorkbook} onChange={v => patch(d => ({ ...d, content: { ...d.content, fullWorkbook: v } }))} /></label>
                      <label className="flex items-center justify-between text-xs text-slate-700"><span>Skip the send when nothing matches</span><Switch on={draft.content.skipIfEmpty} onChange={v => patch(d => ({ ...d, content: { ...d.content, skipIfEmpty: v } }))} /></label>
                    </Section>
                  </>)}

                  {tab === 'design' && (<>
                    <Section title="Theme" icon={Palette}>
                      <div className="grid grid-cols-3 gap-2">
                        {(Object.keys(MC_ACCENTS) as McAccentKey[]).map(k => {
                          const a = MC_ACCENTS[k]
                          return (
                            <button key={k} type="button" onClick={() => patch(d => ({ ...d, content: { ...d.content, accent: k } }))}
                              className={cn('rounded-xl overflow-hidden border-2 transition-all', draft.content.accent === k ? 'border-slate-900 shadow-md' : 'border-transparent')}>
                              <div className="h-10" style={{ background: `linear-gradient(135deg, ${a.from}, ${a.via} 55%, ${a.to})` }} />
                              <div className="text-[11px] font-semibold text-slate-700 py-1 bg-white">{a.label}</div>
                            </button>
                          )
                        })}
                      </div>
                    </Section>
                    <Section title="Sections in the email" icon={CheckCircle2}>
                      {SECTION_META.map(s => (
                        <label key={s.key} className="flex items-center justify-between gap-3">
                          <span><span className="block text-xs font-semibold text-slate-800">{s.label}</span><span className="block text-[10px] text-slate-500">{s.hint}</span></span>
                          <Switch on={draft.content.sections[s.key]} onChange={v => patch(d => ({ ...d, content: { ...d.content, sections: { ...d.content.sections, [s.key]: v } } }))} />
                        </label>
                      ))}
                      <div>
                        <label className="form-label text-[11px]">Rows per table in the email: <b>{draft.content.maxRows}</b> <span className="text-slate-400 font-normal">(the Excel always has every row)</span></label>
                        <input type="range" min={5} max={300} step={5} value={draft.content.maxRows} onChange={e => patch(d => ({ ...d, content: { ...d.content, maxRows: Number(e.target.value) } }))} className="w-full accent-sky-600" />
                      </div>
                    </Section>
                    <Section title="Description" icon={Tag}>
                      <textarea rows={2} className="form-input w-full text-sm" placeholder="What this is for (only shown here)" value={draft.description} onChange={e => patch(d => ({ ...d, description: e.target.value }))} />
                    </Section>
                  </>)}
                </fieldset>

                {/* ── Editor footer ───────────────────────────────────────── */}
                <div className="border-t border-slate-200 bg-white p-3 space-y-2">
                  {problems.length > 0 && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 space-y-0.5">
                      {problems.map(p => <p key={p} className="flex gap-1.5"><AlertTriangle className="w-3 h-3 flex-shrink-0 mt-0.5" /> {p}</p>)}
                    </div>
                  )}
                  {showTest && (
                    <div className="rounded-xl border border-sky-200 bg-sky-50 p-2.5 space-y-2">
                      <p className="text-[11px] font-semibold text-sky-900">Send a test — only to these, never to the saved recipients</p>
                      <ChipInput values={testTo} placeholder="your@email" parse={normalizeEmails} onChange={setTestTo} />
                      <ChipInput values={testPhones} tone="emerald" placeholder="WhatsApp test number (optional)" parse={normalizePhones} onChange={setTestPhones} />
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setShowTest(false)} className="btn btn-ghost btn-sm">Cancel</button>
                        <button type="button" onClick={sendTest} disabled={busy === 'test' || (!testTo.length && !testPhones.length)} className="btn btn-primary btn-sm">
                          {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send test
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {canEdit && (
                      <button type="button" onClick={() => save()} disabled={busy === 'save' || (!dirty && !!draft.id)} className="btn btn-primary btn-sm">
                        {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {draft.id ? (dirty ? 'Save changes' : 'Saved') : 'Create automation'}
                      </button>
                    )}
                    <button type="button" onClick={() => setShowTest(v => !v)} className="btn btn-secondary btn-sm"><Send className="w-4 h-4" /> Test</button>
                    {canEdit && draft.id && (
                      <button type="button" onClick={sendNow} disabled={busy === 'now' || problems.length > 0} className="btn btn-secondary btn-sm" title="Send to every saved recipient now">
                        {busy === 'now' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4 text-amber-500" />} Send now
                      </button>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                      <button type="button" title="Duplicate" onClick={() => { setDraft({ ...draft, id: '', name: `${draft.name} (copy)`, ownerId: null, ownerName: null, lastRunKey: null, lastRunAt: null, lastStatus: null, lastError: null, history: [], canEdit: true }); setSaved('') }} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500"><Copy className="w-4 h-4" /></button>
                      {canEdit && <button type="button" title={draft.id ? 'Delete' : 'Discard'} onClick={remove} disabled={busy === 'delete'} className="p-2 rounded-lg hover:bg-red-50 text-slate-500 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>}
                    </div>
                  </div>
                </div>
              </section>

              {/* ── Preview ───────────────────────────────────────────────── */}
              <section className="flex-1 min-w-0 flex flex-col bg-slate-100">
                <div className="flex items-center gap-2 px-4 py-2.5 bg-white border-b border-slate-200">
                  <div className="flex rounded-lg bg-slate-100 p-0.5">
                    {([['email', 'Email', Mail], ['whatsapp', 'WhatsApp', MessageCircle], ['history', 'History', History]] as const).map(([k, l, Icon]) => (
                      <button key={k} onClick={() => setPTab(k)} className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold', pTab === k ? 'bg-white shadow text-slate-900' : 'text-slate-500')}>
                        <Icon className="w-3.5 h-3.5" /> {l}{k === 'history' && draft.history.length > 0 && <span className="text-[10px] text-slate-400">{draft.history.length}</span>}
                      </button>
                    ))}
                  </div>
                  {pTab === 'email' && (
                    <div className="flex rounded-lg bg-slate-100 p-0.5">
                      <button onClick={() => setDevice('desktop')} className={cn('p-1.5 rounded-md', device === 'desktop' ? 'bg-white shadow' : 'text-slate-400')} title="Desktop"><Monitor className="w-3.5 h-3.5" /></button>
                      <button onClick={() => setDevice('phone')} className={cn('p-1.5 rounded-md', device === 'phone' ? 'bg-white shadow' : 'text-slate-400')} title="Phone"><Smartphone className="w-3.5 h-3.5" /></button>
                    </div>
                  )}
                  <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
                    {pLoading ? <><Loader2 className="w-3 h-3 animate-spin" /> Building from the live chart…</> : preview ? <><CheckCircle2 className="w-3 h-3 text-emerald-500" /> Live preview · {preview.window.label}</> : null}
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    <button onClick={() => setNonce(n => n + 1)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" title="Rebuild preview"><RefreshCw className={cn('w-4 h-4', pLoading && 'animate-spin')} /></button>
                    <button onClick={downloadXlsx} disabled={busy === 'xlsx' || !draft.content.attachExcel} className="btn btn-secondary btn-sm">
                      {busy === 'xlsx' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-emerald-600" />} Excel
                    </button>
                  </div>
                </div>

                {preview && pTab !== 'history' && (
                  <div className="flex gap-2 px-4 pt-3 overflow-x-auto">
                    {[
                      { l: 'Movements', v: preview.stats.movements, c: accent.ink },
                      { l: 'Tours', v: preview.stats.tours, c: '#7c3aed' },
                      { l: 'Guests', v: preview.stats.guests, c: '#0d9488' },
                      ...preview.trackers.map(t => ({ l: `${t.emoji} ${t.label}`, v: t.movements, c: t.color })),
                      ...(preview.other ? [{ l: '➖ Other', v: preview.other.movements, c: '#64748b' }] : []),
                      { l: 'Needs driver', v: preview.stats.needsDriver, c: preview.stats.needsDriver ? '#dc2626' : '#16a34a' },
                    ].map(t => (
                      <div key={t.l} className="flex-shrink-0 rounded-xl bg-white border border-slate-200 px-3 py-2 min-w-[92px]">
                        <p className="text-lg font-extrabold leading-none" style={{ color: t.c }}>{t.v}</p>
                        <p className="text-[10px] text-slate-500 mt-1 truncate max-w-[150px]">{t.l}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-auto p-4">
                  {pError && <div className="mb-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs p-3 flex gap-2"><AlertTriangle className="w-4 h-4 flex-shrink-0" /> {pError}</div>}
                  {pTab === 'email' && (
                    preview ? (
                      <div className={cn('mx-auto transition-all', device === 'phone' ? 'w-[390px]' : 'w-full max-w-[820px]')}>
                        <div className="rounded-t-xl bg-white border border-slate-200 border-b-0 px-4 py-2.5 text-xs">
                          <p className="text-slate-400">Subject</p>
                          <p className="font-semibold text-slate-900 truncate">{preview.subject}</p>
                          {draft.content.attachExcel && <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-1 text-[11px]"><FileSpreadsheet className="w-3.5 h-3.5" /> {draft.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 50) || 'mc-report'}_{preview.window.from}.xlsx</p>}
                        </div>
                        <iframe title="Email preview" srcDoc={preview.html} sandbox="" className={cn('w-full bg-white border border-slate-200 rounded-b-xl', device === 'phone' ? 'h-[760px]' : 'h-[calc(100vh-290px)] min-h-[600px]')} />
                      </div>
                    ) : <PreviewSkeleton loading={pLoading} />
                  )}
                  {pTab === 'whatsapp' && (
                    preview ? (
                      <div className="mx-auto w-[380px] rounded-[2rem] border-[10px] border-slate-900 bg-[#efe7dd] shadow-2xl overflow-hidden">
                        <div className="bg-[#075e54] text-white px-4 py-2.5 flex items-center gap-2">
                          <span className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-sm">{draft.emoji}</span>
                          <div><p className="text-sm font-semibold leading-tight">Operations</p><p className="text-[10px] opacity-80">business account</p></div>
                        </div>
                        <div className="p-3 space-y-2 min-h-[520px]">
                          <div className="max-w-[88%] rounded-lg rounded-tl-none bg-white px-3 py-2 shadow-sm text-[13px] text-slate-800 whitespace-pre-wrap" dangerouslySetInnerHTML={{ __html: waHtml(preview.whatsapp) }} />
                          {draft.whatsapp.attachExcel && draft.content.attachExcel && (
                            <div className="max-w-[88%] rounded-lg bg-white p-2 shadow-sm">
                              <div className="flex items-center gap-2 rounded-md bg-slate-50 p-2">
                                <span className="w-9 h-9 rounded bg-emerald-600 text-white flex items-center justify-center"><FileSpreadsheet className="w-5 h-5" /></span>
                                <div className="min-w-0"><p className="text-xs font-semibold text-slate-800 truncate">{draft.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 50) || 'mc-report'}_{preview.window.from}.xlsx</p><p className="text-[10px] text-slate-500">XLSX · Excel</p></div>
                              </div>
                              <p className="text-[12px] text-slate-700 mt-1.5 px-1">{draft.emoji} {draft.name} — {preview.window.label}</p>
                            </div>
                          )}
                          {!draft.whatsapp.enabled && <p className="text-center text-[11px] text-slate-500 bg-white/70 rounded-lg py-1.5">WhatsApp is off for this automation — this is what it would send.</p>}
                        </div>
                      </div>
                    ) : <PreviewSkeleton loading={pLoading} />
                  )}
                  {pTab === 'history' && (
                    <div className="max-w-[760px] mx-auto space-y-2">
                      {!draft.history.length && <p className="text-center text-sm text-slate-500 py-10">No sends yet. {draft.enabled ? `The first goes out ${nextRunLabel(draft) ?? 'on the next scheduled day'}.` : 'Switch it on to start the schedule.'}</p>}
                      {draft.history.map(h => (
                        <div key={h.at} className="rounded-xl bg-white border border-slate-200 p-3 flex items-start gap-3">
                          <span className={cn('mt-0.5 w-2.5 h-2.5 rounded-full flex-shrink-0', h.status === 'ok' ? 'bg-emerald-500' : h.status === 'error' ? 'bg-red-500' : 'bg-amber-500')} />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-slate-900">{new Date(h.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} <span className="text-xs font-normal text-slate-500">· {h.trigger === 'schedule' ? 'scheduled' : `sent by ${h.by ?? 'someone'}`}</span></p>
                            <p className="text-xs text-slate-600 mt-0.5">{h.window} · {h.movements} movements · {h.tours} tours · {h.emails} email{h.emails === 1 ? '' : 's'}{h.whatsapp || h.whatsappFailed ? ` · ${h.whatsapp} WhatsApp${h.whatsappFailed ? ` (${h.whatsappFailed} failed)` : ''}` : ''}</p>
                            {h.note && <p className={cn('text-[11px] mt-1', h.status === 'error' ? 'text-red-600' : 'text-slate-500')}>{h.note}</p>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function PreviewSkeleton({ loading }: { loading: boolean }) {
  return (
    <div className="mx-auto max-w-[820px] space-y-3 animate-pulse">
      <div className="h-40 rounded-2xl bg-slate-200" />
      <div className="grid grid-cols-3 gap-3">{[0, 1, 2].map(i => <div key={i} className="h-20 rounded-xl bg-slate-200" />)}</div>
      <div className="h-64 rounded-2xl bg-slate-200" />
      <p className="text-center text-xs text-slate-400">{loading ? 'Building the report from the live chart…' : 'The preview appears here.'}</p>
    </div>
  )
}

/** WhatsApp *bold* → <b>, escaped. */
function waHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
}
