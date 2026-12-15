'use client'

/**
 * DoubleTick Group Desk — one WhatsApp group per booking, fed automatically with
 * every pre-tour, on-tour and post-tour message the guest gets one-to-one.
 * Opened from the DoubleTick button in the WhatsApp inbox header.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle, ArrowLeft, CheckCircle2, CircleDashed, Database, KeyRound, Link2, Loader2, Plus, Power, Search, Users, X, XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { countryFlag } from '@/lib/country-detection'
import type { OperationCountry } from '@prisma/client'
import {
  DEFAULT_STREAMS, STAGE_META, STAGES,
  type Candidate, type DeskState, type GroupRow, type RemoteGroup, type Streams,
} from '@/lib/doubletick/shared'
import { ChipButton, CircuitLines, StatusDot, StreamToggle, TickMark, api, errText, post, shortDate, timeAgo } from './client'
import { GroupView } from './group-view'

const TRIP_STAGE = {
  upcoming:  { label: 'Upcoming', cls: 'bg-sky-400/15 text-sky-200' },
  'in-trip': { label: 'In trip',  cls: 'bg-emerald-400/20 text-emerald-200' },
  finished:  { label: 'Finished', cls: 'bg-white/10 text-white/60' },
} as const

export function DoubleTickDesk() {
  const [state, setState] = useState<DeskState | null>(null)
  const [stateError, setStateError] = useState<string | null>(null)
  const [groups, setGroups] = useState<GroupRow[] | null>(null)
  const [groupsError, setGroupsError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'upcoming' | 'in-trip' | 'finished'>('all')
  const [creating, setCreating] = useState(false)
  const [savingSwitch, setSavingSwitch] = useState(false)

  const loadState = useCallback(async () => {
    const r = await api<DeskState>('/api/doubletick/state')
    if (r.success && r.data) { setState(r.data); setStateError(null) } else setStateError(errText(r.error))
  }, [])
  const loadGroups = useCallback(async () => {
    const r = await api<GroupRow[]>('/api/doubletick/groups')
    if (r.success && r.data) { setGroups(r.data); setGroupsError(null) } else { setGroups([]); setGroupsError(errText(r.error)) }
  }, [])

  useEffect(() => { void loadState(); void loadGroups() }, [loadState, loadGroups])
  useEffect(() => {
    const t = setInterval(() => { void loadState(); void loadGroups() }, 30_000)
    return () => clearInterval(t)
  }, [loadState, loadGroups])
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref')
    if (ref && groups && !selected) {
      const hit = groups.find(g => g.bookingRef === ref)
      if (hit) setSelected(hit.id)
    }
  }, [groups, selected])

  const ready = Boolean(state?.configured && state.tablesReady)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (groups ?? []).filter(g =>
      (filter === 'all' || g.tripStage === filter) &&
      (!q || [g.bookingRef, g.shownRef, g.leadName, g.subject].some(v => v?.toLowerCase().includes(q))))
  }, [groups, query, filter])

  async function setSwitch(enabled: boolean) {
    if (enabled && !window.confirm('Turn the DoubleTick mirror ON?\n\nFrom the next minute, every automatic guest message of a booking with a DoubleTick group is also posted into that group.')) return
    setSavingSwitch(true)
    const r = await post('/api/doubletick/settings', { enabled })
    setSavingSwitch(false)
    if (!r.success) return toast.error(errText(r.error))
    toast.success(enabled ? 'Mirror is ON' : 'Mirror is OFF — nothing is copied')
    void loadState()
  }

  async function setNumber(wabaNumber: string) {
    const r = await post('/api/doubletick/settings', { wabaNumber })
    if (!r.success) return toast.error(errText(r.error))
    toast.success('Sending number saved')
    void loadState()
  }

  return (
    <div className="flex h-[calc(100vh-4rem)] min-h-[640px] flex-col overflow-hidden rounded-2xl bg-[#04261a] text-emerald-50 shadow-xl ring-1 ring-emerald-900/40">
      {/* ── Hero bar ── */}
      <header className="relative overflow-hidden border-b border-emerald-300/10 bg-[radial-gradient(ellipse_at_top,#0b4d33_0%,#05301f_55%,#04261a_100%)] px-5 pb-4 pt-3">
        <CircuitLines />
        <CircuitLines flip />
        <div className="relative flex flex-wrap items-center gap-3">
          <Link href="/dashboard/whatsapp" className="grid h-8 w-8 place-items-center rounded-md text-emerald-100/70 ring-1 ring-emerald-200/20 hover:bg-white/5" title="Back to WhatsApp">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="flex items-center gap-2">
            <TickMark className="h-5 w-7 text-emerald-400" />
            <span className="text-[17px] font-extrabold tracking-tight">DoubleTick</span>
            <span className="rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-200/80 ring-1 ring-emerald-200/25">Group Desk</span>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Health ok={state?.configured} label="API key" icon={KeyRound} />
            <Health ok={state?.tablesReady} label="Tables" icon={Database} />
            <Health ok={state ? !state.channelError && state.channels.length > 0 : undefined} label="WABA" icon={Link2} />
            {state?.canAdmin && ready && (
              <ChipButton tone={state.enabled ? 'solid' : 'ghost'} disabled={savingSwitch} onClick={() => setSwitch(!state.enabled)} title="Copy every automatic guest message into the booking's group">
                {savingSwitch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
                Mirror {state.enabled ? 'ON' : 'OFF'}
              </ChipButton>
            )}
            {!state?.canAdmin && state && (
              <span className={`rounded-[3px] px-2 py-1 font-mono text-[11px] font-bold ring-1 ${state.enabled ? 'text-emerald-300 ring-emerald-300/40' : 'text-white/50 ring-white/15'}`}>
                Mirror {state.enabled ? 'ON' : 'OFF'}
              </span>
            )}
          </div>
        </div>

        <div className="relative mt-3 grid gap-3 md:grid-cols-[1fr_auto]">
          <div>
            <h1 className="font-serif text-[26px] leading-tight tracking-tight text-white">Every guest message, for the whole party</h1>
            <p className="mt-0.5 max-w-2xl text-[12.5px] text-emerald-100/65">
              Give a booking its own WhatsApp group. Pre-tour, on-tour and post-tour messages that go to the guest one-to-one are
              posted into the group in parallel — same words, same PDFs, no extra clicks.
            </p>
          </div>
          <div className="flex items-end gap-2">
            <Stat label="Groups" value={state?.stats.groups} />
            <Stat label="Live" value={state?.stats.live} />
            <Stat label="Copied today" value={state?.stats.sentToday} />
            <Stat label="Failed today" value={state?.stats.failedToday} warn={(state?.stats.failedToday ?? 0) > 0} />
          </div>
        </div>

        {state?.canAdmin && ready && (
          <div className="relative mt-3 flex flex-wrap items-center gap-2 font-mono text-[11px] text-emerald-100/60">
            <span className="uppercase tracking-widest">Sending number</span>
            <select
              value={state.wabaNumber ?? ''} onChange={e => setNumber(e.target.value)}
              className="rounded-[3px] bg-emerald-950/60 px-2 py-1 text-emerald-50 ring-1 ring-emerald-200/20 focus:outline-none"
            >
              <option value="">— pick —</option>
              {state.wabaNumber && !state.channels.some(c => c.wabaNumber === state.wabaNumber) && <option value={state.wabaNumber}>{state.wabaNumber}</option>}
              {state.channels.map(c => <option key={c.wabaNumber} value={c.wabaNumber}>{c.displayName ? `${c.displayName} · ` : ''}{c.wabaNumber}</option>)}
            </select>
            {state.channelError && <span className="text-amber-300">{state.channelError}</span>}
            {state.engine.lastRunAt && <span className="ml-auto">Engine: {timeAgo(state.engine.lastRunAt)} · {state.engine.lastResult}</span>}
          </div>
        )}
      </header>

      <SetupBanner state={state} error={stateError} />

      {/* ── Body ── */}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[310px] shrink-0 flex-col border-r border-emerald-300/10 bg-[#05301f]/60">
          <div className="space-y-2 p-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-emerald-200/50" />
                <input
                  value={query} onChange={e => setQuery(e.target.value)} placeholder="Search groups"
                  className="w-full rounded-[3px] bg-emerald-950/50 py-2 pl-8 pr-2 text-[12.5px] text-emerald-50 ring-1 ring-emerald-200/15 placeholder:text-emerald-200/40 focus:outline-none focus:ring-emerald-300/50"
                />
              </div>
              <ChipButton disabled={!ready} onClick={() => setCreating(true)} title="Make or link a group for a booking"><Plus className="h-3.5 w-3.5" />New</ChipButton>
            </div>
            <div className="flex gap-1 font-mono text-[10.5px]">
              {(['all', 'upcoming', 'in-trip', 'finished'] as const).map(f => (
                <button key={f} onClick={() => setFilter(f)}
                  className={`rounded-[3px] px-2 py-1 font-bold uppercase tracking-wide ring-1 transition ${filter === f ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-300/40' : 'text-emerald-100/50 ring-transparent hover:text-emerald-100'}`}>
                  {f === 'all' ? 'All' : TRIP_STAGE[f].label}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-3">
            {groups === null && <div className="grid place-items-center py-10"><Loader2 className="h-5 w-5 animate-spin text-emerald-300" /></div>}
            {groupsError && ready && <p className="rounded bg-rose-500/10 p-2 text-[12px] text-rose-200">{groupsError}</p>}
            {groups && !shown.length && !groupsError && (
              <div className="rounded-md border border-dashed border-emerald-200/15 p-5 text-center text-[12px] text-emerald-100/55">
                <Users className="mx-auto mb-2 h-6 w-6 text-emerald-300/50" />
                {groups.length ? 'No group matches.' : 'No booking has a DoubleTick group yet. Press New to make the first one.'}
              </div>
            )}
            {shown.map(g => (
              <button key={g.id} onClick={() => setSelected(g.id)}
                className={`w-full rounded-md p-2.5 text-left ring-1 transition ${selected === g.id ? 'bg-emerald-500/15 ring-emerald-300/50' : 'bg-white/[0.03] ring-white/5 hover:bg-white/[0.06]'}`}>
                <div className="flex items-center gap-1.5">
                  <StatusDot status={g.status} paused={g.paused} />
                  <span className="truncate text-[13px] font-bold text-white">{g.shownRef}</span>
                  <span className="text-[12px]">{countryFlag(g.country as OperationCountry | null)}</span>
                  {g.tripStage && <span className={`ml-auto rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${TRIP_STAGE[g.tripStage].cls}`}>{TRIP_STAGE[g.tripStage].label}</span>}
                </div>
                <p className="mt-0.5 truncate text-[12px] text-emerald-100/70">{g.leadName ?? g.subject}</p>
                <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-emerald-100/45">
                  <span>{shortDate(g.arrival)}–{shortDate(g.departure)}</span>
                  <span className="flex items-center gap-0.5"><Users className="h-3 w-3" />{g.participants}</span>
                  <span className="ml-auto flex gap-0.5" title="Streams copied into this group">
                    {STAGES.map(s => <span key={s} className={`h-1.5 w-3 rounded-full ${g.streams[s] && !g.paused ? STAGE_META[s].dot : 'bg-white/10'}`} />)}
                  </span>
                  <span className="text-emerald-200/70">{g.sent}✓{g.failed ? <span className="text-rose-300"> {g.failed}✗</span> : null}</span>
                </div>
              </button>
            ))}
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          {selected ? (
            <GroupView
              key={selected} id={selected} canAdmin={Boolean(state?.canAdmin)} mirrorOn={Boolean(state?.enabled)}
              onChanged={() => { void loadGroups(); void loadState() }}
              onUnlinked={() => { setSelected(null); void loadGroups(); void loadState() }}
            />
          ) : (
            <EmptyStage ready={ready} onNew={() => setCreating(true)} />
          )}
        </main>
      </div>

      {creating && (
        <NewGroupDialog
          onClose={() => setCreating(false)}
          onDone={id => { setCreating(false); setSelected(id); void loadGroups(); void loadState() }}
        />
      )}
    </div>
  )
}

function Health({ ok, label, icon: Icon }: { ok: boolean | undefined; label: string; icon: typeof KeyRound }) {
  const cls = ok === undefined ? 'text-white/40 ring-white/10' : ok ? 'text-emerald-300 ring-emerald-300/30' : 'text-amber-300 ring-amber-300/40'
  return (
    <span className={`flex items-center gap-1 rounded-[3px] px-2 py-1 font-mono text-[10.5px] font-bold uppercase tracking-wide ring-1 ${cls}`}>
      <Icon className="h-3 w-3" />{label}
      {ok === undefined ? <CircleDashed className="h-3 w-3" /> : ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
    </span>
  )
}

function Stat({ label, value, warn }: { label: string; value: number | undefined; warn?: boolean }) {
  return (
    <div className="min-w-[74px] rounded-[3px] bg-emerald-950/40 px-2.5 py-1.5 ring-1 ring-emerald-200/10">
      <div className={`text-[18px] font-extrabold leading-none ${warn ? 'text-rose-300' : 'text-white'}`}>{value ?? '–'}</div>
      <div className="mt-1 font-mono text-[9.5px] uppercase tracking-widest text-emerald-100/50">{label}</div>
    </div>
  )
}


function SetupBanner({ state, error }: { state: DeskState | null; error: string | null }) {
  if (error) return <Banner tone="rose">{error}</Banner>
  if (!state) return null
  if (!state.configured) return (
    <Banner tone="amber">
      DoubleTick is not connected yet. Add <code className="font-mono">DOUBLETICK_API_KEY</code> (DoubleTick → Settings → Developer Documentation → Create new key)
      to the server&apos;s .env and restart the app. Nothing is sent until then.
    </Banner>
  )
  if (!state.tablesReady) return (
    <Banner tone="amber">
      One step left on the server: <code className="font-mono">bash prisma/sql/apply-doubletick-groups.sh</code> creates the two new tables (additive only, no existing table is touched).
    </Banner>
  )
  if (!state.wabaNumber) return <Banner tone="amber">Pick the DoubleTick sending number above — groups are created on it.</Banner>
  if (!state.enabled) return <Banner tone="slate">The mirror is OFF. Groups can be made and used from here, but guest messages are not copied into them until an admin turns it on.</Banner>
  return null
}

function Banner({ tone, children }: { tone: 'amber' | 'rose' | 'slate'; children: React.ReactNode }) {
  const cls = { amber: 'bg-amber-400/10 text-amber-100 border-amber-300/20', rose: 'bg-rose-500/10 text-rose-100 border-rose-300/20', slate: 'bg-white/[0.04] text-emerald-100/70 border-white/10' }[tone]
  return <div className={`flex items-start gap-2 border-b px-5 py-2 text-[12.5px] ${cls}`}><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><div>{children}</div></div>
}

function EmptyStage({ ready, onNew }: { ready: boolean; onNew: () => void }) {
  const steps = [
    { n: '01', t: 'Make a group', d: 'Pick a booking. The group is created on your DoubleTick number, named after the trip.' },
    { n: '02', t: 'Invite the party', d: 'Send the join link to the guest from here, or share the QR code. Everyone travelling can join.' },
    { n: '03', t: 'It runs itself', d: 'Every automatic guest message — pre-tour, on-tour, post-tour — is posted into the group too.' },
  ]
  return (
    <div className="relative grid h-full place-items-center overflow-hidden p-8">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(16,185,129,0.12),transparent_60%)]" />
      <div className="relative max-w-2xl text-center">
        <TickMark className="mx-auto h-10 w-14 text-emerald-400" />
        <h2 className="mt-3 font-serif text-[28px] text-white">One trip. One group. Everyone in the loop.</h2>
        <div className="mt-6 grid gap-3 text-left sm:grid-cols-3">
          {steps.map(s => (
            <div key={s.n} className="rounded-md bg-white/[0.03] p-3 ring-1 ring-emerald-200/10">
              <div className="font-mono text-[11px] font-bold text-emerald-300">{s.n}</div>
              <div className="mt-1 text-[13.5px] font-bold text-white">{s.t}</div>
              <div className="mt-1 text-[12px] text-emerald-100/60">{s.d}</div>
            </div>
          ))}
        </div>
        <div className="mt-6"><ChipButton disabled={!ready} onClick={onNew}><Plus className="h-3.5 w-3.5" />New booking group</ChipButton></div>
      </div>
    </div>
  )
}

// ── New group ────────────────────────────────────────────────────────────────

function NewGroupDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [tab, setTab] = useState<'create' | 'link'>('create')
  const [q, setQ] = useState('')
  const [cands, setCands] = useState<Candidate[] | null>(null)
  const [pick, setPick] = useState<Candidate | null>(null)
  const [subject, setSubject] = useState('')
  const [streams, setStreams] = useState<Streams>({ ...DEFAULT_STREAMS })
  const [approval, setApproval] = useState(false)
  const [remote, setRemote] = useState<RemoteGroup[] | null>(null)
  const [remoteErr, setRemoteErr] = useState<string | null>(null)
  const [remotePick, setRemotePick] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await api<Candidate[]>(`/api/doubletick/candidates?q=${encodeURIComponent(q)}`)
      setCands(r.success && r.data ? r.data : [])
      if (!r.success) toast.error(errText(r.error))
    }, q ? 300 : 0)
    return () => clearTimeout(t)
  }, [q])

  useEffect(() => {
    if (!pick) return
    void api<{ subject: string }>(`/api/doubletick/candidates?subject=${encodeURIComponent(pick.bookingRef)}`).then(r => { if (r.success && r.data) setSubject(r.data.subject) })
  }, [pick])

  useEffect(() => {
    if (tab !== 'link' || remote) return
    void api<RemoteGroup[]>('/api/doubletick/remote').then(r => {
      if (r.success && r.data) setRemote(r.data); else { setRemote([]); setRemoteErr(errText(r.error)) }
    })
  }, [tab, remote])

  async function submit() {
    if (!pick) return
    setBusy(true)
    const r = await post<{ id: string }>('/api/doubletick/groups', tab === 'create'
      ? { bookingRef: pick.bookingRef, subject, streams, joinApproval: approval }
      : { bookingRef: pick.bookingRef, groupId: remotePick, streams })
    setBusy(false)
    if (!r.success || !r.data) return toast.error(errText(r.error))
    toast.success(tab === 'create' ? 'Group requested on WhatsApp — it is usually live within a minute' : 'Group linked')
    onDone(r.data.id)
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-[#05301f] text-emerald-50 shadow-2xl ring-1 ring-emerald-300/20" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-emerald-300/10 px-5 py-3">
          <TickMark className="h-4 w-6 text-emerald-400" />
          <h3 className="text-[15px] font-extrabold">New booking group</h3>
          <div className="ml-4 flex gap-1 font-mono text-[11px]">
            {(['create', 'link'] as const).map(t => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-[3px] px-2.5 py-1 font-bold uppercase ring-1 ${tab === t ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-300/40' : 'text-emerald-100/50 ring-transparent'}`}>
                {t === 'create' ? 'Create new' : 'Link existing'}
              </button>
            ))}
          </div>
          <button onClick={onClose} className="ml-auto rounded p-1 text-emerald-100/60 hover:bg-white/5"><X className="h-4 w-4" /></button>
        </div>

        <div className="grid min-h-0 flex-1 gap-0 md:grid-cols-2">
          <div className="flex min-h-0 flex-col border-r border-emerald-300/10 p-4">
            <label className="font-mono text-[10.5px] font-bold uppercase tracking-widest text-emerald-200/60">1 · Booking</label>
            <div className="relative mt-1.5">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-emerald-200/50" />
              <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Ref, IS number, guest or agent"
                className="w-full rounded-[3px] bg-emerald-950/60 py-2 pl-8 pr-2 text-[12.5px] ring-1 ring-emerald-200/15 placeholder:text-emerald-200/40 focus:outline-none focus:ring-emerald-300/50" />
            </div>
            <div className="mt-2 min-h-[220px] flex-1 space-y-1 overflow-y-auto">
              {cands === null && <Loader2 className="mx-auto mt-6 h-4 w-4 animate-spin text-emerald-300" />}
              {cands?.length === 0 && <p className="p-3 text-center text-[12px] text-emerald-100/50">No upcoming booking found.</p>}
              {cands?.map(c => (
                <button key={c.bookingRef} disabled={c.hasGroup} onClick={() => setPick(c)}
                  className={`w-full rounded-[3px] px-2.5 py-2 text-left ring-1 transition disabled:opacity-40 ${pick?.bookingRef === c.bookingRef ? 'bg-emerald-500/20 ring-emerald-300/50' : 'bg-white/[0.03] ring-white/5 hover:bg-white/[0.07]'}`}>
                  <div className="flex items-center gap-1.5 text-[12.5px]">
                    <b className="text-white">{c.isNumber || c.bookingRef}</b>
                    <span>{countryFlag(c.country as OperationCountry | null)}</span>
                    <span className="ml-auto font-mono text-[10px] text-emerald-100/50">{shortDate(c.arrival)}–{shortDate(c.departure)}</span>
                  </div>
                  <div className="truncate text-[11.5px] text-emerald-100/60">{c.leadName ?? '—'}{c.hasGroup ? ' · already has a group' : ''}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
            {tab === 'create' ? (
              <div>
                <label className="font-mono text-[10.5px] font-bold uppercase tracking-widest text-emerald-200/60">2 · Group name</label>
                <input value={subject} onChange={e => setSubject(e.target.value.slice(0, 128))} disabled={!pick} placeholder="Pick a booking first"
                  className="mt-1.5 w-full rounded-[3px] bg-emerald-950/60 px-2.5 py-2 text-[12.5px] ring-1 ring-emerald-200/15 focus:outline-none focus:ring-emerald-300/50 disabled:opacity-50" />
                <label className="mt-2 flex items-center gap-2 text-[12px] text-emerald-100/70">
                  <input type="checkbox" checked={approval} onChange={e => setApproval(e.target.checked)} className="accent-emerald-500" />
                  Ask before people join (approval needed)
                </label>
              </div>
            ) : (
              <div>
                <label className="font-mono text-[10.5px] font-bold uppercase tracking-widest text-emerald-200/60">2 · DoubleTick group</label>
                <div className="mt-1.5 max-h-48 space-y-1 overflow-y-auto">
                  {remote === null && <Loader2 className="mx-auto mt-3 h-4 w-4 animate-spin text-emerald-300" />}
                  {remoteErr && <p className="text-[12px] text-rose-200">{remoteErr}</p>}
                  {remote?.length === 0 && !remoteErr && <p className="text-[12px] text-emerald-100/50">No groups on this number yet.</p>}
                  {remote?.map(g => (
                    <button key={g.groupId} disabled={Boolean(g.linkedTo)} onClick={() => setRemotePick(g.groupId)}
                      className={`w-full rounded-[3px] px-2.5 py-1.5 text-left text-[12px] ring-1 disabled:opacity-40 ${remotePick === g.groupId ? 'bg-emerald-500/20 ring-emerald-300/50' : 'bg-white/[0.03] ring-white/5 hover:bg-white/[0.07]'}`}>
                      <div className="flex items-center gap-1.5"><StatusDot status={g.status} /><b className="truncate text-white">{g.subject || g.groupId}</b><span className="ml-auto flex items-center gap-0.5 font-mono text-[10px] text-emerald-100/50"><Users className="h-3 w-3" />{g.participants}</span></div>
                      {g.linkedTo && <div className="text-[10.5px] text-emerald-100/50">Linked to {g.linkedTo}</div>}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="font-mono text-[10.5px] font-bold uppercase tracking-widest text-emerald-200/60">3 · What the group gets</label>
              <div className="mt-1.5 space-y-1.5">
                {STAGES.map(s => <StreamToggle key={s} stage={s} on={streams[s]} onChange={v => setStreams(x => ({ ...x, [s]: v }))} />)}
              </div>
            </div>
            <p className="text-[11px] text-emerald-100/45">
              Only messages the guest gets from now on are copied by themselves. Earlier ones can be posted with Catch-up, once each.
            </p>
            <div className="mt-auto flex justify-end gap-2 pt-2">
              <ChipButton tone="ghost" onClick={onClose}>Cancel</ChipButton>
              <ChipButton disabled={!pick || busy || (tab === 'create' ? !subject.trim() : !remotePick)} onClick={submit}>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{tab === 'create' ? 'Create group' : 'Link group'}
              </ChipButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

