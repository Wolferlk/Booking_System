'use client'

/** Complaint detail — the whole story, and every action, in one side panel. */
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  ArrowLeftRight, BellRing, CheckCircle2, ExternalLink, Eye, Flag, Loader2, MessageCircle, RotateCcw, Send, StickyNote, Users, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountryFlag } from '@/components/ui/country-flag'
import { categoryLabel, SOURCE_META, type Complaint, type ComplaintEvent } from '@/lib/complaints/types'
import { fmtDateTime, ago, Pill, SEV_STYLE, SOURCE_ICON, SOURCE_STYLE } from './ui'

type Team = { id: string; name: string; color: string }
interface Detail {
  complaint: Complaint
  events: ComplaintEvent[]
  thread: { id: string; direction: string; body: string | null; senderName: string | null; createdAt: string }[]
  booking: { bookingRef: string; arrivalDate: string; agent: string | null; status: string; tourDestination: string | null } | null
  /** wamid → sent | delivered | read | failed */
  waStatus?: Record<string, string>
}

type WaAttempt = { phone: string; ok: boolean; via: string; wamid: string | null; windowOpen: boolean; error: string | null }

const WA_TONE: Record<string, { label: string; cls: string; hint: string }> = {
  read:      { label: 'read',      cls: 'bg-sky-50 text-sky-700 border-sky-200',             hint: 'Opened on their phone' },
  delivered: { label: 'delivered', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', hint: 'Reached their phone' },
  sent:      { label: 'sent',      cls: 'bg-slate-50 text-slate-600 border-slate-200',       hint: 'Accepted by WhatsApp — no delivery receipt yet' },
  failed:    { label: 'failed',    cls: 'bg-rose-50 text-rose-700 border-rose-200',          hint: 'WhatsApp could not deliver it (24 h window closed, or number not on WhatsApp)' },
  notsent:   { label: 'not sent',  cls: 'bg-rose-50 text-rose-700 border-rose-200',          hint: '' },
}

function WaChips({ attempts, status }: { attempts: WaAttempt[]; status: Record<string, string> }) {
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {attempts.map((a, i) => {
        const key = !a.ok ? 'notsent' : (a.wamid && status[a.wamid]) || 'sent'
        const t = WA_TONE[key] ?? WA_TONE.sent
        const title = !a.ok ? (a.error ?? 'Not sent') : `${t.hint}${a.via === 'template' ? ' · via approved template' : a.via === 'text' ? ' · free text (24 h window)' : ''}`
        return (
          <span key={`${a.phone}-${i}`} title={title} className={cn('rounded-full border px-2 py-0.5 text-[10px] font-semibold', t.cls)}>
            +{a.phone} · {t.label}{!a.ok && !a.windowOpen ? ' (outside 24 h)' : ''}
          </span>
        )
      })}
    </div>
  )
}

const EVENT_LABEL: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  raised:  { label: 'Complaint raised',     icon: Flag,         tone: 'bg-rose-500' },
  ack:     { label: 'Acknowledged',         icon: Eye,          tone: 'bg-amber-500' },
  resolve: { label: 'Resolved',             icon: CheckCircle2, tone: 'bg-emerald-500' },
  reopen:  { label: 'Reopened',             icon: RotateCcw,    tone: 'bg-slate-500' },
  assign:  { label: 'Team changed',         icon: Users,        tone: 'bg-indigo-500' },
  note:    { label: 'Note',                 icon: StickyNote,   tone: 'bg-sky-500' },
  notify:  { label: 'Team alerted',         icon: BellRing,     tone: 'bg-violet-500' },
  repeat:  { label: 'Guest raised it again', icon: MessageCircle, tone: 'bg-rose-400' },
  kind:    { label: 'Moved',                icon: ArrowLeftRight, tone: 'bg-sky-500' },
}

export default function ComplaintDrawer({
  id, teams, onClose, onChanged,
}: { id: string; teams: Team[]; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/complaints/${id}`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setD(json.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load')
    }
  }, [id])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(action)
    try {
      const res = await fetch(`/api/complaints/${id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note: note.trim() || undefined, ...extra }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const msg: Record<string, string> = {
        ack: 'Acknowledged', resolve: 'Resolved — nice work 🎉', reopen: 'Reopened', note: 'Note added', assign: 'Team updated',
        kind: extra.kind === 'request' ? 'Moved to Guest requests' : 'Moved to Complaints',
      }
      if (action === 'notify') {
        const o = json.data.outcome as { state: string; emails: number; whatsappOk: number; whatsappFailed: number; error?: string }
        if (o.state === 'failed' || o.state === 'skipped') toast.error(o.error ?? 'Nothing was sent — check the team has recipients')
        else if (o.whatsappFailed) toast.warning(`Team alerted · ${o.emails ? 'email sent' : 'no email'} · WhatsApp ${o.whatsappOk}/${o.whatsappOk + o.whatsappFailed} — the rest are outside the 24 h window (see timeline)`)
        else toast.success(`Team alerted · ${o.emails ? 'email sent' : 'no email'} · WhatsApp ${o.whatsappOk}/${o.whatsappOk + o.whatsappFailed}`)
      } else {
        toast.success(msg[action] ?? 'Saved')
        if (json.data.alertSynced === false) toast.warning('Saved here, but the AI-call alert could not be updated on the call server.')
      }
      if (action !== 'assign') setNote('')
      await load()
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setBusy(null)
    }
  }

  const c = d?.complaint
  const Icon = c ? SOURCE_ICON[c.source] : Flag
  const steps = c ? [
    { label: 'Raised', at: c.raisedAt, by: SOURCE_META[c.source].short, done: true },
    { label: 'Acknowledged', at: c.ackAt, by: c.ackByName, done: !!c.ackAt },
    { label: 'Resolved', at: c.resolvedAt, by: c.resolvedByName, done: c.status === 'RESOLVED' },
  ] : []

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-xl flex-col overflow-hidden bg-white shadow-2xl animate-in slide-in-from-right duration-200">
        {!c ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-500">
            {error ? <span className="text-rose-600">{error}</span> : <Loader2 className="h-6 w-6 animate-spin" />}
          </div>
        ) : (
          <>
            <header data-theme-keep className={cn('relative bg-gradient-to-br p-5 text-white', SOURCE_STYLE[c.source].grad)}>
              <button type="button" onClick={onClose} className="absolute right-3 top-3 rounded-lg bg-white/15 p-1.5 hover:bg-white/25"><X className="h-4 w-4" /></button>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/80">
                <Icon className="h-4 w-4" /> {SOURCE_META[c.source].label} · {categoryLabel(c.category)}
              </div>
              <h3 className="mt-2 pr-8 text-xl font-extrabold leading-snug">{c.title}</h3>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-white/90">
                {c.country && <CountryFlag country={c.country as never} className="h-3.5 w-5 rounded-sm" />}
                <b>{c.bookingRef ?? 'No booking matched'}</b>
                {c.guestName && <span>· {c.guestName}</span>}
                {c.phone && <span className="text-white/75">· +{c.phone.replace(/^\+/, '')}</span>}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Pill className={cn(SEV_STYLE[c.severity].pill, 'border-white/0')}>{c.severity.toUpperCase()}</Pill>
                {c.repeatCount > 1 && <Pill className="border-white/0 bg-white/20 text-white">Said {c.repeatCount}×</Pill>}
                <Pill className="border-white/0 bg-white/20 text-white">{ago(c.raisedAt)} ago</Pill>
              </div>
            </header>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {/* Stepper */}
              <div className="flex items-start">
                {steps.map((s, i) => (
                  <div key={s.label} className="flex flex-1 items-start">
                    <div className="flex flex-col items-center text-center">
                      <span className={cn('flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold',
                        s.done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-200 bg-white text-slate-400')}>
                        {s.done ? '✓' : i + 1}
                      </span>
                      <span className={cn('mt-1 text-xs font-semibold', s.done ? 'text-slate-800' : 'text-slate-400')}>{s.label}</span>
                      <span className="text-[10px] text-slate-400">{s.done ? fmtDateTime(s.at) : '—'}</span>
                      {s.done && s.by && <span className="max-w-[110px] truncate text-[10px] text-slate-500">{s.by}</span>}
                    </div>
                    {i < steps.length - 1 && <div className={cn('mt-4 h-0.5 flex-1', steps[i + 1].done ? 'bg-emerald-400' : 'bg-slate-200')} />}
                  </div>
                ))}
              </div>

              {c.quote && (
                <figure className="relative rounded-2xl bg-slate-50 p-4 pl-5">
                  <span className={cn('absolute inset-y-3 left-0 w-1 rounded-full', SOURCE_STYLE[c.source].dot)} />
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">What the guest said</div>
                  <blockquote className="mt-1 whitespace-pre-line text-sm italic leading-relaxed text-slate-800">“{c.quote}”</blockquote>
                </figure>
              )}
              {c.details && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{c.source === 'FORM' ? 'Ratings' : 'Summary'}</div>
                  {c.source === 'FORM' ? (
                    <div className="mt-2 space-y-1.5">
                      {c.details.split('\n').map(line => {
                        const [label, val] = line.split(': ')
                        const w = { EXCELLENT: 100, GOOD: 75, AVERAGE: 45, POOR: 15 }[val as 'GOOD'] ?? 0
                        const col = val === 'POOR' ? 'bg-rose-500' : val === 'AVERAGE' ? 'bg-amber-400' : 'bg-emerald-500'
                        return (
                          <div key={line} className="flex items-center gap-2 text-xs">
                            <span className="w-36 shrink-0 text-slate-600">{label}</span>
                            <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><span className={cn('block h-full rounded-full', col)} style={{ width: `${w}%` }} /></span>
                            <span className={cn('w-16 text-right font-bold', val === 'POOR' ? 'text-rose-600' : val === 'AVERAGE' ? 'text-amber-600' : 'text-emerald-600')}>{val}</span>
                          </div>
                        )
                      })}
                    </div>
                  ) : <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{c.details}</p>}
                </div>
              )}

              {c.status === 'RESOLVED' && c.resolutionNote && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Resolution</div>
                  <p className="mt-1 text-sm text-emerald-900">{c.resolutionNote}</p>
                  <div className="mt-1 text-[11px] text-emerald-700">{c.resolvedByName} · {fmtDateTime(c.resolvedAt)}</div>
                </div>
              )}

              {/* Booking & links */}
              <div className="flex flex-wrap gap-2">
                {c.bookingRef && (
                  <a href={`/dashboard/bookings/${encodeURIComponent(c.bookingRef)}`} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <ExternalLink className="h-3.5 w-3.5" /> Booking {c.bookingRef}
                    {d.booking && <span className="font-normal text-slate-400">· arr. {new Date(d.booking.arrivalDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</span>}
                  </a>
                )}
                {c.phone && (
                  <a href={`/dashboard/whatsapp?phone=${encodeURIComponent(c.phone.replace(/\D/g, ''))}`} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                    <MessageCircle className="h-3.5 w-3.5" /> Reply on WhatsApp
                  </a>
                )}
              </div>

              {/* WhatsApp conversation */}
              {!!d.thread.length && (
                <div>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Conversation around it</div>
                  <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-2xl bg-[#efeae2] p-3">
                    {d.thread.map(m => (
                      <div key={m.id} className={cn('flex', m.direction === 'inbound' ? 'justify-start' : 'justify-end')}>
                        <div className={cn('max-w-[82%] rounded-xl px-3 py-1.5 text-xs shadow-sm',
                          m.direction === 'inbound' ? 'bg-white text-slate-800' : 'bg-[#d9fdd3] text-slate-800')}>
                          <div className="whitespace-pre-line">{m.body || <i className="text-slate-400">media</i>}</div>
                          <div className="mt-0.5 text-right text-[9px] text-slate-400">{fmtDateTime(m.createdAt)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Team */}
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 p-3">
                <Users className="h-4 w-4 text-slate-500" />
                <span className="text-xs font-semibold text-slate-600">Owning team</span>
                <select value={c.team ?? ''} disabled={!!busy}
                  onChange={e => act('assign', { team: e.target.value || null })}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold">
                  <option value="">Unassigned</option>
                  {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <button type="button" onClick={() => act('notify')} disabled={!!busy || !c.team}
                  title={c.team ? 'Email + WhatsApp this complaint to the team now' : 'Pick a team first'}
                  className="ml-auto flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-50">
                  {busy === 'notify' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Alert team now
                </button>
                {c.notifiedAt && <span className="w-full text-[11px] text-slate-400">Last alert: {c.notifyState} · {fmtDateTime(c.notifiedAt)}</span>}
              </div>

              {/* Timeline */}
              <div>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Timeline</div>
                <ol className="relative space-y-3 border-l border-slate-200 pl-5">
                  {d.events.map(e => {
                    const meta = EVENT_LABEL[e.kind] ?? { label: e.kind, icon: StickyNote, tone: 'bg-slate-400' }
                    const m = e.meta as Record<string, unknown> | null
                    return (
                      <li key={e.id} className="relative">
                        <span className={cn('absolute -left-[27px] flex h-5 w-5 items-center justify-center rounded-full text-white ring-4 ring-white', meta.tone)}>
                          <meta.icon className="h-3 w-3" />
                        </span>
                        <div className="text-xs font-semibold text-slate-800">
                          {meta.label}{e.byName ? <span className="font-normal text-slate-500"> · {e.byName}</span> : null}
                          <span className="ml-2 font-normal text-slate-400">{fmtDateTime(e.createdAt)}</span>
                        </div>
                        {e.note && <div className="mt-0.5 whitespace-pre-line text-xs text-slate-600">{e.note}</div>}
                        {e.kind === 'notify' && m && (
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {String(m.state)} · {m.team ? `${m.team} · ` : ''}email {Number(m.emails) ? '✓' : '—'} · WhatsApp {String(m.whatsappOk ?? 0)} sent{Number(m.whatsappFailed) ? `, ${String(m.whatsappFailed)} not sent` : ''}
                            {m.error ? <span className="text-rose-600"> · {String(m.error)}</span> : null}
                            {Array.isArray(m.wa) && m.wa.length > 0
                              ? <WaChips attempts={m.wa as WaAttempt[]} status={d.waStatus ?? {}} />
                              : Number(m.whatsappOk) > 0 && <div className="text-[10px] text-slate-400">(sent before delivery tracking — real delivery unknown)</div>}
                          </div>
                        )}
                        {e.kind === 'assign' && m && <div className="mt-0.5 text-[11px] text-slate-500">{teams.find(t => t.id === m.from)?.name ?? 'Unassigned'} → {teams.find(t => t.id === m.to)?.name ?? 'Unassigned'}</div>}
                      </li>
                    )
                  })}
                </ol>
              </div>
            </div>

            {/* Action bar */}
            <footer className="border-t border-slate-200 bg-slate-50/80 p-4">
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
                placeholder={c.status === 'RESOLVED' ? 'Add a note…' : c.status === 'OPEN' ? 'Optional note — or write how it was fixed, then Resolve' : 'How was it fixed? (required to resolve)'}
                className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-300" />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {c.status === 'OPEN' && (
                  <button type="button" onClick={() => act('ack')} disabled={!!busy}
                    className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-sm font-semibold text-white shadow hover:bg-amber-600 disabled:opacity-50">
                    {busy === 'ack' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />} Acknowledge
                  </button>
                )}
                {c.status !== 'RESOLVED' && (
                  <button type="button" onClick={() => act('resolve')} disabled={!!busy || !note.trim()}
                    title={note.trim() ? '' : 'Write what was done first'}
                    className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white shadow hover:bg-emerald-700 disabled:opacity-50">
                    {busy === 'resolve' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Resolve
                  </button>
                )}
                {c.status === 'RESOLVED' && (
                  <button type="button" onClick={() => act('reopen')} disabled={!!busy}
                    className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    {busy === 'reopen' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Reopen
                  </button>
                )}
                {/* The AI's call can be wrong either way — staff move it. */}
                <button type="button" onClick={() => act('kind', { kind: c.kind === 'request' ? 'complaint' : 'request' })} disabled={!!busy}
                  title={c.kind === 'request' ? 'This is a real complaint, not just a request' : 'Not a complaint — the guest only asked us to arrange / change / send something'}
                  className="flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50">
                  {busy === 'kind' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowLeftRight className="h-4 w-4" />}
                  {c.kind === 'request' ? 'Move to Complaints' : 'Move to Guest requests'}
                </button>
                <button type="button" onClick={() => act('note')} disabled={!!busy || !note.trim()}
                  className="ml-auto flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                  <StickyNote className="h-4 w-4" /> Add note
                </button>
              </div>
              {c.source === 'AI_CALL' && <div className="mt-2 text-[11px] text-slate-400">Acknowledge / resolve also updates the alert on the AI call server.</div>}
            </footer>
          </>
        )}
      </aside>
    </div>
  )
}
