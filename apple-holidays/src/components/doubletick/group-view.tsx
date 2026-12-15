'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, CheckCheck, Clock, Copy, FileText, History, Image as ImageIcon, Loader2, Pause, Pin, Play, QrCode, RefreshCw, RotateCcw,
  Send, Sparkles, Unlink, UserMinus, UserPlus, Users, X,
} from 'lucide-react'
import { toast } from 'sonner'
import QRCode from 'qrcode'
import {
  KIND_LABEL, QUICK_KINDS, STAGE_META, STAGES,
  type AiSummary, type CatchUpItem, type GroupDetail, type QuickKind, type Stage, type TimelineEntry,
} from '@/lib/doubletick/shared'
import { ChipButton, StatusDot, StreamToggle, TickMark, api, clock, errText, post, shortDate, timeAgo } from './client'

export function GroupView({ id, canAdmin, mirrorOn, onChanged, onUnlinked }: {
  id: string; canAdmin: boolean; mirrorOn: boolean; onChanged: () => void; onUnlinked: () => void
}) {
  const [g, setG] = useState<GroupDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const lastCount = useRef(0)

  const load = useCallback(async (fresh = false) => {
    const r = await api<GroupDetail>(`/api/doubletick/groups/${id}${fresh ? '?fresh=1' : ''}`)
    if (r.success && r.data) { setG(r.data); setErr(null) } else setErr(errText(r.error))
  }, [id])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { void load() }, g?.status === 'PENDING' ? 8000 : 30_000)
    return () => clearInterval(t)
  }, [load, g?.status])
  useEffect(() => {
    if (!g || g.timeline.length === lastCount.current) return
    lastCount.current = g.timeline.length
    requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight }))
  }, [g])

  async function patch(body: Record<string, unknown>, ok = 'Saved') {
    const r = await post(`/api/doubletick/groups/${id}`, body, 'PATCH')
    if (!r.success) return toast.error(errText(r.error))
    toast.success(ok)
    void load(); onChanged()
  }

  async function refresh() {
    setRefreshing(true)
    await load(true)
    setRefreshing(false)
  }

  if (err) return <div className="grid h-full place-items-center p-6 text-center text-[13px] text-rose-200">{err}</div>
  if (!g) return <div className="grid h-full place-items-center"><Loader2 className="h-6 w-6 animate-spin text-emerald-300" /></div>

  const copying = mirrorOn && !g.paused && g.status === 'SUCCESS'

  return (
    <div className="flex h-full min-h-0">
      {/* ── Centre: the group ── */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="border-b border-emerald-300/10 px-5 py-3">
          <div className="flex items-center gap-2">
            <StatusDot status={g.status} paused={g.paused} />
            <h2 className="truncate text-[15px] font-extrabold text-white">{g.subject}</h2>
            <span className="rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-200/70 ring-1 ring-emerald-200/20">{g.shownRef}</span>
            <div className="ml-auto flex items-center gap-1.5">
              <span className={`flex items-center gap-1 rounded-[3px] px-2 py-1 font-mono text-[10.5px] font-bold ring-1 ${copying ? 'text-emerald-300 ring-emerald-300/40' : 'text-amber-200 ring-amber-300/30'}`}>
                {copying ? <><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />AUTO-COPY LIVE</> : g.status !== 'SUCCESS' ? 'WAITING FOR WHATSAPP' : g.paused ? 'PAUSED' : 'MIRROR OFF'}
              </span>
              <ChipButton tone="ghost" onClick={() => patch({ paused: !g.paused }, g.paused ? 'Copying resumed — new messages only' : 'Paused')} title={g.paused ? 'Resume copying' : 'Stop copying into this group for now'}>
                {g.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}{g.paused ? 'Resume' : 'Pause'}
              </ChipButton>
              <button onClick={refresh} title="Refresh from DoubleTick" className="grid h-8 w-8 place-items-center rounded-[3px] text-emerald-100/60 ring-1 ring-emerald-200/15 hover:bg-white/5">
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
          <p className="mt-0.5 text-[11.5px] text-emerald-100/55">
            {g.leadName ?? 'Guest'} · {shortDate(g.arrival)} – {shortDate(g.departure)} · {g.participants} member{g.participants === 1 ? '' : 's'} ·
            {' '}{g.origin === 'linked' ? 'linked' : 'created'} by {g.createdByName ?? 'staff'} {timeAgo(g.createdAt)}
          </p>
          {g.status === 'FAILED' && <p className="mt-1.5 rounded bg-rose-500/10 px-2 py-1 text-[12px] text-rose-200">WhatsApp could not create this group. {g.lastError} Unlink it and try again.</p>}
          {g.status === 'PENDING' && <p className="mt-1.5 rounded bg-sky-400/10 px-2 py-1 text-[12px] text-sky-100">WhatsApp is still creating this group. This page checks every few seconds.</p>}
          <JourneyRail g={g} />
        </div>

        <div ref={scroller} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-[radial-gradient(circle_at_20%_0%,rgba(16,185,129,0.07),transparent_50%)] px-5 py-4">
          {g.timelineError && <p className="mx-auto max-w-md rounded bg-amber-400/10 px-2 py-1 text-center text-[11.5px] text-amber-100">Group chat not read: {g.timelineError}</p>}
          {!g.timeline.length && (
            <div className="mx-auto mt-10 max-w-sm text-center text-[12.5px] text-emerald-100/50">
              <TickMark className="mx-auto mb-2 h-7 w-10 text-emerald-400/50" />
              Nothing in this group yet. The guest&apos;s next automatic message will appear here — or post one now below.
            </div>
          )}
          {g.timeline.map(t => <Bubble key={t.id} t={t} groupId={id} onRetried={() => load()} />)}
        </div>

        <Composer id={id} disabled={g.status !== 'SUCCESS'} arrival={g.arrival} departure={g.departure} onSent={() => { void load(true); onChanged() }} />
      </section>

      {/* ── Right: the group's controls ── */}
      <aside className="w-[330px] shrink-0 space-y-3 overflow-y-auto border-l border-emerald-300/10 bg-[#05301f]/50 p-3">
        <InviteCard g={g} onSent={() => load()} />
        <Card title="Copied into this group" icon={TickMark}>
          <div className="space-y-1.5">
            {STAGES.map(s => <StreamToggle key={s} stage={s} on={g.streams[s]} onChange={v => patch({ streams: { [s]: v } })} />)}
          </div>
          <label className="mt-2 flex items-center gap-2 text-[12px] text-emerald-100/70">
            <input type="checkbox" checked={g.pinDaily} onChange={e => patch({ pinDaily: e.target.checked })} className="accent-emerald-500" />
            <Pin className="h-3.5 w-3.5" />Pin each day&apos;s plan for 24 h
          </label>
          <p className="mt-1.5 text-[10.5px] text-emerald-100/40">Copying from {clock(g.mirrorFrom)}. Driver, agent and staff-only messages are never copied.</p>
        </Card>
        <CatchUpCard g={g} onDone={() => { void load(true); onChanged() }} />
        <MembersCard g={g} canAdmin={canAdmin} onChanged={() => load(true)} />
        <SummaryCard id={id} disabled={g.status !== 'SUCCESS'} />
        {canAdmin && (
          <ChipButton tone="danger" className="w-full" onClick={async () => {
            if (!window.confirm(`Unlink "${g.subject}" from ${g.shownRef}?\n\nCopying stops. The WhatsApp group itself and its members stay as they are.`)) return
            const r = await api(`/api/doubletick/groups/${id}`, { method: 'DELETE' })
            if (!r.success) return toast.error(errText(r.error))
            toast.success('Unlinked'); onUnlinked()
          }}>
            <Unlink className="h-3.5 w-3.5" />Unlink from booking
          </ChipButton>
        )}
      </aside>
    </div>
  )
}

// ── Journey rail ─────────────────────────────────────────────────────────────

function JourneyRail({ g }: { g: GroupDetail }) {
  const stages: { s: Stage; active: boolean }[] = [
    { s: 'pre', active: g.tripStage === 'upcoming' },
    { s: 'on', active: g.tripStage === 'in-trip' },
    { s: 'post', active: g.tripStage === 'finished' },
  ]
  return (
    <div className="mt-3 flex items-stretch gap-1.5">
      {stages.map(({ s, active }, i) => (
        <div key={s} className={`relative flex flex-1 items-center gap-2 overflow-hidden rounded-[3px] px-2.5 py-1.5 ring-1 ${active ? 'bg-emerald-500/15 ring-emerald-300/40' : 'bg-white/[0.03] ring-white/5'} ${g.streams[s] ? '' : 'opacity-45'}`}>
          <span className={`h-2 w-2 rounded-full ${STAGE_META[s].dot} ${active ? 'animate-pulse' : ''}`} />
          <div className="min-w-0">
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-widest text-emerald-100/60">{String(i + 1).padStart(2, '0')} · {STAGE_META[s].label}</div>
            <div className="text-[12.5px] font-extrabold text-white">{g.coverage[s]} <span className="text-[10.5px] font-normal text-emerald-100/50">posted{!g.streams[s] ? ' · off' : ''}</span></div>
          </div>
          {active && <span className="ml-auto font-mono text-[9px] font-bold uppercase text-emerald-300">now</span>}
        </div>
      ))}
      <div className="flex items-center gap-2 rounded-[3px] bg-white/[0.03] px-2.5 py-1.5 ring-1 ring-white/5">
        <div>
          <div className="font-mono text-[9.5px] font-bold uppercase tracking-widest text-emerald-100/60">Chat · Desk</div>
          <div className="text-[12.5px] font-extrabold text-white">{g.coverage.chat + g.coverage.desk}</div>
        </div>
      </div>
    </div>
  )
}

// ── Timeline bubble ──────────────────────────────────────────────────────────

function Bubble({ t, groupId, onRetried }: { t: TimelineEntry; groupId: string; onRetried: () => void }) {
  const [busy, setBusy] = useState(false)
  const ops = t.side === 'ops'
  const meta = t.stage ? STAGE_META[t.stage] : null
  const kind = t.kind ? KIND_LABEL[t.kind] : null
  const failed = t.status === 'failed' || t.status === 'retry'
  const isDoc = t.mediaUrl && t.mediaType !== 'image' && t.mediaType !== 'IMAGE'

  async function retry() {
    setBusy(true)
    const r = await post(`/api/doubletick/groups/${groupId}/action`, { action: 'retry', sendId: t.id })
    setBusy(false)
    if (!r.success) return toast.error(errText(r.error))
    toast.success('Sent again'); onRetried()
  }

  return (
    <div className={`flex ${ops ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[78%] rounded-lg px-3 py-2 shadow-sm ring-1 ${ops ? 'rounded-tr-sm bg-[#0d5a3c] ring-emerald-300/15' : 'rounded-tl-sm bg-white text-slate-800 ring-black/5'} ${failed ? 'ring-rose-400/60' : ''}`}>
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          {meta && <span className={`rounded px-1 font-mono text-[9px] font-bold ring-1 ${meta.tone}`}>{meta.short}</span>}
          {kind && <span className={`text-[11px] font-bold ${ops ? 'text-emerald-100' : 'text-slate-600'}`}>{kind.emoji} {kind.label}</span>}
          {!kind && t.senderName && <span className={`text-[11px] font-bold ${ops ? 'text-emerald-100' : 'text-emerald-700'}`}>{t.senderName}</span>}
          {t.pinned && <Pin className="h-3 w-3 text-amber-300" />}
          {t.trigger === 'catchup' && <span className="font-mono text-[9px] text-emerald-200/60">CATCH-UP</span>}
        </div>
        {t.mediaUrl && (
          <a href={t.mediaUrl} target="_blank" rel="noreferrer" className={`mb-1 flex items-center gap-2 rounded px-2 py-1.5 text-[12px] ${ops ? 'bg-black/20 text-emerald-50' : 'bg-slate-100 text-slate-700'}`}>
            {isDoc ? <FileText className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
            <span className="truncate">{decodeURIComponent(t.mediaUrl.split('?')[0].split('/').pop() ?? 'file')}</span>
          </a>
        )}
        {t.body && <p className={`whitespace-pre-wrap break-words text-[12.5px] leading-snug ${ops ? 'text-white' : ''}`}>{t.body.length > 1400 ? `${t.body.slice(0, 1400)}…` : t.body}</p>}
        <div className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${ops ? 'text-emerald-100/55' : 'text-slate-400'}`}>
          {ops && t.senderName && kind && <span>{t.senderName} ·</span>}
          <span>{clock(t.at)}</span>
          {ops && (t.status === 'sent' ? <CheckCheck className="h-3.5 w-3.5 text-sky-300" /> : t.status === 'sending' ? <Clock className="h-3 w-3" /> : failed ? <X className="h-3.5 w-3.5 text-rose-300" /> : <Check className="h-3 w-3" />)}
        </div>
        {failed && (
          <div className="mt-1 flex items-start gap-2 rounded bg-rose-500/15 px-2 py-1 text-[11px] text-rose-100">
            <span className="flex-1">{t.status === 'retry' ? 'DoubleTick was busy — retrying by itself. ' : ''}{t.detail}</span>
            <button onClick={retry} disabled={busy} className="flex items-center gap-1 font-bold underline">{busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}Retry</button>
          </div>
        )}
        {!failed && t.detail && ops && t.status === 'sent' && t.detail.startsWith('Sent;') && <p className="mt-1 text-[10.5px] text-amber-200/80">{t.detail}</p>}
      </div>
    </div>
  )
}

// ── Composer ─────────────────────────────────────────────────────────────────

function Composer({ id, disabled, arrival, departure, onSent }: { id: string; disabled: boolean; arrival: string | null; departure: string | null; onSent: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [day, setDay] = useState('')

  async function send(body: Record<string, unknown>, key: string) {
    setBusy(key)
    const r = await post(`/api/doubletick/groups/${id}/action`, { action: 'send', ...body })
    setBusy(null)
    if (!r.success) return toast.error(errText(r.error))
    toast.success('Posted to the group')
    if (key === 'text') setText('')
    onSent()
  }

  async function quick(kind: QuickKind) {
    const label = QUICK_KINDS.find(q => q.kind === kind)?.label
    if (!window.confirm(`Post the ${label}${kind === 'daily' && day ? ` for ${shortDate(day)}` : ''} into the group now?`)) return
    void send({ quick: kind, date: kind === 'daily' ? day || undefined : undefined }, kind)
  }

  return (
    <div className="border-t border-emerald-300/10 bg-[#05301f]/70 px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-200/50">Quick post</span>
        {QUICK_KINDS.map(q => (
          <button key={q.kind} disabled={disabled || Boolean(busy)} onClick={() => quick(q.kind)}
            className="flex items-center gap-1 rounded-full bg-white/[0.05] px-2.5 py-1 text-[11.5px] font-semibold text-emerald-50 ring-1 ring-emerald-200/15 transition hover:bg-emerald-500/20 disabled:opacity-40">
            {busy === q.kind ? <Loader2 className="h-3 w-3 animate-spin" /> : <span>{q.emoji}</span>}{q.label}
          </button>
        ))}
        <input type="date" value={day} min={arrival ?? undefined} max={departure ?? undefined} onChange={e => setDay(e.target.value)} title="Day for the Day's plan (default: today, or arrival day)"
          className="rounded-full bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] text-emerald-50 ring-1 ring-emerald-200/15 [color-scheme:dark]" />
      </div>
      <div className="flex items-end gap-2">
        <textarea
          value={text} onChange={e => setText(e.target.value)} disabled={disabled} rows={2} maxLength={4096}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) void send({ text }, 'text') }}
          placeholder={disabled ? 'The group is not live on WhatsApp yet' : 'Write to the whole group…  (Ctrl+Enter to send)'}
          className="min-h-[44px] flex-1 resize-none rounded-md bg-emerald-950/60 px-3 py-2 text-[12.5px] text-emerald-50 ring-1 ring-emerald-200/15 placeholder:text-emerald-200/35 focus:outline-none focus:ring-emerald-300/50 disabled:opacity-50"
        />
        <ChipButton disabled={disabled || !text.trim() || Boolean(busy)} onClick={() => send({ text }, 'text')}>
          {busy === 'text' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Send
        </ChipButton>
      </div>
    </div>
  )
}

// ── Side cards ───────────────────────────────────────────────────────────────

function Card({ title, icon: Icon, children, right }: { title: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="rounded-md bg-white/[0.03] p-3 ring-1 ring-emerald-200/10">
      <div className="mb-2 flex items-center gap-1.5">
        <Icon className="h-3.5 w-4 text-emerald-300" />
        <h4 className="font-mono text-[10.5px] font-bold uppercase tracking-widest text-emerald-100/70">{title}</h4>
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </div>
  )
}

function InviteCard({ g, onSent }: { g: GroupDetail; onSent: () => void }) {
  const [qr, setQr] = useState<string | null>(null)
  const [showQr, setShowQr] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    if (!g.inviteLink || !showQr) return
    void QRCode.toDataURL(g.inviteLink, { margin: 1, width: 220, color: { dark: '#04261a', light: '#ffffff' } }).then(setQr).catch(() => setQr(null))
  }, [g.inviteLink, showQr])

  async function invite(phone: string, who: string) {
    if (!window.confirm(`Send the group invite link to the ${who} (${phone}) on WhatsApp?`)) return
    setBusy(phone)
    const r = await post(`/api/doubletick/groups/${g.id}/action`, { action: 'invite', phone })
    setBusy(null)
    if (!r.success) return toast.error(errText(r.error))
    toast.success('Invite sent'); onSent()
  }

  return (
    <Card title="Invite the party" icon={UserPlus}>
      {g.inviteLink ? (
        <>
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded-[3px] bg-emerald-950/60 px-2 py-1.5 font-mono text-[11px] text-emerald-100 ring-1 ring-emerald-200/10">{g.inviteLink}</code>
            <button title="Copy link" onClick={() => { void navigator.clipboard.writeText(g.inviteLink!); toast.success('Invite link copied') }} className="grid h-7 w-7 place-items-center rounded-[3px] ring-1 ring-emerald-200/15 hover:bg-white/5"><Copy className="h-3.5 w-3.5" /></button>
            <button title="QR code" onClick={() => setShowQr(v => !v)} className={`grid h-7 w-7 place-items-center rounded-[3px] ring-1 ring-emerald-200/15 hover:bg-white/5 ${showQr ? 'bg-white/10' : ''}`}><QrCode className="h-3.5 w-3.5" /></button>
          </div>
          {showQr && qr && <img src={qr} alt="Scan to join the group" className="mx-auto mt-2 w-44 rounded-md" />}
          <div className="mt-2 space-y-1">
            {g.targets.length === 0 && <p className="text-[11.5px] text-emerald-100/50">No WhatsApp number on the booking.</p>}
            {g.targets.map(t => (
              <div key={`${t.who}${t.phone}`} className="flex items-center gap-2 rounded-[3px] bg-white/[0.03] px-2 py-1.5 text-[12px]">
                <span className={`rounded px-1 font-mono text-[9px] font-bold uppercase ${t.who === 'guest' ? 'bg-emerald-400/20 text-emerald-200' : 'bg-sky-400/20 text-sky-200'}`}>{t.who}</span>
                <span className="font-mono text-emerald-50">{t.phone}</span>
                <button disabled={Boolean(busy)} onClick={() => invite(t.phone, t.who)} className="ml-auto flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200 disabled:opacity-40">
                  {busy === t.phone ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}Send link
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="text-[12px] text-emerald-100/55">{g.status === 'SUCCESS' ? 'DoubleTick has not shared an invite link yet. Press refresh.' : 'The invite link appears as soon as WhatsApp has made the group.'}</p>
      )}
    </Card>
  )
}

function CatchUpCard({ g, onDone }: { g: GroupDetail; onDone: () => void }) {
  const defaultSince = useMemo(() => {
    const d = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10)
    return d
  }, [])
  const [since, setSince] = useState(defaultSince)
  const [items, setItems] = useState<CatchUpItem[] | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null)

  async function preview() {
    setBusy('preview')
    const r = await post<CatchUpItem[]>(`/api/doubletick/groups/${g.id}/action`, { action: 'preview', since })
    setBusy(null)
    if (!r.success || !r.data) return toast.error(errText(r.error))
    setItems(r.data); setPick(new Set(r.data.map(i => i.sourceId)))
  }

  async function send() {
    if (!pick.size || !window.confirm(`Post ${pick.size} earlier message${pick.size === 1 ? '' : 's'} into the group, oldest first? Each is posted once only.`)) return
    setBusy('send')
    const r = await post<{ sent: number; failed: number }>(`/api/doubletick/groups/${g.id}/action`, { action: 'catchup', since, ids: Array.from(pick) })
    setBusy(null)
    if (!r.success || !r.data) return toast.error(errText(r.error))
    toast.success(`${r.data.sent} posted${r.data.failed ? `, ${r.data.failed} failed` : ''}`)
    setItems(null); onDone()
  }

  return (
    <Card title="Catch up" icon={History}>
      <p className="mb-2 text-[11.5px] text-emerald-100/55">Post what the guest already got before this group existed — once each, never twice.</p>
      <div className="flex items-center gap-1.5">
        <input type="date" value={since} max={new Date().toISOString().slice(0, 10)} onChange={e => { setSince(e.target.value); setItems(null) }}
          className="flex-1 rounded-[3px] bg-emerald-950/60 px-2 py-1 font-mono text-[11.5px] text-emerald-50 ring-1 ring-emerald-200/15 [color-scheme:dark]" />
        <ChipButton tone="ghost" disabled={g.status !== 'SUCCESS' || Boolean(busy)} onClick={preview}>{busy === 'preview' && <Loader2 className="h-3 w-3 animate-spin" />}Preview</ChipButton>
      </div>
      {items && (
        <div className="mt-2">
          {!items.length && <p className="text-[11.5px] text-emerald-100/50">Nothing new to post from that date.</p>}
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {items.map(i => (
              <label key={i.sourceId} className="flex cursor-pointer items-start gap-2 rounded-[3px] bg-white/[0.03] px-2 py-1.5 text-[11.5px]">
                <input type="checkbox" checked={pick.has(i.sourceId)} className="mt-0.5 accent-emerald-500"
                  onChange={e => setPick(p => { const n = new Set(p); if (e.target.checked) n.add(i.sourceId); else n.delete(i.sourceId); return n })} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1">
                    <span className={`rounded px-1 font-mono text-[9px] font-bold ring-1 ${STAGE_META[i.stage].tone}`}>{STAGE_META[i.stage].short}</span>
                    <b className="text-white">{KIND_LABEL[i.kind]?.emoji} {KIND_LABEL[i.kind]?.label ?? i.kind}</b>
                    {i.hasMedia && <FileText className="h-3 w-3 text-emerald-300" />}
                    <span className="ml-auto shrink-0 font-mono text-[9.5px] text-emerald-100/45">{clock(i.at)}</span>
                  </span>
                  <span className="line-clamp-2 text-emerald-100/55">{i.preview}</span>
                </span>
              </label>
            ))}
          </div>
          {items.length > 0 && (
            <ChipButton className="mt-2 w-full" disabled={!pick.size || Boolean(busy)} onClick={send}>
              {busy === 'send' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Post {pick.size} to the group
            </ChipButton>
          )}
        </div>
      )}
    </Card>
  )
}

function MembersCard({ g, canAdmin, onChanged }: { g: GroupDetail; canAdmin: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const members = (g.participantList ?? []).filter(p => !p.leftAt)
  const gone = (g.participantList ?? []).filter(p => p.leftAt)

  async function remove(phone: string) {
    if (!window.confirm(`Remove ${phone} from the WhatsApp group?`)) return
    setBusy(phone)
    const r = await post(`/api/doubletick/groups/${g.id}/action`, { action: 'remove', phone })
    setBusy(null)
    if (!r.success) return toast.error(errText(r.error))
    toast.success('Removed'); onChanged()
  }

  return (
    <Card title="Members" icon={Users} right={<span className="font-mono text-[10.5px] text-emerald-100/50">{members.length}</span>}>
      {g.participantError && <p className="text-[11.5px] text-amber-200">{g.participantError}</p>}
      {g.participantList === null && !g.participantError && <p className="text-[11.5px] text-emerald-100/50">Members show once the group is live.</p>}
      {g.participantList && !members.length && <p className="text-[11.5px] text-emerald-100/50">Nobody has joined yet. Send the invite link above.</p>}
      <div className="space-y-1">
        {members.map(p => (
          <div key={p.phone} className="flex items-center gap-2 rounded-[3px] bg-white/[0.03] px-2 py-1.5 text-[12px]">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-500/25 text-[10px] font-bold text-emerald-100">{(p.name ?? p.phone).replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-white">{p.name ?? p.phone}</span>
              {p.name && <span className="block font-mono text-[10px] text-emerald-100/45">{p.phone}</span>}
            </span>
            {canAdmin && (
              <button title="Remove from group" disabled={Boolean(busy)} onClick={() => remove(p.phone)} className="text-rose-300/70 hover:text-rose-200 disabled:opacity-40">
                {busy === p.phone ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserMinus className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
        ))}
      </div>
      {gone.length > 0 && <p className="mt-1.5 text-[10.5px] text-emerald-100/40">{gone.length} left or removed</p>}
    </Card>
  )
}

function SummaryCard({ id, disabled }: { id: string; disabled: boolean }) {
  const [days, setDays] = useState(3)
  const [busy, setBusy] = useState(false)
  const [sum, setSum] = useState<AiSummary | null>(null)

  async function run() {
    setBusy(true)
    const r = await post<AiSummary>(`/api/doubletick/groups/${id}/action`, { action: 'summary', days })
    setBusy(false)
    if (!r.success || !r.data) return toast.error(errText(r.error))
    setSum(r.data)
  }

  return (
    <Card title="AI summary" icon={Sparkles}>
      <div className="flex items-center gap-1.5">
        <select value={days} onChange={e => setDays(Number(e.target.value))} className="flex-1 rounded-[3px] bg-emerald-950/60 px-2 py-1 text-[11.5px] text-emerald-50 ring-1 ring-emerald-200/15">
          {[1, 3, 7].map(d => <option key={d} value={d}>Last {d} day{d === 1 ? '' : 's'}</option>)}
        </select>
        <ChipButton tone="ghost" disabled={disabled || busy} onClick={run}>{busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}Summarise</ChipButton>
      </div>
      {sum && (
        <div className="mt-2 space-y-1.5">
          {!sum.topics.length && <p className="text-[11.5px] text-emerald-100/50">Nothing to summarise in that range.</p>}
          {sum.topics.map((t, i) => (
            <div key={i} className="rounded-[3px] bg-white/[0.03] px-2 py-1.5">
              <div className="text-[12px] font-bold text-white">{t.title}</div>
              <div className="text-[11.5px] text-emerald-100/60">{t.description}</div>
            </div>
          ))}
          <p className="text-[10px] text-emerald-100/40">{sum.messages} messages · by DoubleTick AI (uses its AI credits)</p>
        </div>
      )}
    </Card>
  )
}

