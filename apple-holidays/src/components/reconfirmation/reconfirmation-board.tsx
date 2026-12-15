'use client'

/**
 * Reconfirmation desk — the control room.
 *
 *   hero      engine pulse, reconfirmed-% ring, today's call numbers
 *   flow      "How reconfirmation works" — the 4 steps + green exits as a
 *             live map (counts, click to filter, Play walkthrough)
 *   today     D-7 today · pending · tomorrow's planned calls (times) ·
 *             reconfirmed yesterday — the board opens on "D-7 today + pending"
 *   fix-it    bookings that cannot be reconfirmed on their own (no agenda,
 *             no email / WhatsApp, no call number) + a guided "fix them one
 *             by one" walk
 *   pipeline  Upcoming → Queued → AI calling → Final agenda → Reconfirmed
 *   methods   how the reconfirmed ones were reached
 *   runway    the next ~2 weeks of arrivals, stacked by stage, D-7 marker
 *   board     Lanes (kanban) or Table, filters, quick actions
 *   activity  live feed of what the desk did
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import {
  Activity, AlertTriangle, ArrowRight, Bot, CalendarClock, CheckCircle2, Columns3, FileText, Filter, Loader2,
  Mail, MessageCircle, Phone, PhoneCall, Play, Radar, RefreshCw, Rows3, Search, Send, Settings2, ShieldCheck, Sparkles,
  Wrench, X, Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountryFlag } from '@/components/ui/country-flag'
import { useFollowSidebarCountry, isSgMyCountry } from '@/hooks/use-country-filter'
import {
  ATTENTION_META, BLOCKER_META, METHOD_META, STAGE_META,
  type BoardPayload, type BoardRow, type BoardStage, type Blocker, type DoneMethod,
} from '@/lib/reconfirmation/types'
import { AttemptDots, DPill, MethodPill, Ring, StagePill, TONE, ago, api, fmtDay, methodTone, stageTone } from './ui'
import CaseDrawer from './case-drawer'
import SettingsModal from './settings-modal'
import TodayStrip, { inTodayScope, type Scope } from './today-strip'
import FlowMap from './flow-map'

const REFRESH_S = 60
const PIPELINE: BoardStage[] = ['NOT_DUE', 'QUEUED', 'CALLING', 'FALLBACK_PENDING', 'DONE']
const LANES: BoardStage[] = ['QUEUED', 'CALLING', 'FALLBACK_PENDING', 'AWAITING_REPLY', 'FAILED', 'DONE']
const SIDE: BoardStage[] = ['PAUSED', 'EXPIRED', 'EXCLUDED', 'OUT_OF_SCOPE']
const COUNTRY_CHIPS = [
  { v: 'ALL', label: 'All' }, { v: 'VIETNAM', label: 'VN' }, { v: 'SRILANKA', label: 'LK' }, { v: 'SGMY', label: 'SG & MY' },
]
const ACTION_STAGES = new Set<BoardStage>(['FALLBACK_PENDING', 'FAILED', 'EXPIRED'])
const CLOSED_STAGES = new Set<BoardStage>(['DONE', 'OUT_OF_SCOPE', 'EXCLUDED', 'EXPIRED'])
const hasHard = (r: BoardRow) => r.blockers.some(b => BLOCKER_META[b].severity === 'hard')
const needsFix = (r: BoardRow) => !CLOSED_STAGES.has(r.stage) && (hasHard(r) || r.blockers.includes('NO_CALL_NUMBER'))

export default function ReconfirmationBoard() {
  const router = useRouter()
  const params = useSearchParams()
  const [data, setData] = useState<BoardPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [view, setView] = useState<'lanes' | 'table'>('lanes')
  const [q, setQ] = useState('')
  const [country, setCountry] = useState('ALL')
  // Start from the sidebar country and follow it; the chips still narrow this page.
  useFollowSidebarCountry(c => setCountry(isSgMyCountry(c) ? 'SGMY' : c))
  const [channel, setChannel] = useState<'ALL' | 'B2B' | 'B2C'>('ALL')
  const [stageF, setStageF] = useState<BoardStage | null>(null)
  const [methodF, setMethodF] = useState<DoneMethod | null>(null)
  const [dayF, setDayF] = useState<string | null>(null)
  const [needsAction, setNeedsAction] = useState(false)
  // Default: what needs reconfirming now — D-7 today + every pending tour in the window.
  const [scope, setScope] = useState<Scope>('today')
  const [d7Only, setD7Only] = useState(false)
  const [openRef, setOpenRef] = useState<string | null>(params.get('ref'))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [running, setRunning] = useState(false)
  const [tick, setTick] = useState(REFRESH_S)
  const [busyRef, setBusyRef] = useState<string | null>(null)
  const [missingF, setMissingF] = useState<Blocker | null>(null)
  const [walkList, setWalkList] = useState<string[] | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const { data } = await api<BoardPayload>('/api/reconfirmation')
      setData(data); setErr(null)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load') } finally { setLoading(false); setTick(REFRESH_S) }
  }, [])
  useEffect(() => { void load() }, [load])

  // Auto-refresh countdown.
  useEffect(() => {
    const t = setInterval(() => setTick(s => {
      if (s <= 1) { void load(true); return REFRESH_S }
      return s - 1
    }), 1000)
    return () => clearInterval(t)
  }, [load])

  // Keyboard: "/" search, "r" refresh.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || openRef || settingsOpen) return
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus() }
      if (e.key === 'r') void load(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [load, openRef, settingsOpen])

  const openCase = (ref: string | null) => {
    setOpenRef(ref)
    const sp = new URLSearchParams(Array.from(params.entries()))
    if (ref) sp.set('ref', ref); else sp.delete('ref')
    router.replace(`?${sp.toString()}`, { scroll: false })
  }

  const rows = useMemo(() => data?.rows ?? [], [data])
  const lead = data?.settings.leadDays ?? 7

  const matches = useCallback((r: { country: string | null; channel: 'B2B' | 'B2C' }) => {
    if (country === 'SGMY' ? !['SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA'].includes(r.country ?? '') : country !== 'ALL' && r.country !== country) return false
    return channel === 'ALL' || r.channel === channel
  }, [country, channel])

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    const picked = !!(stageF || dayF || missingF || methodF)
    return rows.filter(r => {
      if (!matches(r)) return false
      if (stageF && r.stage !== stageF) return false
      if (methodF && r.method !== methodF) return false
      if (dayF && r.arrival !== dayF) return false
      if (d7Only && r.dMinus !== lead) return false
      if (scope === 'today' && !picked && !d7Only && !term && !inTodayScope(r, lead, data?.today ?? '')) return false
      if (scope === 'window' && !picked && r.stage === 'NOT_DUE') return false
      if (scope !== 'all' && !stageF && r.stage === 'OUT_OF_SCOPE') return false
      if (missingF && (!r.blockers.includes(missingF) || CLOSED_STAGES.has(r.stage))) return false
      if (needsAction && !(ACTION_STAGES.has(r.stage) || needsFix(r))) return false
      if (term && ![r.ref, r.isNumber, r.guest, r.agent].some(v => v?.toLowerCase().includes(term))) return false
      return true
    })
  }, [rows, q, matches, stageF, methodF, dayF, needsAction, scope, d7Only, lead, data?.today, missingF])

  const counts = useMemo(() => {
    const c: Partial<Record<BoardStage, number>> = {}
    for (const r of rows) c[r.stage] = (c[r.stage] ?? 0) + 1
    return c
  }, [rows])
  const pipelineTotal = PIPELINE.reduce((a, k) => a + (counts[k] ?? 0), 0)

  const runNow = async () => {
    setRunning(true)
    try { const { message } = await api('/api/reconfirmation/run', 'POST'); toast.success(message || 'Done'); await load(true) }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Run failed') } finally { setRunning(false) }
  }

  const quick = async (r: BoardRow, action: 'call' | 'open') => {
    if (action === 'call' && !window.confirm(`Ring ${r.guest} (${r.ref}) now with the AI reconfirmation call?`)) return
    setBusyRef(r.ref)
    try {
      const { message } = await api(`/api/reconfirmation/${encodeURIComponent(r.ref)}`, 'POST', { action })
      toast.success(message || 'Done'); await load(true)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Failed') } finally { setBusyRef(null) }
  }

  // The flow map's steps filter the board — bring it into view.
  const jumpToBoard = () => setTimeout(() => document.getElementById('reconfirm-board')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)

  const openRow = rows.find(r => r.ref === openRef) ?? null
  const engineFresh = !!data?.engine.lastTickAt && Date.now() - Date.parse(data.engine.lastTickAt) < 6 * 60_000
  const anyFilter = !!(q || country !== 'ALL' || channel !== 'ALL' || stageF || methodF || dayF || needsAction || missingF || d7Only)

  // ── Fix-it walk: open the blocked bookings one after another ──
  const startWalk = (only?: Blocker) => {
    const queue = data?.stats.fixQueue ?? []
    const list = only ? queue.filter(ref => rows.find(r => r.ref === ref)?.blockers.includes(only)) : queue
    if (!list.length) { toast.success('Nothing to fix — every open booking can be reconfirmed on its own'); return }
    setWalkList(list)
    openCase(list[0])
  }
  const walkIndex = walkList && openRef ? walkList.indexOf(openRef) : -1
  const walkFixed = walkList ? walkList.filter(ref => !(data?.stats.fixQueue ?? []).includes(ref)).length : 0
  const walk = walkList && walkIndex >= 0 ? {
    index: walkIndex,
    total: walkList.length,
    fixed: walkFixed,
    onPrev: () => openCase(walkList[Math.max(0, walkIndex - 1)]),
    onNext: () => {
      if (walkIndex + 1 < walkList.length) openCase(walkList[walkIndex + 1])
      else { toast.success(`Fix-it walk done — ${walkFixed} of ${walkList.length} fixed`); setWalkList(null); openCase(null) }
    },
    onExit: () => setWalkList(null),
  } : null

  if (loading && !data) {
    return <div className="flex h-[60vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-violet-500" /></div>
  }
  if (err && !data) return <p className="rounded-xl bg-rose-50 p-4 text-rose-700">{err}</p>
  if (!data) return null
  const st = data.stats

  return (
    <div className="space-y-5">
      {/* ── hero ── */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-900 p-5 text-white shadow-xl sm:p-6">
        <div className="pointer-events-none absolute -left-20 -top-24 h-72 w-72 rounded-full bg-fuchsia-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 right-10 h-72 w-72 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center">
          <div className="flex items-center gap-5">
            <Ring value={st.rate} size={108} />
            <div>
              <div className="flex items-center gap-2">
                <span className={cn('relative flex h-2.5 w-2.5')}>
                  {data.settings.enabled && engineFresh && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />}
                  <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', data.settings.enabled ? (engineFresh ? 'bg-emerald-400' : 'bg-amber-400') : 'bg-slate-500')} />
                </span>
                <span className="text-xs font-semibold uppercase tracking-widest text-white/70">
                  {data.settings.enabled ? 'Automatic · live' : 'Manual mode'} · engine {ago(data.engine.lastTickAt)}
                </span>
              </div>
              <h2 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">{st.inWindow} tours in the D-{lead} window</h2>
              <p className="text-sm text-white/70">
                {counts.DONE ?? 0} reconfirmed · {counts.CALLING ?? 0} on AI calls · {(counts.FALLBACK_PENDING ?? 0) + (counts.FAILED ?? 0)} need the final agenda
              </p>
              <p className="mt-1 text-[11px] text-white/50">{data.engine.lastSummary}</p>
            </div>
          </div>
          <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4 lg:ml-auto lg:max-w-xl">
            <HeroStat icon={PhoneCall} label="AI tries today" value={st.attemptsToday} />
            <HeroStat icon={CheckCircle2} label="Answered today" value={st.answeredToday} />
            <HeroStat icon={Send} label="Final agenda sent" value={(st.byMethod.EMAIL ?? 0) + (st.byMethod.WHATSAPP ?? 0) + (st.byMethod.EMAIL_WHATSAPP ?? 0)} />
            <HeroStat icon={AlertTriangle} label="Needs attention" value={(counts.FAILED ?? 0) + (counts.EXPIRED ?? 0)} warn />
          </div>
        </div>
        <div className="relative mt-5 flex flex-wrap items-center gap-2">
          {data.canManage && (
            <button onClick={runNow} disabled={running} className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-bold text-slate-900 shadow hover:bg-white/90 disabled:opacity-60">
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4 text-violet-600" />} Run engine now
            </button>
          )}
          <button onClick={() => setSettingsOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/20">
            <Settings2 className="h-4 w-4" /> Settings
          </button>
          <button onClick={() => load(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/20">
            <RefreshCw className="h-4 w-4" /> Refresh <span className="font-mono text-xs text-white/50">{tick}s</span>
          </button>
          {!data.settings.enabled && (
            <span className="ml-auto rounded-xl border border-amber-300/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
              Automatic is <b>OFF</b> — nothing is called or sent on its own. Turn it on in Settings.
            </span>
          )}
        </div>
      </section>

      <FlowMap rows={rows} byMethod={st.byMethod} focus={data.focus} lead={lead}
        callTimes={data.settings.callTimes} attemptsToday={st.attemptsToday} answeredToday={st.answeredToday}
        enabled={data.settings.enabled} stageF={stageF} methodF={methodF} onOpen={openCase}
        onStage={s => { setStageF(stageF === s ? null : s); setMethodF(null); setDayF(null); setMissingF(null); jumpToBoard() }}
        onMethod={m => { setMethodF(methodF === m ? null : m); setStageF(null); setDayF(null); setMissingF(null); jumpToBoard() }} />

      <TodayStrip rows={rows} focus={data.focus} lead={lead} today={data.today} scope={scope} enabled={data.settings.enabled}
        matches={matches} onOpen={openCase}
        onScope={(s, only) => { setScope(s); setD7Only(!!only); setStageF(null); setDayF(null); setMethodF(null); setMissingF(null) }} />

      <FixItCentre stats={st} active={missingF} lead={lead}
        onPick={b => { setMissingF(missingF === b ? null : b); setStageF(null) }}
        onWalk={startWalk} />

      {/* ── pipeline + methods ── */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400"><Radar className="h-4 w-4" /> Pipeline</h3>
          {/* Five equal tiles across the card (was a left-packed row that left
              a third of the card empty), each with its share of the pipeline. */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {PIPELINE.map((s, i) => {
              const n = counts[s] ?? 0
              const share = pipelineTotal ? Math.round((n / pipelineTotal) * 100) : 0
              const t = stageTone(s)
              return (
                <div key={s} className="relative">
                  <button onClick={() => { setStageF(stageF === s ? null : s); setDayF(null) }}
                    className={cn('flex h-full w-full flex-col rounded-xl border px-3 py-2.5 text-left transition hover:-translate-y-0.5 hover:shadow-md',
                      stageF === s ? `${t.chip} ring-2 ${t.ring} border-transparent shadow` : n ? `border-slate-200 ${t.soft}` : 'border-slate-100 bg-slate-50/60')}>
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                      <span className={cn('h-2 w-2 rounded-full', t.dot, s === 'CALLING' && n > 0 && 'animate-pulse')} />{STAGE_META[s].short}
                    </span>
                    <span className={cn('mt-0.5 block text-2xl font-black', n ? 'text-slate-900' : 'text-slate-300')}>{n}</span>
                    <span className="mt-1.5 block h-1 w-full overflow-hidden rounded-full bg-white/80">
                      <span className={cn('block h-full rounded-full', t.bar)} style={{ width: `${share}%` }} />
                    </span>
                    <span className="mt-1 text-[10px] text-slate-400">{share}% of pipeline</span>
                  </button>
                  {i < PIPELINE.length - 1 && (
                    <span className="pointer-events-none absolute -right-[11px] top-1/2 z-10 hidden h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 shadow-sm sm:flex">
                      <ArrowRight className="h-3 w-3" />
                    </span>
                  )}
                </div>
              )
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(['FAILED', ...SIDE] as BoardStage[]).map(s => (counts[s] ? (
              <button key={s} onClick={() => setStageF(stageF === s ? null : s)}
                className={cn('rounded-full border px-2.5 py-0.5 text-xs font-semibold', stageF === s ? stageTone(s).chip : 'border-slate-200 text-slate-500 hover:bg-slate-50')}>
                {STAGE_META[s].label} · {counts[s]}
              </button>
            ) : null))}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400"><ShieldCheck className="h-4 w-4" /> How they were reconfirmed</h3>
          <MethodBar byMethod={st.byMethod} active={methodF} onPick={m => setMethodF(methodF === m ? null : m)} />
        </div>
      </section>

      {/* ── runway ── */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400"><CalendarClock className="h-4 w-4" /> Arrival runway</h3>
          {dayF && <button onClick={() => setDayF(null)} className="inline-flex items-center gap-1 text-xs text-violet-700"><X className="h-3 w-3" /> {fmtDay(dayF)}</button>}
        </div>
        <Runway runway={st.runway} lead={lead} active={dayF} onPick={d => { setDayF(dayF === d ? null : d); setStageF(null) }} />
      </section>

      {/* ── filters ── */}
      <section id="reconfirm-board" className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white/90 p-2 px-3 shadow-sm backdrop-blur">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
          <input ref={searchRef} value={q} onChange={e => setQ(e.target.value)} placeholder="Search ref, guest, agent…  ( / )"
            className="w-64 rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-sm outline-none focus:border-violet-400" />
        </div>
        <Seg value={country} onChange={setCountry} options={COUNTRY_CHIPS.map(c => ({ v: c.v, label: c.v === 'ALL' ? c.label : <span className="flex items-center gap-1">{c.v !== 'SGMY' && <CountryFlag country={c.v} className="h-2.5 w-3.5 rounded-[1px]" />}{c.label}</span> }))} />
        <Seg value={channel} onChange={v => setChannel(v as 'ALL' | 'B2B' | 'B2C')} options={[{ v: 'ALL', label: 'All' }, { v: 'B2B', label: 'B2B' }, { v: 'B2C', label: 'B2C' }]} />
        <button onClick={() => setNeedsAction(v => !v)}
          className={cn('inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold', needsAction ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>
          <AlertTriangle className="h-3.5 w-3.5" /> Needs me
        </button>
        <Seg value={scope} onChange={v => { setScope(v as Scope); setD7Only(false) }} options={[
          { v: 'today', label: <span className="flex items-center gap-1"><Filter className="h-3.5 w-3.5" /> D-{lead} today + pending</span> },
          { v: 'window', label: `D-${lead} window` },
          { v: 'all', label: 'All' },
        ]} />
        {d7Only && (
          <button onClick={() => setD7Only(false)} className="inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-700">
            <PhoneCall className="h-3.5 w-3.5" /> D-{lead} today only <X className="h-3 w-3" />
          </button>
        )}
        {missingF && (
          <button onClick={() => setMissingF(null)} className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700">
            <Wrench className="h-3.5 w-3.5" /> {BLOCKER_META[missingF].short} <X className="h-3 w-3" />
          </button>
        )}
        {anyFilter && (
          <button onClick={() => { setQ(''); setCountry('ALL'); setChannel('ALL'); setStageF(null); setMethodF(null); setDayF(null); setNeedsAction(false); setMissingF(null); setD7Only(false) }}
            className="text-xs text-slate-500 hover:text-slate-800">Clear</button>
        )}
        <span className="ml-auto text-xs text-slate-500">{filtered.length} of {rows.length}</span>
        <Seg value={view} onChange={v => setView(v as 'lanes' | 'table')} options={[
          { v: 'lanes', label: <span className="flex items-center gap-1"><Columns3 className="h-3.5 w-3.5" /> Lanes</span> },
          { v: 'table', label: <span className="flex items-center gap-1"><Rows3 className="h-3.5 w-3.5" /> Table</span> },
        ]} />
      </section>

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[1fr_320px]">
        <div className="min-w-0">
          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
              <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-400" /> Nothing here with these filters.
            </div>
          ) : view === 'lanes' ? (
            <Lanes rows={filtered} stageF={stageF} onOpen={openCase} onQuick={quick} busyRef={busyRef} lead={lead}
              doneLabel={scope === 'today' && !stageF && !methodF && !dayF ? 'Reconfirmed today' : undefined} />
          ) : (
            <Table rows={filtered} onOpen={openCase} onQuick={quick} busyRef={busyRef} lead={lead} />
          )}
        </div>
        <ActivityFeed items={data.activity} onOpen={openCase} />
      </div>

      {openRow && <CaseDrawer key={openRow.ref} row={openRow} canManage={data.canManage} walk={walk} onClose={() => { setWalkList(null); openCase(null) }} onChanged={() => load(true)} />}
      {settingsOpen && <SettingsModal initial={data.settings} canManage={data.canManage} onClose={() => setSettingsOpen(false)} onSaved={() => load(true)} />}
    </div>
  )
}

// ─── pieces ──────────────────────────────────────────────────────────────────

function HeroStat({ icon: Icon, label, value, warn }: { icon: React.ComponentType<{ className?: string }>; label: string; value: number; warn?: boolean }) {
  return (
    <div className={cn('rounded-2xl border px-3 py-2.5 backdrop-blur', warn && value ? 'border-rose-300/40 bg-rose-500/20' : 'border-white/10 bg-white/5')}>
      <Icon className="h-4 w-4 text-white/60" />
      <p className="mt-1 text-2xl font-black">{value}</p>
      <p className="text-[11px] text-white/60">{label}</p>
    </div>
  )
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; label: React.ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
      {options.map(o => (
        <button key={o.v} onClick={() => onChange(o.v)}
          className={cn('rounded-md px-2.5 py-1 text-xs font-semibold', value === o.v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function MethodBar({ byMethod, active, onPick }: { byMethod: Partial<Record<DoneMethod, number>>; active: DoneMethod | null; onPick: (m: DoneMethod) => void }) {
  const entries = (Object.keys(METHOD_META) as DoneMethod[]).map(m => [m, byMethod[m] ?? 0] as const).filter(([, n]) => n > 0)
  const total = entries.reduce((a, [, n]) => a + n, 0)
  if (!total) return <p className="text-sm text-slate-400">Nothing reconfirmed in this range yet.</p>
  return (
    <div>
      <div className="flex h-4 overflow-hidden rounded-full bg-slate-100">
        {entries.map(([m, n]) => (
          <button key={m} title={`${METHOD_META[m].label}: ${n}`} onClick={() => onPick(m)}
            style={{ width: `${(n / total) * 100}%` }} className={cn('h-full transition-opacity', methodTone(m).bar, active && active !== m && 'opacity-30')} />
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-1.5">
        {entries.map(([m, n]) => (
          <button key={m} onClick={() => onPick(m)} className={cn('flex items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-slate-50', active === m && 'bg-slate-100')}>
            <span className={cn('h-2.5 w-2.5 rounded-sm', methodTone(m).bar)} />
            <span className="flex-1 truncate text-slate-600">{METHOD_META[m].emoji} {METHOD_META[m].short}</span>
            <span className="font-bold text-slate-900">{n}</span>
            <span className="w-9 text-right text-slate-400">{Math.round((n / total) * 100)}%</span>
          </button>
        ))}
      </div>
    </div>
  )
}

const RUNWAY_ORDER: BoardStage[] = ['DONE', 'CALLING', 'QUEUED', 'FALLBACK_PENDING', 'AWAITING_REPLY', 'FAILED', 'EXPIRED', 'PAUSED', 'NOT_DUE', 'EXCLUDED', 'OUT_OF_SCOPE']

function Runway({ runway, lead, active, onPick }: { runway: BoardPayload['stats']['runway']; lead: number; active: string | null; onPick: (d: string) => void }) {
  const max = Math.max(1, ...runway.map(r => r.total))
  return (
    <div className="relative overflow-x-auto">
      <div className="flex min-w-[720px] items-end gap-1.5 pt-6">
        {runway.map(day => {
          const inWin = day.dMinus <= lead
          return (
            <button key={day.date} onClick={() => onPick(day.date)} title={`${fmtDay(day.date)} — ${day.total} arrivals`}
              className={cn('group relative flex flex-1 flex-col items-center gap-1 rounded-lg px-0.5 pb-1 transition', active === day.date ? 'bg-violet-50 ring-2 ring-violet-300' : 'hover:bg-slate-50')}>
              {day.dMinus === lead && (
                <span className="absolute -top-6 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold text-white shadow">AI calls start</span>
              )}
              <span className="text-[11px] font-bold text-slate-700">{day.total || ''}</span>
              <div className="flex h-28 w-full max-w-[34px] flex-col-reverse overflow-hidden rounded-md bg-slate-100">
                {RUNWAY_ORDER.map(s => {
                  const n = day.counts[s] ?? 0
                  return n ? <div key={s} title={`${STAGE_META[s].label}: ${n}`} style={{ height: `${(n / max) * 100}%` }} className={cn(TONE[STAGE_META[s].tone].bar)} /> : null
                })}
              </div>
              <span className={cn('font-mono text-[10px] font-bold', day.dMinus === 0 ? 'text-rose-600' : inWin ? 'text-violet-700' : 'text-slate-400')}>
                {day.dMinus === 0 ? 'D-0' : `D-${day.dMinus}`}
              </span>
              <span className="text-[10px] text-slate-400">{fmtDay(day.date).split(' ').slice(1).join(' ')}</span>
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-500">
        {(['DONE', 'CALLING', 'QUEUED', 'FALLBACK_PENDING', 'FAILED', 'NOT_DUE'] as BoardStage[]).map(s => (
          <span key={s} className="flex items-center gap-1"><span className={cn('h-2 w-2 rounded-sm', TONE[STAGE_META[s].tone].bar)} /> {STAGE_META[s].short}</span>
        ))}
      </div>
    </div>
  )
}

function Readiness({ r }: { r: BoardRow }) {
  const items: { ok: boolean | null; icon: React.ComponentType<{ className?: string }>; title: string }[] = [
    { ok: !!r.ready.phone && r.ready.callsOn, icon: Phone, title: !r.ready.callsOn ? 'AI calls switched off' : r.ready.phone ? `Call number +${r.ready.phone}` : 'No WhatsApp number with country code' },
    { ok: r.ready.approval === 'approved' ? true : r.ready.approval === 'pending' ? null : false, icon: ShieldCheck, title: `Call permission: ${r.ready.approval.replace('_', ' ')}` },
    { ok: r.ready.agendaItems > 0, icon: FileText, title: r.ready.agendaItems ? `Agenda: ${r.ready.agendaItems} items` : 'No agenda — the final agenda cannot be sent' },
    { ok: r.contacts.emailTo ? true : r.contacts.waTargets.length ? null : false, icon: Mail, title: r.contacts.emailTo ? `Email → ${r.contacts.emailTo} (${r.contacts.emailSource})` : 'No guest / agent email' },
    { ok: r.contacts.waTargets.length ? true : r.contacts.emailTo ? null : false, icon: MessageCircle, title: r.contacts.waTargets.length ? `WhatsApp → ${r.contacts.waTargets.map(t => t.who).join(' + ')}` : 'No WhatsApp number' },
  ]
  return (
    <span className="inline-flex items-center gap-0.5">
      {items.map((x, i) => (
        <span key={i} title={x.title} className={cn('flex h-5 w-5 items-center justify-center rounded',
          x.ok === true ? 'bg-emerald-50 text-emerald-600' : x.ok === null ? 'bg-amber-50 text-amber-600' : 'bg-rose-50 text-rose-500')}>
          <x.icon className="h-3 w-3" />
        </span>
      ))}
    </span>
  )
}

function BlockerChips({ r }: { r: BoardRow }) {
  const list = r.blockers.filter(b => b !== 'CALLS_OFF')
  if (!list.length) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1 pl-1">
      {list.map(b => (
        <span key={b} title={BLOCKER_META[b].hint}
          className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold',
            BLOCKER_META[b].severity === 'hard' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800')}>
          {b === 'NO_AGENDA' ? <FileText className="h-2.5 w-2.5" /> : b === 'NO_WRITTEN_CHANNEL' ? <Mail className="h-2.5 w-2.5" /> : <Phone className="h-2.5 w-2.5" />}
          {BLOCKER_META[b].short}
        </span>
      ))}
    </div>
  )
}

const FIX_TILES: { b: Blocker; icon: React.ComponentType<{ className?: string }>; grad: string; ring: string }[] = [
  { b: 'NO_WRITTEN_CHANNEL', icon: Mail, grad: 'from-rose-500 to-orange-500', ring: 'ring-rose-300' },
  { b: 'NO_AGENDA', icon: FileText, grad: 'from-violet-500 to-fuchsia-500', ring: 'ring-violet-300' },
  { b: 'AGENDA_NOT_CONFIRMED', icon: ShieldCheck, grad: 'from-emerald-500 to-teal-500', ring: 'ring-emerald-300' },
  { b: 'NO_CALL_NUMBER', icon: Phone, grad: 'from-amber-400 to-orange-400', ring: 'ring-amber-300' },
]

function FixItCentre({ stats, active, lead, onPick, onWalk }: {
  stats: BoardPayload['stats']; active: Blocker | null; lead: number
  onPick: (b: Blocker) => void; onWalk: (only?: Blocker) => void
}) {
  const pct = stats.openCount ? Math.round((stats.readyCount / stats.openCount) * 100) : 100
  const r = 30, circ = 2 * Math.PI * r
  const todo = stats.fixQueue.length
  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
      <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-gradient-to-br from-rose-200/40 to-violet-200/40 blur-3xl" />
      {/* Two rows: headline + walk button on top, the four tiles full-width below.
          (In one row the long headline never shrank and crushed the tiles to a
          letter per line.) */}
      <div className="relative flex flex-col gap-4">
       <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <svg width="84" height="84" viewBox="0 0 84 84" className="shrink-0">
            <circle cx="42" cy="42" r={r} fill="none" stroke="#f1f5f9" strokeWidth="9" />
            <circle cx="42" cy="42" r={r} fill="none" stroke="url(#fixRing)" strokeWidth="9" strokeLinecap="round"
              strokeDasharray={circ} strokeDashoffset={circ * (1 - pct / 100)} transform="rotate(-90 42 42)" style={{ transition: 'stroke-dashoffset .9s ease' }} />
            <defs><linearGradient id="fixRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#34d399" /><stop offset="100%" stopColor="#22d3ee" /></linearGradient></defs>
            <text x="50%" y="48%" textAnchor="middle" dominantBaseline="middle" fontSize="18" fontWeight="800" fill="#0f172a">{pct}%</text>
            <text x="50%" y="68%" textAnchor="middle" fontSize="8" fill="#64748b">ready</text>
          </svg>
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400"><Wrench className="h-4 w-4" /> Fix-it centre</h3>
            <p className="mt-0.5 text-lg font-black text-slate-900">{stats.readyCount} of {stats.openCount} upcoming tours can be reconfirmed on their own</p>
            <p className="text-xs text-slate-500">Arrivals in the next {lead + 7} days. A booking with no email / WhatsApp or no agenda stays in <b className="text-rose-600">Needs attention</b> — a copy to our own inbox does not count.</p>
          </div>
        </div>
        <button onClick={() => onWalk()} disabled={!todo}
          className="relative inline-flex shrink-0 items-center justify-center gap-2 overflow-hidden rounded-2xl bg-gradient-to-br from-violet-600 via-fuchsia-600 to-rose-500 px-5 py-4 text-left font-bold text-white shadow-lg shadow-violet-500/30 transition hover:-translate-y-0.5 hover:shadow-xl disabled:from-emerald-500 disabled:via-emerald-500 disabled:to-teal-500 disabled:shadow-emerald-500/20">
          {todo ? <Sparkles className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
          <span>
            <span className="block text-sm">{todo ? 'Start fix-it walk' : 'All fixable'}</span>
            <span className="block text-[11px] font-medium text-white/80">{todo ? `${todo} booking${todo === 1 ? '' : 's'}, most urgent first` : 'nothing blocked'}</span>
          </span>
          {todo > 0 && <ArrowRight className="h-4 w-4" />}
        </button>
       </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {FIX_TILES.map(t => {
            const n = stats.blockers[t.b] ?? 0
            return (
              <button key={t.b} onClick={() => onPick(t.b)} disabled={!n}
                className={cn('group relative overflow-hidden rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-none',
                  active === t.b ? `border-transparent ring-2 ${t.ring}` : 'border-slate-200')}>
                <span className={cn('absolute inset-x-0 top-0 h-1 bg-gradient-to-r', t.grad)} />
                <div className="flex items-start gap-3">
                  <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow', t.grad)}><t.icon className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className={cn('text-2xl font-black leading-none', n ? 'text-slate-900' : 'text-slate-300')}>{n}</span>
                      <span className="text-[11px] font-semibold text-slate-400">booking{n === 1 ? '' : 's'}</span>
                    </div>
                    <p className="mt-1 text-xs font-bold leading-snug text-slate-700">{BLOCKER_META[t.b].label}</p>
                    <p className="mt-1 text-[11px] text-slate-400">{n ? (
                      <span onClick={e => { e.stopPropagation(); onWalk(t.b) }} className="font-semibold text-violet-600 hover:underline">Fix these one by one →</span>
                    ) : <span className="font-semibold text-emerald-600">✓ All good</span>}</p>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}

function NextLine({ r, lead }: { r: BoardRow; lead: number }) {
  if (r.method === 'AI_CALL') {
    const m = r.confirmMail
    return (
      <span className="flex items-center gap-1">
        <MethodPill method={r.method} compact />
        {m?.ok && <Mail className="h-3.5 w-3.5 text-emerald-600" aria-label="Transcript email sent" />}
      </span>
    )
  }
  if (r.method) return <MethodPill method={r.method} compact />
  if (r.stage === 'NOT_DUE') return <span className="text-xs text-slate-400">Opens in {r.dMinus - lead > 0 ? `${r.dMinus - lead}d` : 'soon'}</span>
  if (r.stage === 'OUT_OF_SCOPE') return <span className="text-xs text-slate-400">{r.scopeNote}</span>
  if (r.stage === 'FALLBACK_PENDING') return <span className="text-xs font-semibold text-amber-700">Final agenda due</span>
  if (r.stage === 'AWAITING_REPLY') return <span className="text-xs font-semibold text-teal-700">Waiting for WhatsApp YES</span>
  if (r.stage === 'FAILED') return <span className="text-xs font-semibold text-rose-600">{r.attention ? ATTENTION_META[r.attention.code].label : 'Reached nobody'}</span>
  if (r.attempts.some(a => a.result === 'ringing')) return <span className="flex items-center gap-1 text-xs font-semibold text-sky-600"><span className="h-1.5 w-1.5 animate-ping rounded-full bg-sky-500" />Ringing now</span>
  if (r.nextAttemptAt) return <span className="text-xs text-violet-700">Next try {ago(r.nextAttemptAt)}</span>
  if (r.stage === 'QUEUED' && !r.hasCase) return <span className="text-xs text-sky-700">Not started yet</span>
  if (r.stage === 'QUEUED') return <span className="text-xs text-sky-700">First try next call slot</span>
  return <span className="text-xs text-slate-400">{r.lastEvent ? ago(r.lastEvent.at) : '—'}</span>
}

function Card({ r, onOpen, onQuick, busy, lead }: { r: BoardRow; onOpen: (ref: string) => void; onQuick: (r: BoardRow, a: 'call' | 'open') => void; busy: boolean; lead: number }) {
  const t = stageTone(r.stage)
  return (
    <div onClick={() => onOpen(r.ref)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && onOpen(r.ref)}
      className={cn('group relative cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md', r.dMinus <= 2 && r.stage !== 'DONE' && 'ring-1 ring-rose-200')}>
      <span className={cn('absolute inset-y-0 left-0 w-1', t.dot)} />
      <div className="flex items-start justify-between gap-2 pl-1">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-slate-900">{r.guest}</p>
          {r.dMinus === lead && r.stage !== 'DONE' && (
            <span className="mb-0.5 inline-flex items-center gap-1 rounded bg-violet-600 px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-white">D-{lead} today</span>
          )}
          <p className="flex items-center gap-1 text-[11px] text-slate-500">
            <CountryFlag country={r.country} className="h-2.5 w-3.5 rounded-[1px]" />
            <span className="font-mono">{r.ref}</span> · {r.pax} · {r.channel}
          </p>
        </div>
        <DPill d={r.dMinus} open={r.stage !== 'DONE'} />
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2 pl-1">
        <AttemptDots attempts={r.attempts} max={r.maxAttempts} size="sm" />
        <Readiness r={r} />
      </div>
      {needsFix(r) && <BlockerChips r={r} />}
      <div className="mt-2 flex items-center justify-between gap-2 pl-1">
        <NextLine r={r} lead={lead} />
        <span className="opacity-0 transition group-hover:opacity-100" onClick={e => e.stopPropagation()}>
          {needsFix(r) ? (
            <button onClick={() => onOpen(r.ref)} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white">
              <Wrench className="h-3 w-3" /> Fix
            </button>
          ) : !r.hasCase && r.stage === 'QUEUED' ? (
            <button disabled={busy} onClick={() => onQuick(r, 'open')} className="rounded-md bg-sky-600 px-2 py-0.5 text-[11px] font-bold text-white">{busy ? '…' : 'Open'}</button>
          ) : ['QUEUED', 'CALLING'].includes(r.stage) && !r.attempts.some(a => a.result === 'ringing') ? (
            <button disabled={busy} onClick={() => onQuick(r, 'call')} className="inline-flex items-center gap-1 rounded-md bg-violet-600 px-2 py-0.5 text-[11px] font-bold text-white">
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} Call
            </button>
          ) : null}
        </span>
      </div>
    </div>
  )
}

function Lanes({ rows, stageF, onOpen, onQuick, busyRef, lead, doneLabel }: { rows: BoardRow[]; stageF: BoardStage | null; lead: number; onOpen: (r: string) => void; onQuick: (r: BoardRow, a: 'call' | 'open') => void; busyRef: string | null; doneLabel?: string }) {
  const lanes = stageF && !LANES.includes(stageF) ? [stageF] : LANES
  const extra = rows.filter(r => !lanes.includes(r.stage))
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-5">
        {lanes.map(s => {
          const list = rows.filter(r => r.stage === s).sort((a, b) => a.dMinus - b.dMinus)
          const t = stageTone(s)
          return (
            <div key={s} className={cn('flex max-h-[70vh] flex-col rounded-2xl border border-slate-200', t.soft)}>
              <div className="flex items-center justify-between px-3 pb-2 pt-3">
                <span className={cn('flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider', t.text)}>
                  <span className={cn('h-2 w-2 rounded-full', t.dot, s === 'CALLING' && 'animate-pulse')} />{s === 'DONE' && doneLabel ? doneLabel : STAGE_META[s].label}
                </span>
                <span className="rounded-full bg-white px-2 text-xs font-bold text-slate-700 shadow-sm">{list.length}</span>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                {list.length ? list.map(r => <Card key={r.ref} r={r} onOpen={onOpen} onQuick={onQuick} busy={busyRef === r.ref} lead={lead} />)
                  : <p className="px-2 py-6 text-center text-xs text-slate-400">—</p>}
              </div>
            </div>
          )
        })}
      </div>
      {extra.length > 0 && (
        <details className="rounded-2xl border border-slate-200 bg-white p-3">
          <summary className="cursor-pointer text-sm font-semibold text-slate-600">Other bookings ({extra.length}) — upcoming, paused, excluded, not required</summary>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
            {extra.sort((a, b) => a.dMinus - b.dMinus).map(r => <Card key={r.ref} r={r} onOpen={onOpen} onQuick={onQuick} busy={busyRef === r.ref} lead={lead} />)}
          </div>
        </details>
      )}
    </div>
  )
}

function Table({ rows, onOpen, onQuick, busyRef, lead }: { rows: BoardRow[]; lead: number; onOpen: (r: string) => void; onQuick: (r: BoardRow, a: 'call' | 'open') => void; busyRef: string | null }) {
  const sorted = [...rows].sort((a, b) => a.dMinus - b.dMinus || a.ref.localeCompare(b.ref))
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-3 py-2">D</th><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Arrival</th>
            <th className="px-3 py-2">Stage</th><th className="px-3 py-2">AI tries</th><th className="px-3 py-2">Ready</th>
            <th className="px-3 py-2">Method / next</th><th className="px-3 py-2">Last</th><th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {sorted.map(r => (
            <tr key={r.ref} onClick={() => onOpen(r.ref)} className="cursor-pointer hover:bg-violet-50/40">
              <td className="px-3 py-2"><DPill d={r.dMinus} open={r.stage !== 'DONE'} /></td>
              <td className="px-3 py-2">
                <p className="font-semibold text-slate-900">{r.guest}</p>
                <p className="flex items-center gap-1 text-[11px] text-slate-500"><CountryFlag country={r.country} className="h-2.5 w-3.5 rounded-[1px]" /><span className="font-mono">{r.ref}</span> · {r.channel}{r.agent ? ` · ${r.agent}` : ''}</p>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-slate-600">{fmtDay(r.arrival)}</td>
              <td className="px-3 py-2"><StagePill stage={r.stage} /></td>
              <td className="px-3 py-2"><AttemptDots attempts={r.attempts} max={r.maxAttempts} /></td>
              <td className="px-3 py-2"><Readiness r={r} />{needsFix(r) && <BlockerChips r={r} />}</td>
              <td className="px-3 py-2"><NextLine r={r} lead={lead} /></td>
              <td className="max-w-[220px] truncate px-3 py-2 text-xs text-slate-500" title={r.lastEvent?.text}>{r.lastEvent ? `${ago(r.lastEvent.at)} · ${r.lastEvent.text}` : '—'}</td>
              <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                {['QUEUED', 'CALLING'].includes(r.stage) && !r.attempts.some(a => a.result === 'ringing') && (
                  <button disabled={busyRef === r.ref} onClick={() => onQuick(r, 'call')} title="AI call now"
                    className="rounded-md p-1.5 text-violet-600 hover:bg-violet-100">
                    {busyRef === r.ref ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneCall className="h-4 w-4" />}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ActivityFeed({ items, onOpen }: { items: BoardPayload['activity']; onOpen: (r: string) => void }) {
  return (
    <aside className="hidden h-fit max-h-[80vh] overflow-hidden rounded-2xl border border-slate-200 bg-white 2xl:flex 2xl:flex-col">
      <h3 className="flex items-center gap-2 border-b border-slate-100 px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-400"><Activity className="h-4 w-4" /> Live activity</h3>
      <ol className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {items.length === 0 && <li className="p-4 text-center text-xs text-slate-400">No activity yet.</li>}
        {items.map((e, i) => (
          <li key={i}>
            <button onClick={() => onOpen(e.ref)} className="w-full rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
              <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span className={cn('h-1.5 w-1.5 rounded-full', e.kind === 'done' ? 'bg-emerald-500' : e.kind === 'error' ? 'bg-rose-500' : e.kind === 'fallback' ? 'bg-amber-500' : e.kind === 'call' || e.kind === 'result' ? 'bg-violet-500' : 'bg-slate-300')} />
                <span className="font-mono font-semibold text-slate-600">{e.ref}</span> · {ago(e.at)}
              </p>
              <p className="line-clamp-2 text-xs text-slate-700">{e.text}</p>
            </button>
          </li>
        ))}
      </ol>
      <p className="border-t border-slate-100 px-4 py-2 text-[10px] text-slate-400"><Bot className="mr-1 inline h-3 w-3" />AI calls · <Send className="mx-1 inline h-3 w-3" />final agenda · <CheckCircle2 className="mx-1 inline h-3 w-3" />done</p>
    </aside>
  )
}
