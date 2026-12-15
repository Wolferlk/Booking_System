'use client'

/**
 * One booking on the Reconfirmation desk: the journey (D-7 → AI tries → final
 * agenda → reconfirmed), readiness, every AI try, what the fallback reached,
 * the full event log — and every action, each one previewed before it reaches
 * a real customer.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  AlertTriangle, Ban, Bot, CalendarCheck, Check, CheckCircle2, ChevronRight, Clock, Download, ExternalLink,
  FileText, FlaskConical, Loader2, Mail, MailCheck, MessageCircle, Pause, Phone, PhoneCall, Play, RefreshCw, RotateCcw,
  Send, ShieldCheck, StickyNote, Wrench, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountryFlag } from '@/components/ui/country-flag'
import {
  ATTEMPT_META, MANUAL_METHODS, METHOD_META, REASON_META, countedTries,
  type BoardRow, type CaseEvent, type DoneMethod, type ReconfirmCase,
} from '@/lib/reconfirmation/types'
import { AttemptDots, DPill, MethodPill, Pill, StagePill, ago, api, fmtDateTime, fmtDay } from './ui'
import { AgendaBuilder, AttentionCard, ContactBook, FixWalkBar, ReachMeter, useAgendaBuilder, type FieldKey, type FocusReq } from './fix-panels'

export interface FixWalk {
  index: number
  total: number
  fixed: number
  onPrev: () => void
  onNext: () => void
  onExit: () => void
}

interface Props {
  row: BoardRow
  canManage: boolean
  onClose: () => void
  onChanged: () => void
  /** Set while walking the Fix-it queue. */
  walk?: FixWalk | null
}

const EVENT_ICON: Record<CaseEvent['kind'], React.ComponentType<{ className?: string }>> = {
  open: CalendarCheck, call: PhoneCall, result: Bot, fallback: Send, done: CheckCircle2, note: StickyNote,
  pause: Pause, resume: Play, exclude: Ban, include: Play, reset: RotateCcw, error: AlertTriangle, test: FlaskConical,
  fix: Wrench, attention: AlertTriangle,
}
const EVENT_TONE: Partial<Record<CaseEvent['kind'], string>> = {
  done: 'bg-emerald-500 text-white', error: 'bg-rose-500 text-white', fallback: 'bg-amber-500 text-white',
  call: 'bg-violet-500 text-white', result: 'bg-violet-100 text-violet-700', test: 'bg-sky-100 text-sky-700',
  fix: 'bg-teal-500 text-white', attention: 'bg-rose-100 text-rose-700',
}

export default function CaseDrawer({ row, canManage, onClose, onChanged, walk }: Props) {
  const [kase, setKase] = useState<ReconfirmCase | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [compose, setCompose] = useState(false)
  const [markOpen, setMarkOpen] = useState(false)
  const [testOpen, setTestOpen] = useState(false)
  const [note, setNote] = useState('')
  const [focus, setFocus] = useState<FocusReq>(null)
  /** True once an action here returned the case — then it is newer than the board row. */
  const [fresh, setFresh] = useState(false)
  const focusField = (key: FieldKey) => setFocus(f => ({ key, n: (f?.n ?? 0) + 1 }))

  const load = useCallback(async () => {
    try {
      const { data } = await api<{ case: ReconfirmCase | null }>(`/api/reconfirmation/${encodeURIComponent(row.ref)}`)
      setKase(data.case)
    } catch { /* board data still shows */ }
  }, [row.ref])
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !compose && !markOpen && !testOpen) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, compose, markOpen, testOpen])

  const act = async (action: string, extra: Record<string, unknown> = {}, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return false
    setBusy(action)
    try {
      const { data, message } = await api<{ case: ReconfirmCase }>(`/api/reconfirmation/${encodeURIComponent(row.ref)}`, 'POST', { action, ...extra })
      setKase(data.case)
      if (data.case) setFresh(true)
      toast.success(message || 'Done')
      onChanged()
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed')
      void load()
      return false
    } finally {
      setBusy(null)
    }
  }

  /** After a contact / agenda fix: log it and move the case in / out of Needs attention. */
  const recheck = (text: string) => { void act('recheck', { text }) }
  const gen = useAgendaBuilder(row, items => recheck(`Agenda generated with AI — ${items} items`))

  // The board derives Needs attention before the engine's tick catches up — show the same.
  const stage = fresh && kase ? kase.stage : row.stage === 'FAILED' ? 'FAILED' : (kase?.stage ?? row.stage)
  const attempts = kase?.attempts ?? row.attempts
  const fallback = kase?.fallback ?? row.fallback
  const done = kase?.done ?? row.done
  const confirmMail = kase ? (kase.confirmMail ?? null) : row.confirmMail
  const byCall = done?.method === 'AI_CALL'
  const events = useMemo(() => [...(kase?.events ?? [])].reverse(), [kase])
  const ringing = attempts.some(a => a.result === 'ringing')
  const reached = !!fallback && ((!!fallback.email?.ok && fallback.email.reachedClient) || fallback.whatsapp.some(w => w.ok))

  // ── journey ──
  const steps = [
    { key: 'open', label: 'Desk opened', done: !!kase || ['QUEUED', 'CALLING', 'FALLBACK_PENDING', 'DONE', 'FAILED'].includes(stage) },
    ...Array.from({ length: row.maxAttempts }).map((_, i) => ({
      key: `try${i}`, label: `AI try ${i + 1}`,
      done: !!attempts[i],
      tone: attempts[i] ? ATTEMPT_META[attempts[i].result].dot : undefined,
    })),
    { key: 'fallback', label: byCall ? 'Final agenda — not needed' : fallback && !reached ? 'Final agenda — reached nobody' : 'Final agenda', done: reached, skipped: byCall, tone: fallback && !reached ? 'bg-rose-500' : undefined },
    { key: 'done', label: 'Reconfirmed', done: stage === 'DONE' },
    ...(byCall ? [{ key: 'mail', label: confirmMail?.skipped ? 'Transcript email — no email' : 'Transcript email', done: !!confirmMail?.ok, skipped: !!confirmMail?.skipped }] : []),
  ]

  const r = row.ready
  const readiness: { ok: boolean | null; icon: React.ComponentType<{ className?: string }>; label: string; value: string }[] = [
    { ok: !!r.phone, icon: Phone, label: 'Call number', value: r.phone ? `+${r.phone}` : 'No WhatsApp with country code' },
    { ok: r.callsOn && (r.teStatus === 'active' || r.teStatus == null), icon: Bot, label: 'AI calls', value: !r.callsOn ? 'Switched OFF on the booking' : r.teStatus ? `Service ${r.teStatus}` : 'Registers on first call' },
    { ok: r.approval === 'approved' ? true : r.approval === 'pending' ? null : false, icon: ShieldCheck, label: 'Call permission', value: r.approval === 'approved' ? 'Guest allowed WhatsApp calls' : r.approval === 'pending' ? 'Allow request sent — not tapped yet' : 'Not requested yet (sent on first try)' },
  ]

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-[720px] flex-col overflow-hidden bg-slate-50 shadow-2xl animate-in slide-in-from-right duration-200">
        {/* ── header ── */}
        <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-indigo-950 to-violet-900 px-5 pb-4 pt-4 text-white">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-violet-500/20 blur-3xl" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-white/60">
                <CountryFlag country={row.country} className="h-3 w-4 rounded-[2px]" />
                <span className="font-mono">{row.ref}</span>
                {row.isNumber && <span className="font-mono">· {row.isNumber}</span>}
                <span>· {row.channel}</span>
              </div>
              <h2 className="mt-1 truncate text-xl font-extrabold tracking-tight">{row.guest}</h2>
              <p className="mt-0.5 text-sm text-white/70">
                {fmtDay(row.arrival)} → {fmtDay(row.departure)} · {row.pax}{row.agent ? ` · ${row.agent}` : ''}
              </p>
            </div>
            <button onClick={onClose} className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <DPill d={row.dMinus} open={stage !== 'DONE'} />
            <StagePill stage={stage} />
            {done && <MethodPill method={done.method} />}
            {kase?.reason && stage !== 'DONE' && <Pill className="border-amber-300/40 bg-amber-400/15 text-amber-100">{REASON_META[kase.reason]}</Pill>}
          </div>

          {/* journey stepper */}
          <ol className="mt-4 flex items-center gap-1 overflow-x-auto pb-1">
            {steps.map((s, i) => (
              <li key={s.key} className="flex items-center gap-1">
                <span className={cn(
                  'flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold',
                  s.done ? 'bg-white text-slate-900' : 'skipped' in s && s.skipped ? 'bg-white/5 text-white/30 line-through' : 'bg-white/10 text-white/60',
                )}>
                  {'tone' in s && s.tone ? <span className={cn('h-2 w-2 rounded-full', s.tone)} /> : s.done ? <Check className="h-3 w-3 text-emerald-600" /> : <span className="h-2 w-2 rounded-full border border-white/40" />}
                  {s.label}
                </span>
                {i < steps.length - 1 && <ChevronRight className="h-3 w-3 shrink-0 text-white/30" />}
              </li>
            ))}
          </ol>
          <ReachMeter row={row} />
        </div>

        {/* ── action bar ── */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-5 py-3">
          <button disabled={!!busy || ringing || stage === 'DONE' || stage === 'EXCLUDED'}
            onClick={() => act('call', {}, `Ring ${row.guest} now with the AI reconfirmation call?\n\nThis is try ${countedTries(attempts) + 1}${countedTries(attempts) >= row.maxAttempts ? ` (over the ${row.maxAttempts}-try limit)` : ` of ${row.maxAttempts}`}.`)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-40">
            {busy === 'call' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneCall className="h-4 w-4" />} AI call now
          </button>
          <button disabled={!!busy || stage === 'DONE'} onClick={() => setCompose(true)} title="Only for tours the AI calls could not reconfirm"
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-40">
            <Send className="h-4 w-4" /> Send final agenda
          </button>
          <button disabled={!!busy} onClick={() => setMarkOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40">
            <CheckCircle2 className="h-4 w-4" /> Mark reconfirmed
          </button>
          <a href={`/api/reconfirmation/${encodeURIComponent(row.ref)}/preview?pdf=1`} target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
            <Download className="h-4 w-4" /> Agenda PDF
          </a>
          <a href={`/dashboard/ai-mails?q=${encodeURIComponent(row.ref)}`} target="_blank" rel="noreferrer"
            title="Every email on this booking — the final agenda, call-confirmation mail and any replies — as threads on AI Mails"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
            <Mail className="h-4 w-4" /> Email threads
          </a>
          <div className="ml-auto flex items-center gap-1">
            <IconBtn title="Read results from the call server" onClick={() => act('refresh')} busy={busy === 'refresh'} icon={RefreshCw} />
            <IconBtn title="Send a test copy to me" onClick={() => setTestOpen(true)} icon={FlaskConical} />
            {stage === 'PAUSED'
              ? <IconBtn title="Resume automation" onClick={() => act('resume')} busy={busy === 'resume'} icon={Play} />
              : <IconBtn title="Pause automation for this booking" onClick={() => act('pause')} busy={busy === 'pause'} icon={Pause} disabled={stage === 'DONE'} />}
            {canManage && (stage === 'EXCLUDED'
              ? <IconBtn title="Put back on the desk" onClick={() => act('include')} icon={Play} />
              : <IconBtn title="Exclude from the desk" onClick={() => { const n = window.prompt('Why exclude this booking? (optional)'); if (n !== null) void act('exclude', { note: n }) }} icon={Ban} />)}
            {canManage && <IconBtn title="Reset — start the AI tries again" onClick={() => act('reset', {}, 'Reset this case? The AI tries start again from 0.')} icon={RotateCcw} />}
          </div>
        </div>

        {/* ── body ── */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {done && (
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 p-4">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
              <div className="min-w-0">
                <p className="font-bold text-emerald-800">{METHOD_META[done.method].label}</p>
                <p className="text-xs text-emerald-700/80">{fmtDateTime(done.at)} · by {done.by}{done.note ? ` · ${done.note}` : ''}</p>
                {done.summary && <p className="mt-2 text-sm text-slate-700">{done.summary}</p>}
                {done.outcome && done.outcome !== 'answered' && <Pill className="mt-2 border-emerald-200 bg-white text-emerald-700">Call outcome: {done.outcome}</Pill>}
                {byCall && (
                  <div className="mt-3 rounded-lg border border-emerald-200 bg-white/70 p-2.5 text-xs text-slate-600">
                    <p className="flex items-center gap-1.5 font-semibold text-slate-700"><MailCheck className="h-3.5 w-3.5 text-emerald-600" /> No final agenda — the call reconfirmed the tour.</p>
                    <p className="mt-1">
                      {confirmMail?.ok ? <>Transcript email sent to <b>{confirmMail.to}</b>{confirmMail.cc.length ? ` (cc ${confirmMail.cc.join(', ')})` : ''} · {fmtDateTime(confirmMail.at)}{confirmMail.transcriptLines ? ` · ${confirmMail.transcriptLines} transcript lines` : ' · no transcript stored'}</>
                        : confirmMail?.skipped ? <>Transcript email not sent: {confirmMail.skipped}</>
                        : confirmMail?.error ? <span className="text-rose-600">Transcript email failed ({confirmMail.tries}×): {confirmMail.error}</span>
                        : row.contacts.emailTo ? <>The &quot;tour reconfirmed&quot; email with the call transcript goes to <b>{row.contacts.emailTo}</b> automatically (Automatic on), or send it now.</>
                        : <>No guest / agent email — nothing to send, and nothing missing.</>}
                    </p>
                    {row.contacts.emailTo && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button disabled={!!busy}
                          onClick={() => act('send_confirm_mail', {}, `Email the "tour reconfirmed" note with the call transcript to ${row.contacts.emailTo}?${confirmMail?.ok ? ' It was already sent once — this sends it again.' : ''}`)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-40">
                          {busy === 'send_confirm_mail' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mail className="h-3 w-3" />} {confirmMail?.ok ? 'Send again' : 'Send transcript email now'}
                        </button>
                        <button disabled={!!busy}
                          onClick={() => { const e = window.prompt('Send a TEST copy of the transcript email to (your email):'); if (e?.trim()) void act('send_confirm_mail', { testEmail: e.trim() }) }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                          <FlaskConical className="h-3 w-3" /> Test copy to me
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <AttentionCard row={row} stage={stage} onFocus={focusField} onGenerate={() => void gen.start()} onCompose={() => setCompose(true)} generating={gen.state === 'running'} />

          <AgendaBuilder row={row} gen={gen} />

          <ContactBook row={row} focus={focus} onSaved={recheck} />

          {/* readiness */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">AI call readiness</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {readiness.map(x => (
                <div key={x.label} className="flex items-start gap-2.5 rounded-lg bg-slate-50 px-3 py-2">
                  <span className={cn('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md',
                    x.ok === true ? 'bg-emerald-100 text-emerald-700' : x.ok === null ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700')}>
                    <x.icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{x.label}</p>
                    <p className="truncate text-sm text-slate-700" title={x.value}>{x.value}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* AI tries */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">AI reconfirmation calls</h3>
              <AttemptDots attempts={attempts} max={row.maxAttempts} />
            </div>
            {attempts.length === 0 ? (
              <p className="text-sm text-slate-500">
                No try yet.{' '}
                {stage === 'NOT_DUE' ? `Opens automatically at D-7.` : kase?.nextAttemptAt ? `Next try ${ago(kase.nextAttemptAt)}.` : 'The first try goes at the next call-window slot (automatic mode), or press AI call now.'}
              </p>
            ) : (
              <ul className="space-y-2">
                {attempts.map(a => (
                  <li key={`${a.scheduleId}-${a.n}`} className="flex items-center gap-3 rounded-lg border border-slate-100 px-3 py-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">{a.n}</span>
                    <span className={cn('h-2.5 w-2.5 rounded-full', ATTEMPT_META[a.result].dot)} />
                    <span className="text-sm font-semibold text-slate-700">{ATTEMPT_META[a.result].label}</span>
                    {a.detail && <span className="truncate text-xs text-slate-400">{a.detail}</span>}
                    <span className="ml-auto whitespace-nowrap text-xs text-slate-400">{fmtDateTime(a.at)}</span>
                  </li>
                ))}
              </ul>
            )}
            {kase?.nextAttemptAt && stage === 'CALLING' && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-violet-700"><Clock className="h-3.5 w-3.5" /> Next try {ago(kase.nextAttemptAt)} (inside the guest&apos;s call window)</p>
            )}
            {row.aiCapture && (
              <div className="mt-3 rounded-lg bg-violet-50 p-3 text-sm text-violet-900">
                <p className="text-[11px] font-bold uppercase tracking-wide text-violet-500">Latest AI call capture · {fmtDateTime(row.aiCapture.at)}</p>
                <p className="mt-1">{row.aiCapture.summary || `Outcome: ${row.aiCapture.outcome ?? '—'}`}</p>
              </div>
            )}
          </section>

          {/* fallback */}
          {fallback && (
            <section className="rounded-xl border border-amber-200 bg-white p-4">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-amber-600">Final agenda — written fallback</h3>
              <p className="mb-2 text-xs text-slate-500">{fmtDateTime(fallback.at)} · by {fallback.by} · {REASON_META[fallback.reason]} · {fallback.pdfName}</p>
              <div className="space-y-2">
                {fallback.email ? (
                  <Channel ok={fallback.email.ok && fallback.email.reachedClient} warn={fallback.email.ok && !fallback.email.reachedClient} icon={Mail}
                    title={`Email → ${fallback.email.to}`}
                    detail={fallback.email.ok ? (fallback.email.reachedClient ? `${fallback.email.source}${fallback.email.cc.length ? ` · cc ${fallback.email.cc.join(', ')}` : ''}` : 'Only our own inbox — no guest/agent address found') : fallback.email.error ?? 'failed'} />
                ) : <Channel ok={false} icon={Mail} title="Email" detail="No address to send to" />}
                {fallback.whatsapp.length ? fallback.whatsapp.map(w => (
                  <Channel key={w.phone} ok={w.ok} icon={MessageCircle} title={`WhatsApp → ${w.who} +${w.phone}`}
                    detail={w.ok ? `via ${w.via?.replace('_', ' ')}` : w.error ?? 'failed'} />
                )) : <Channel ok={false} icon={MessageCircle} title="WhatsApp" detail="No number (or test booking)" />}
              </div>
            </section>
          )}

          {/* note */}
          <section className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex gap-2">
              <input value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note to this booking's reconfirmation log…"
                onKeyDown={e => { if (e.key === 'Enter' && note.trim()) void act('note', { text: note }).then(ok => ok && setNote('')) }}
                className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-violet-400" />
              <button disabled={!note.trim() || !!busy} onClick={() => act('note', { text: note }).then(ok => ok && setNote(''))}
                className="rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-30">Add</button>
            </div>
          </section>

          {/* timeline */}
          <section>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">Timeline</h3>
            {events.length === 0 ? <p className="text-sm text-slate-400">Nothing yet — the desk opens this booking at D-7.</p> : (
              <ol className="relative space-y-3 border-l-2 border-slate-200 pl-5">
                {events.map((e, i) => {
                  const Icon = EVENT_ICON[e.kind] ?? StickyNote
                  return (
                    <li key={i} className="relative">
                      <span className={cn('absolute -left-[31px] flex h-5 w-5 items-center justify-center rounded-full ring-4 ring-slate-50', EVENT_TONE[e.kind] ?? 'bg-slate-200 text-slate-600')}>
                        <Icon className="h-3 w-3" />
                      </span>
                      <p className="text-sm text-slate-700">{e.text}</p>
                      <p className="text-[11px] text-slate-400">{fmtDateTime(e.at)} · {e.by}</p>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>

          <div className="flex flex-wrap gap-2 pb-6 text-sm">
            <Link href={`/dashboard/bookings/${encodeURIComponent(row.ref)}`} className="inline-flex items-center gap-1 text-violet-700 hover:underline">Open booking <ExternalLink className="h-3.5 w-3.5" /></Link>
            <Link href={`/dashboard/bookings/${encodeURIComponent(row.ref)}/agenda`} className="inline-flex items-center gap-1 text-violet-700 hover:underline">Movement chart <ExternalLink className="h-3.5 w-3.5" /></Link>
            <a href={`/print/agenda/${encodeURIComponent(row.ref)}?drivers=true`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-violet-700 hover:underline">Print view (all details) <ExternalLink className="h-3.5 w-3.5" /></a>
          </div>
        </div>
        {walk && <FixWalkBar {...walk} />}
      </aside>

      {compose && <ComposeModal row={row} onClose={() => setCompose(false)} onSend={async (n) => { const ok = await act('send_fallback', { note: n }); if (ok) setCompose(false) }} busy={busy === 'send_fallback'} />}
      {markOpen && <MarkDoneModal onClose={() => setMarkOpen(false)} busy={busy === 'mark_done'} onSave={async (method, n) => { const ok = await act('mark_done', { method, note: n }); if (ok) setMarkOpen(false) }} />}
      {testOpen && <TestModal onClose={() => setTestOpen(false)} busy={busy === 'test_send'} onSend={async (email, phone) => { const ok = await act('test_send', { email, phone }); if (ok) setTestOpen(false) }} />}
    </div>
  )
}

function IconBtn({ icon: Icon, title, onClick, busy, disabled }: { icon: React.ComponentType<{ className?: string }>; title: string; onClick: () => void; busy?: boolean; disabled?: boolean }) {
  return (
    <button title={title} onClick={onClick} disabled={busy || disabled}
      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
    </button>
  )
}

function Channel({ ok, warn, icon: Icon, title, detail }: { ok: boolean; warn?: boolean; icon: React.ComponentType<{ className?: string }>; title: string; detail: string }) {
  return (
    <div className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2',
      ok ? 'border-emerald-200 bg-emerald-50' : warn ? 'border-amber-200 bg-amber-50' : 'border-rose-200 bg-rose-50')}>
      <Icon className={cn('mt-0.5 h-4 w-4', ok ? 'text-emerald-600' : warn ? 'text-amber-600' : 'text-rose-600')} />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-slate-800">{title} {ok ? '✓' : warn ? '⚠' : '✗'}</p>
        <p className="break-words text-xs text-slate-500">{detail}</p>
      </div>
    </div>
  )
}

// ─── Compose: preview exactly what goes out, then send ───────────────────────

interface Preview {
  subject: string
  html: string
  whatsappText: string
  agendaItems: number
  recipients: {
    email: { to: string | null; cc: string[]; source: string | null; reachesClient: boolean }
    whatsapp: { who: string; phone: string }[]
    testBooking: boolean
  }
  template: { name: string; status: string | null } | null
}

function ComposeModal({ row, onClose, onSend, busy }: { row: BoardRow; onClose: () => void; onSend: (note: string) => void; busy: boolean }) {
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [tab, setTab] = useState<'email' | 'whatsapp'>('email')
  const [sure, setSure] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => {
      api<Preview>(`/api/reconfirmation/${encodeURIComponent(row.ref)}/preview${note.trim() ? `?note=${encodeURIComponent(note.trim())}` : ''}`)
        .then(r => { setP(r.data); setErr(null) })
        .catch(e => setErr(e instanceof Error ? e.message : 'Preview failed'))
    }, note ? 400 : 0)
    return () => clearTimeout(t)
  }, [row.ref, note])

  const tplOk = p?.template?.status === 'APPROVED'
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/60" onClick={onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-amber-50 to-orange-50 px-5 py-3">
          <div>
            <h3 className="font-bold text-slate-900">Send final agenda — {row.guest}</h3>
            <p className="text-xs text-slate-500">Email + WhatsApp with the agenda PDF (all details). This reaches the real guest / agent.</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-white"><X className="h-5 w-5" /></button>
        </div>
        {!p && !err && <div className="flex flex-1 items-center justify-center p-16"><Loader2 className="h-6 w-6 animate-spin text-amber-500" /></div>}
        {err && <p className="m-5 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{err}</p>}
        {p && (
          <div className="grid flex-1 grid-cols-1 overflow-hidden md:grid-cols-[280px_1fr]">
            <div className="space-y-3 overflow-y-auto border-r border-slate-100 bg-slate-50 p-4 text-sm">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Email to</p>
                {p.recipients.email.to ? (
                  <>
                    <p className="break-all font-semibold text-slate-800">{p.recipients.email.to}</p>
                    <p className="text-xs text-slate-500">{p.recipients.email.source}</p>
                    {p.recipients.email.cc.length > 0 && <p className="mt-1 break-all text-xs text-slate-500">cc {p.recipients.email.cc.join(', ')}</p>}
                  </>
                ) : <p className="text-rose-600">No guest / agent address</p>}
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">WhatsApp to</p>
                {p.recipients.testBooking ? <p className="text-amber-700">Test booking — WhatsApp skipped</p>
                  : p.recipients.whatsapp.length ? p.recipients.whatsapp.map(w => <p key={w.phone} className="font-semibold text-slate-800">{w.who} · {w.phone}</p>)
                    : <p className="text-rose-600">No number</p>}
                <p className="mt-1 text-xs text-slate-500">
                  {tplOk ? '✓ Final-agenda template approved — delivers to any number.' : `Template ${p.template?.status ?? 'not registered'} — uses free text inside 24 h, else the booking-documents template with a short notice.`}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Attachment</p>
                <p className={cn('font-semibold', p.agendaItems ? 'text-slate-800' : 'text-rose-600')}>{p.agendaItems ? `Agenda PDF · ${p.agendaItems} items` : 'No agenda — cannot send'}</p>
                <a href={`/api/reconfirmation/${encodeURIComponent(row.ref)}/preview?pdf=1`} target="_blank" rel="noreferrer" className="text-xs text-violet-700 hover:underline">Open the PDF</a>
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Extra line (optional)</p>
                <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} placeholder="e.g. Your driver will meet you at arrivals hall exit 2."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-amber-400" />
              </div>
            </div>
            <div className="flex flex-col overflow-hidden">
              <div className="flex gap-1 border-b border-slate-100 px-4 pt-3">
                {(['email', 'whatsapp'] as const).map(t => (
                  <button key={t} onClick={() => setTab(t)} className={cn('rounded-t-lg px-3 py-1.5 text-sm font-semibold', tab === t ? 'bg-white text-slate-900 shadow-[0_-1px_0_0_#e2e8f0_inset]' : 'text-slate-400 hover:text-slate-600')}>
                    {t === 'email' ? 'Email' : 'WhatsApp'}
                  </button>
                ))}
              </div>
              {tab === 'email' ? (
                <div className="flex-1 overflow-hidden p-4">
                  <p className="mb-2 truncate text-sm"><span className="text-slate-400">Subject:</span> <strong>{p.subject}</strong></p>
                  <iframe title="Email preview" srcDoc={p.html} className="h-[48vh] w-full rounded-lg border border-slate-200 bg-white" />
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto bg-[#efeae2] p-4">
                  <div className="ml-auto max-w-md rounded-xl rounded-tr-sm bg-[#d9fdd3] p-3 text-sm text-slate-800 shadow-sm">
                    <div className="mb-2 flex items-center gap-2 rounded-lg bg-white/70 p-2 text-xs"><FileText className="h-4 w-4 text-rose-500" /> Final agenda (PDF)</div>
                    <p className="whitespace-pre-wrap">{p.whatsappText}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} className="h-4 w-4 accent-amber-500" />
            I checked the recipients — send it to the real guest / agent
          </label>
          {p && !p.recipients.email.to && !p.recipients.whatsapp.length && (
            <span className="text-xs font-semibold text-rose-600">Nobody to send to — add a guest / agent email or WhatsApp in the Contact book first.</span>
          )}
          <button disabled={!sure || busy || !p?.agendaItems || (!!p && !p.recipients.email.to && !p.recipients.whatsapp.length)} onClick={() => onSend(note)}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-white shadow hover:bg-amber-600 disabled:opacity-40">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send email + WhatsApp
          </button>
        </div>
      </div>
    </div>
  )
}

function MarkDoneModal({ onClose, onSave, busy }: { onClose: () => void; onSave: (m: DoneMethod, note: string) => void; busy: boolean }) {
  const [method, setMethod] = useState<DoneMethod>('MANUAL_PHONE')
  const [note, setNote] = useState('')
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
        <h3 className="text-lg font-bold text-slate-900">How was it reconfirmed?</h3>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {MANUAL_METHODS.map(m => (
            <button key={m} onClick={() => setMethod(m)}
              className={cn('rounded-xl border-2 p-3 text-left transition', method === m ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 hover:border-slate-300')}>
              <span className="text-xl">{METHOD_META[m].emoji}</span>
              <p className="mt-1 text-sm font-semibold text-slate-800">{METHOD_META[m].short}</p>
              <p className="text-[11px] text-slate-500">{METHOD_META[m].label}</p>
            </button>
          ))}
        </div>
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Note (who confirmed, any change…)"
          className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-400" />
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          <button disabled={busy} onClick={() => onSave(method, note)} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Mark reconfirmed
          </button>
        </div>
      </div>
    </div>
  )
}

function TestModal({ onClose, onSend, busy }: { onClose: () => void; onSend: (email: string, phone: string) => void; busy: boolean }) {
  const [email, setEmail] = useState(() => (typeof window !== 'undefined' ? localStorage.getItem('rc_test_email') ?? '' : ''))
  const [phone, setPhone] = useState(() => (typeof window !== 'undefined' ? localStorage.getItem('rc_test_phone') ?? '' : ''))
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <div className="relative w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
        <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900"><FlaskConical className="h-5 w-5 text-sky-500" /> Test copy to me</h3>
        <p className="mt-1 text-xs text-slate-500">The exact final-agenda email / WhatsApp, sent only to you, marked [TEST]. The booking&apos;s status is not changed.</p>
        <input value={email} onChange={e => setEmail(e.target.value)} placeholder="your@email" className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="WhatsApp with country code, e.g. 94771234567" className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          <button disabled={busy || (!email.trim() && !phone.trim())}
            onClick={() => { localStorage.setItem('rc_test_email', email); localStorage.setItem('rc_test_phone', phone); onSend(email, phone) }}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-bold text-white hover:bg-sky-700 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test
          </button>
        </div>
      </div>
    </div>
  )
}

