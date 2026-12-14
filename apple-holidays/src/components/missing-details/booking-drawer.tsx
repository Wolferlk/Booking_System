'use client'

/**
 * Tour Missing Details — the right-hand drawer for one booking:
 * checklist, who the mail goes to, mail / WhatsApp preview, upload link,
 * AI-read replies waiting for review, quick staff entry, timeline, thread.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  Bot, Check, CheckCircle2, Copy, ExternalLink, Eye, Inbox, Loader2, Mail, MessageCircle, PauseCircle,
  PlayCircle, RefreshCw, Send, Sparkles, X, XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  MISSING_META, STAGE_META, stageOf,
  type AiSuggestion, type ExtractedDetails, type MissingItem, type MissingKey, type OutreachState,
} from '@/lib/missing-details/shared'

interface Detail {
  booking: {
    bookingRef: string; isNumber: string | null; status: string; country: string | null; agent: string | null
    fileHandler: string | null; leadName: string | null; destination: string | null; arrival: string; departure: string
    daysToGo: number; contactEmail: string | null; contactWhatsapp: string | null; contactPhone: string | null
    agentEmail: string | null; agentPhone: string | null
    flights: { id: string; flightNo: string; date: string; fromApt: string; toApt: string; depTime: string; arrTime: string }[]
    stays: { id: string; city: string; hotel: string; checkIn: string; checkOut: string; ownArrangement: boolean }[]
  }
  missing: MissingItem[]
  waived: { key: MissingKey; why: string }[]
  state: OutreachState
  link: string
  messages: { id: string; direction: string; fromAddress: string; fromName: string; toAddresses: string; ccAddresses: string; subject: string; bodyText: string; hasAttachments: boolean; sentAt: string }[]
  preview: { subject: string; html: string; to: string[]; cc: string[]; kind: string; waText: string } | null
}

const ago = (iso: string | null) => {
  if (!iso) return '—'
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 36) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}

const EVENT_ICON: Record<string, string> = {
  mail: '📧', reminder: '🔁', whatsapp: '💬', upload: '📥', reply: '↩️', 'ai-applied': '🤖', 'ai-suggested': '🧠',
  ack: '🙏', paused: '⏸️', resumed: '▶️', resolved: '✅', 'staff-applied': '✍️', error: '⚠️',
}

function describe(d: ExtractedDetails): string[] {
  const out: string[] = []
  if (d.guestEmail) out.push(`✉️ ${d.guestEmail}`)
  if (d.guestPhone) out.push(`📞 ${d.guestPhone}`)
  for (const f of d.flights ?? []) out.push(`✈️ ${f.flightNo} · ${f.date} · ${f.fromApt || '?'}→${f.toApt || '?'} ${f.depTime || ''}${f.arrTime ? `–${f.arrTime}` : ''}${f.direction && f.direction !== 'other' ? ` (${f.direction})` : ''}`)
  for (const h of d.hotels ?? []) out.push(`🏨 ${h.hotel}${h.address ? ` · ${h.address}` : ''}`)
  return out
}

export default function MissingDetailsDrawer({ bookingRef, onClose, onChanged }: {
  bookingRef: string
  onClose: () => void
  onChanged: () => void
}) {
  const [d, setD] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [showPreview, setShowPreview] = useState(false)
  const [quick, setQuick] = useState({ email: '', phone: '', flightNo: '', date: '', fromApt: '', toApt: '', depTime: '', arrTime: '', stayId: '', hotel: '', notify: true })

  const load = useCallback(async (preview = false) => {
    setLoading(true)
    try {
      const j = await fetch(`/api/missing-details/${encodeURIComponent(bookingRef)}${preview ? '?preview=1' : ''}`).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setD(j.data)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not load the booking')
    } finally { setLoading(false) }
  }, [bookingRef])

  useEffect(() => { setShowPreview(false); void load(false) }, [load])

  async function act(action: string, extra: Record<string, unknown> = {}, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(action)
    try {
      const j = await fetch(`/api/missing-details/${encodeURIComponent(bookingRef)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }),
      }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      toast.success(j.message ?? 'Done')
      await load(showPreview)
      onChanged()
      return j.data
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed')
    } finally { setBusy(null) }
  }

  const stage = d ? stageOf(d.state, d.missing.length) : 'none'
  const pending = d?.state.suggestions.filter(s => s.status === 'pending') ?? []
  const decided = d?.state.suggestions.filter(s => s.status !== 'pending').slice(-5).reverse() ?? []
  const ownStays = d?.missing.filter(m => m.key === 'own_hotel') ?? []

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]" onClick={onClose}>
      <aside className="flex h-full w-full max-w-[640px] flex-col bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        {/* Head */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-teal-50 to-cyan-50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link href={`/dashboard/bookings/${encodeURIComponent(bookingRef)}`} className="text-lg font-bold text-slate-900 hover:underline">{bookingRef}</Link>
              {d && <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold', STAGE_META[stage].tone)}>{STAGE_META[stage].label}</span>}
              {d?.state.paused && <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-semibold text-zinc-700">Paused</span>}
            </div>
            {d && (
              <p className="mt-0.5 truncate text-sm text-slate-600">
                {d.booking.leadName ?? 'Guest'} · {d.booking.agent ?? 'No agent'} · {d.booking.arrival} → {d.booking.departure}
                <span className={cn('ml-2 rounded px-1.5 py-0.5 text-[11px] font-bold', d.booking.daysToGo <= 3 ? 'bg-rose-100 text-rose-700' : d.booking.daysToGo <= 7 ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600')}>
                  D-{d.booking.daysToGo}
                </span>
              </p>
            )}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-white"><X className="h-5 w-5" /></button>
        </div>

        {loading && !d ? (
          <div className="flex flex-1 items-center justify-center text-slate-400"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading…</div>
        ) : d && (
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {/* Actions */}
            <div className="flex flex-wrap gap-2">
              <button disabled={!!busy || !d.missing.length} onClick={() => act('send', { email: true, whatsapp: true }, `Send the missing-details request for ${bookingRef} now (email + WhatsApp)?`)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
                {busy === 'send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {d.state.mails ? 'Send reminder now' : 'Ask now'}
              </button>
              <button disabled={!!busy || !d.missing.length} onClick={() => act('send', { email: true, whatsapp: false }, `Email ${bookingRef} now?`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Mail className="h-4 w-4" /> Email only</button>
              <button disabled={!!busy || !d.missing.length} onClick={() => act('send', { email: false, whatsapp: true }, `WhatsApp ${bookingRef} now?`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"><MessageCircle className="h-4 w-4" /> WhatsApp only</button>
              <button disabled={!!busy || !d.state.threadId} onClick={() => act('check-replies')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 px-3 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50 disabled:opacity-50">
                {busy === 'check-replies' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />} Read replies (AI)
              </button>
              <button disabled={!!busy} onClick={() => act(d.state.paused ? 'resume' : 'pause')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                {d.state.paused ? <><PlayCircle className="h-4 w-4" /> Resume auto</> : <><PauseCircle className="h-4 w-4" /> Pause auto</>}
              </button>
            </div>

            {/* Checklist */}
            <section>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">What is missing</h3>
              {d.missing.length === 0 ? (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-medium text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" /> Everything is on file.
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {d.missing.map((m, i) => (
                    <li key={i} className={cn('flex items-center gap-2 rounded-xl border px-3 py-2 text-sm', MISSING_META[m.key].tone)}>
                      <span>{MISSING_META[m.key].icon}</span>
                      <span className="font-semibold">{m.key === 'own_hotel' ? `Hotel — ${m.city}` : MISSING_META[m.key].label}</span>
                      <span className="truncate text-xs opacity-80">{m.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
              {d.waived.length > 0 && (
                <p className="mt-2 text-xs text-slate-500">Not needed: {d.waived.map(w => `${MISSING_META[w.key].label} (${w.why})`).join(', ')}</p>
              )}
            </section>

            {/* AI suggestions waiting */}
            {pending.length > 0 && (
              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-violet-600"><Sparkles className="h-3.5 w-3.5" /> AI read these from replies — check and apply</h3>
                <div className="space-y-2">
                  {pending.map(s => <SuggestionCard key={s.id} s={s} busy={busy} onApply={() => act('apply-suggestion', { id: s.id })} onDismiss={() => act('dismiss-suggestion', { id: s.id })} />)}
                </div>
              </section>
            )}

            {/* Link + recipients */}
            <section className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Guest upload link</h3>
                <div className="flex gap-1">
                  <button onClick={() => { void navigator.clipboard.writeText(d.link); toast.success('Link copied') }} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-xs font-medium hover:bg-slate-50"><Copy className="h-3.5 w-3.5" /> Copy</button>
                  <a href={d.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-xs font-medium hover:bg-slate-50"><ExternalLink className="h-3.5 w-3.5" /> Open</a>
                </div>
              </div>
              <p className="mt-1 truncate font-mono text-[11px] text-slate-400">{d.link}</p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div><p className="font-semibold text-slate-500">Guest</p><p className="truncate text-slate-800">{d.booking.contactEmail || <i className="text-rose-500">no email</i>}</p><p className="truncate text-slate-800">{d.booking.contactWhatsapp || d.booking.contactPhone || <i className="text-rose-500">no phone</i>}</p></div>
                <div><p className="font-semibold text-slate-500">Agent</p><p className="truncate text-slate-800">{d.booking.agentEmail || <i className="text-slate-400">no email</i>}</p><p className="truncate text-slate-800">{d.booking.agentPhone || <i className="text-slate-400">no phone</i>}</p></div>
              </div>
              <button onClick={() => { setShowPreview(v => !v); if (!showPreview && !d.preview) void load(true) }}
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline">
                <Eye className="h-3.5 w-3.5" /> {showPreview ? 'Hide' : 'Preview'} the next mail & WhatsApp
              </button>
              {showPreview && (loading && !d.preview ? <p className="mt-2 text-xs text-slate-400">Building preview…</p> : d.preview && (
                <div className="mt-2 space-y-2">
                  <div className="rounded-lg bg-slate-50 p-2 text-xs">
                    <p><b>To:</b> {d.preview.to.join(', ') || <i className="text-rose-600">nobody — no guest/agent email</i>}</p>
                    <p><b>CC:</b> {d.preview.cc.join(', ') || '—'}</p>
                    <p><b>Subject:</b> {d.preview.subject}</p>
                  </div>
                  <iframe title="Mail preview" srcDoc={d.preview.html} className="h-[420px] w-full rounded-lg border border-slate-200 bg-white" />
                  <pre className="whitespace-pre-wrap rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900">{d.preview.waText}</pre>
                </div>
              ))}
            </section>

            {/* Quick staff entry */}
            {d.missing.length > 0 && (
              <section className="rounded-xl border border-slate-200 p-3">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Got the details by phone? Enter them here</h3>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  {d.missing.some(m => m.key === 'guest_email') && <input className="rounded-lg border border-slate-300 px-2 py-1.5" placeholder="Guest email" value={quick.email} onChange={e => setQuick({ ...quick, email: e.target.value })} />}
                  {d.missing.some(m => m.key === 'guest_phone') && <input className="rounded-lg border border-slate-300 px-2 py-1.5" placeholder="Guest WhatsApp +94…" value={quick.phone} onChange={e => setQuick({ ...quick, phone: e.target.value })} />}
                  {d.missing.some(m => m.key === 'arrival_flight' || m.key === 'departure_flight') && (
                    <>
                      <input className="rounded-lg border border-slate-300 px-2 py-1.5" placeholder="Flight no." value={quick.flightNo} onChange={e => setQuick({ ...quick, flightNo: e.target.value })} />
                      <input type="date" className="rounded-lg border border-slate-300 px-2 py-1.5" value={quick.date} onChange={e => setQuick({ ...quick, date: e.target.value })} />
                      <input className="rounded-lg border border-slate-300 px-2 py-1.5" placeholder="From (IATA)" value={quick.fromApt} onChange={e => setQuick({ ...quick, fromApt: e.target.value })} />
                      <input className="rounded-lg border border-slate-300 px-2 py-1.5" placeholder="To (IATA)" value={quick.toApt} onChange={e => setQuick({ ...quick, toApt: e.target.value })} />
                      <input type="time" className="rounded-lg border border-slate-300 px-2 py-1.5" value={quick.depTime} onChange={e => setQuick({ ...quick, depTime: e.target.value })} title="Departs" />
                      <input type="time" className="rounded-lg border border-slate-300 px-2 py-1.5" value={quick.arrTime} onChange={e => setQuick({ ...quick, arrTime: e.target.value })} title="Lands" />
                    </>
                  )}
                  {ownStays.length > 0 && (
                    <>
                      <select className="rounded-lg border border-slate-300 px-2 py-1.5" value={quick.stayId} onChange={e => setQuick({ ...quick, stayId: e.target.value })}>
                        <option value="">Stay…</option>
                        {ownStays.map(s => <option key={s.stayId} value={s.stayId}>{s.city} · {s.detail.split(' · ')[1]}</option>)}
                      </select>
                      <input className="rounded-lg border border-slate-300 px-2 py-1.5" placeholder="Hotel name" value={quick.hotel} onChange={e => setQuick({ ...quick, hotel: e.target.value })} />
                    </>
                  )}
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={quick.notify} onChange={e => setQuick({ ...quick, notify: e.target.checked })} /> Send a thank-you in the mail thread</label>
                  <button disabled={!!busy} onClick={async () => {
                    const details: ExtractedDetails = {
                      guestEmail: quick.email || undefined, guestPhone: quick.phone || undefined,
                      flights: quick.flightNo && quick.date ? [{ flightNo: quick.flightNo, date: quick.date, fromApt: quick.fromApt, toApt: quick.toApt, depTime: quick.depTime, arrTime: quick.arrTime }] : [],
                      hotels: quick.stayId && quick.hotel ? [{ stayId: quick.stayId, hotel: quick.hotel }] : [],
                    }
                    const r = await act('apply', { details, notify: quick.notify })
                    if (r) setQuick({ email: '', phone: '', flightNo: '', date: '', fromApt: '', toApt: '', depTime: '', arrTime: '', stayId: '', hotel: '', notify: quick.notify })
                  }} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50">
                    {busy === 'apply' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Save to booking
                  </button>
                </div>
              </section>
            )}

            {/* Timeline */}
            <section>
              <h3 className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
                <span>Timeline</span>
                <span className="font-normal normal-case text-slate-400">{d.state.mails} mail · {d.state.whatsapps} WhatsApp · {d.state.replies} replies · {d.state.uploads} uploads</span>
              </h3>
              {d.state.events.length === 0 ? <p className="text-sm text-slate-400">Nothing sent yet.</p> : (
                <ol className="space-y-1.5">
                  {[...d.state.events].reverse().map((e, i) => (
                    <li key={i} className={cn('flex gap-2 rounded-lg px-2 py-1.5 text-xs', e.ok ? 'bg-slate-50' : 'bg-rose-50')}>
                      <span>{EVENT_ICON[e.kind] ?? '•'}</span>
                      <span className="flex-1 text-slate-700">{e.summary}{e.by ? <span className="text-slate-400"> — {e.by}</span> : null}</span>
                      <span className="shrink-0 text-slate-400" title={new Date(e.at).toLocaleString()}>{ago(e.at)}</span>
                    </li>
                  ))}
                </ol>
              )}
              {decided.length > 0 && (
                <div className="mt-3 space-y-1">
                  {decided.map(s => (
                    <p key={s.id} className="text-[11px] text-slate-500">
                      {s.status === 'applied' ? <CheckCircle2 className="mr-1 inline h-3 w-3 text-emerald-600" /> : <XCircle className="mr-1 inline h-3 w-3 text-slate-400" />}
                      {s.from}: {s.result || s.summary} <span className="text-slate-400">({s.decidedBy})</span>
                    </p>
                  ))}
                </div>
              )}
            </section>

            {/* Thread */}
            <section>
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500"><Inbox className="h-3.5 w-3.5" /> Mail thread</h3>
              {d.messages.length === 0 ? <p className="text-sm text-slate-400">No thread yet.</p> : (
                <div className="space-y-2">
                  {d.messages.map(m => (
                    <div key={m.id} className={cn('rounded-xl border p-3 text-xs', m.direction === 'IN' ? 'border-violet-200 bg-violet-50/50' : 'border-slate-200 bg-white')}>
                      <div className="flex justify-between gap-2 text-slate-500">
                        <span className="truncate font-semibold text-slate-700">{m.direction === 'IN' ? `↩️ ${m.fromName || m.fromAddress}` : '📤 Sent'}{m.hasAttachments ? ' · 📎' : ''}</span>
                        <span className="shrink-0">{new Date(m.sentAt).toLocaleString()}</span>
                      </div>
                      {m.direction === 'IN'
                        ? <p className="mt-1 whitespace-pre-wrap text-slate-700">{m.bodyText.slice(0, 1500)}</p>
                        : <p className="mt-1 truncate text-slate-500">To {m.toAddresses}{m.ccAddresses ? ` · CC ${m.ccAddresses}` : ''}</p>}
                    </div>
                  ))}
                </div>
              )}
              <button onClick={() => load(showPreview)} className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"><RefreshCw className="h-3 w-3" /> Refresh</button>
            </section>
          </div>
        )}
      </aside>
    </div>
  )
}

function SuggestionCard({ s, busy, onApply, onDismiss }: { s: AiSuggestion; busy: string | null; onApply: () => void; onDismiss: () => void }) {
  const pct = Math.round(s.confidence * 100)
  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-semibold text-violet-900">{s.from}</span>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 font-bold', pct >= 80 ? 'bg-emerald-100 text-emerald-700' : pct >= 60 ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700')}>{pct}% sure</span>
      </div>
      <p className="mt-1 text-xs italic text-slate-600">“{s.summary}”</p>
      <ul className="mt-2 space-y-0.5 text-sm text-slate-800">{describe(s.details).map(x => <li key={x}>{x}</li>)}</ul>
      <div className="mt-2 flex gap-2">
        <button disabled={!!busy} onClick={onApply} className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Apply to booking</button>
        <button disabled={!!busy} onClick={onDismiss} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-white disabled:opacity-50"><X className="h-3.5 w-3.5" /> Dismiss</button>
      </div>
    </div>
  )
}
