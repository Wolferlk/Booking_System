'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle, ArrowUpRight, Car, CheckCircle2, ChevronDown, History, Link2, Loader2, MessageCircle, Paperclip,
  RefreshCw, Send, Sparkles, Unlink, Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { countryFlag } from '@/lib/country-detection'
import type { OperationCountry } from '@prisma/client'
import {
  AUDIENCES, AUDIENCE_LABEL, KIND_INFO,
  type Audience, type BookingPack, type ChatDetail, type MatchSuggestion, type PackItem, type PhoneSession, type PreviewResult,
} from '@/lib/temp-wa/shared'
import { api, errText, sendWithConfirm, shortDay, stamp, WaText } from './client'
import { KIND_ICON, KIND_TINT, STATUS_CHIP } from './queue-panel'

export interface Focus { ref: string; kind?: PackItem['kind']; date?: string | null }

export function BookingPanel({ session, chat, detail, focus, canSend, reloadKey, onFocus, onChanged, onOpenChat }: {
  session: PhoneSession | null
  chat: { jid: string; name: string } | null
  detail: ChatDetail | null
  focus: Focus | null
  canSend: boolean
  reloadKey: number
  onFocus: (f: Focus | null) => void
  onChanged: () => void
  onOpenChat: (sessionId: string, jid: string, name: string | null) => void
}) {
  if (!focus) {
    if (chat && detail) return <Shell><LinkPanel session={session} chat={chat} detail={detail} onFocus={onFocus} onChanged={onChanged} /></Shell>
    return (
      <Shell>
        <div className="grid h-full place-items-center p-8 text-center text-slate-400">
          <div>
            <Sparkles className="mx-auto mb-2 h-8 w-8 text-emerald-400/70" />
            <p className="text-sm font-bold text-slate-600">Booking panel</p>
            <p className="mt-1 text-xs">Pick a pending message, or open a chat to link it to a booking. Its messages appear here, ready to send.</p>
          </div>
        </div>
      </Shell>
    )
  }
  return (
    <Shell>
      <Pack key={focus.ref} session={session} chat={chat} detail={detail} focus={focus} canSend={canSend} reloadKey={reloadKey}
        onFocus={onFocus} onChanged={onChanged} onOpenChat={onOpenChat} />
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return <aside className="flex w-[390px] shrink-0 flex-col overflow-hidden border-l border-slate-200/80 bg-white/95">{children}</aside>
}

// ── Linking a chat ───────────────────────────────────────────────────────────

function LinkPanel({ session, chat, detail, onFocus, onChanged }: {
  session: PhoneSession | null; chat: { jid: string; name: string }; detail: ChatDetail; onFocus: (f: Focus) => void; onChanged: () => void
}) {
  const [ref, setRef] = useState('')
  const [audience, setAudience] = useState<Audience>('guest')
  const [busy, setBusy] = useState<string | null>(null)

  async function link(bookingRef: string, aud: Audience) {
    if (!session) return
    setBusy(bookingRef)
    const res = await api<{ bookingRef: string }>('/api/temp-wa/links', {
      method: 'POST', body: JSON.stringify({ sessionId: session.id, chatJid: chat.jid, chatName: chat.name, ref: bookingRef, audience: aud }),
    })
    setBusy(null)
    if (!res.success || !res.data) { toast.error(errText(res.error)); return }
    toast.success(`Linked to ${bookingRef}`)
    onChanged()
    onFocus({ ref: res.data.bookingRef })
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
      <p className="text-[13px] font-extrabold text-slate-900">Which booking is this chat for?</p>
      <p className="mt-0.5 text-[11.5px] text-slate-500">
        Linking tells OPS that <b>{chat.name}</b> belongs to a trip, so its pending messages can be sent here and are not sent twice.
      </p>

      {detail.links.length > 0 && (
        <div className="mt-3 space-y-1.5">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">Linked</p>
          {detail.links.map(l => (
            <button key={l.id} onClick={() => onFocus({ ref: l.bookingRef })}
              className="flex w-full items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5 text-left hover:bg-emerald-50">
              <Link2 className="h-4 w-4 text-emerald-600" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-bold text-slate-900">{l.shownRef} · {l.leadName ?? 'Guest'}</span>
                <span className="text-[11px] text-emerald-700">{AUDIENCE_LABEL[l.audience]}</span>
              </span>
              <ArrowUpRight className="h-4 w-4 text-slate-400" />
            </button>
          ))}
        </div>
      )}

      <p className="mt-4 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">Suggested</p>
      {detail.suggestions.length === 0 && (
        <p className="mt-1 rounded-xl bg-slate-50 p-3 text-[11.5px] text-slate-500">
          No good match. Matches come from a booking ref in the group name, the guest&apos;s, driver&apos;s or agent&apos;s number among the members, or the guest&apos;s name.
        </p>
      )}
      <div className="mt-1.5 space-y-2">
        {detail.suggestions.map(s => (
          <SuggestionCard key={s.bookingRef} s={s} busy={busy} onLink={link} />
        ))}
      </div>

      <p className="mt-4 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">Or type it</p>
      <div className="mt-1.5 flex items-center gap-1.5">
        <input value={ref} onChange={e => setRef(e.target.value)} placeholder="IS48730 or booking ref"
          onKeyDown={e => { if (e.key === 'Enter' && ref.trim()) link(ref.trim(), audience) }}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12.5px] outline-none focus:border-emerald-300" />
        <AudienceSelect value={audience} onChange={setAudience} />
        <button onClick={() => ref.trim() && link(ref.trim(), audience)} disabled={!ref.trim() || busy !== null}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-40">Link</button>
      </div>
      <p className="mt-2 text-[10.5px] text-slate-400">
        Guest chat = the guest or their family is in it, so a send here counts as “guest got it” and the automatic WhatsApp API copy is skipped.
      </p>

      {detail.isGroup && detail.participants.length > 0 && (
        <details className="mt-4 rounded-xl bg-slate-50 p-2.5">
          <summary className="flex cursor-pointer items-center gap-1.5 text-[11.5px] font-bold text-slate-600"><Users className="h-3.5 w-3.5" /> {detail.participants.length} members</summary>
          <ul className="mt-1.5 max-h-48 space-y-0.5 overflow-y-auto text-[11.5px] text-slate-600">
            {detail.participants.map(p => (
              <li key={p.jid}>{p.phone ? `+${p.phone}` : 'Hidden number'}{p.admin ? <span className="ml-1 text-[10px] text-emerald-700">admin</span> : null}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function SuggestionCard({ s, busy, onLink }: { s: MatchSuggestion; busy: string | null; onLink: (ref: string, a: Audience) => void }) {
  const [audience, setAudience] = useState<Audience>(s.audience)
  return (
    <div className="rounded-xl border border-slate-200 p-2.5">
      <div className="flex items-center gap-1.5">
        <span className="text-[13px] font-extrabold text-slate-900">{s.shownRef}</span>
        <span>{countryFlag(s.country as OperationCountry | null)}</span>
        <span className="truncate text-[12px] text-slate-600">{s.leadName ?? 'Guest'}</span>
        <span className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${s.score >= 70 ? 'bg-emerald-100 text-emerald-800' : s.score >= 50 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{s.score}%</span>
      </div>
      <p className="text-[11px] text-slate-500">{shortDay(s.arrival)} → {shortDay(s.departure)}</p>
      <ul className="mt-1 space-y-0.5">
        {s.reasons.map(r => <li key={r} className="flex items-center gap-1 text-[11px] text-slate-600"><CheckCircle2 className="h-3 w-3 text-emerald-500" /> {r}</li>)}
      </ul>
      <div className="mt-2 flex items-center gap-1.5">
        <AudienceSelect value={audience} onChange={setAudience} />
        <button onClick={() => onLink(s.bookingRef, audience)} disabled={busy !== null}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-[12px] font-bold text-white hover:bg-emerald-600 disabled:opacity-50">
          {busy === s.bookingRef ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />} Link
        </button>
      </div>
    </div>
  )
}

function AudienceSelect({ value, onChange, disabled }: { value: Audience; onChange: (a: Audience) => void; disabled?: boolean }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value as Audience)} disabled={disabled}
      className="rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-[11.5px] font-semibold text-slate-600 outline-none disabled:opacity-80">
      {AUDIENCES.map(a => <option key={a} value={a}>{AUDIENCE_LABEL[a]}</option>)}
    </select>
  )
}

// ── One booking's messages ───────────────────────────────────────────────────

function Pack({ session, chat, detail, focus, canSend, reloadKey, onFocus, onChanged, onOpenChat }: {
  session: PhoneSession | null; chat: { jid: string; name: string } | null; detail: ChatDetail | null; focus: Focus
  canSend: boolean; reloadKey: number
  onFocus: (f: Focus | null) => void; onChanged: () => void; onOpenChat: (sessionId: string, jid: string, name: string | null) => void
}) {
  const [pack, setPack] = useState<BookingPack | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [linkAudience, setLinkAudience] = useState<Audience>('guest')
  const [linking, setLinking] = useState(false)

  const load = useCallback(async () => {
    const res = await api<BookingPack>(`/api/temp-wa/booking?ref=${encodeURIComponent(focus.ref)}`)
    if (res.success && res.data) { setPack(res.data); setError(null) } else setError(errText(res.error))
  }, [focus.ref])
  useEffect(() => { load() }, [load, reloadKey])

  const chatLink = chat && detail?.jid === chat.jid ? detail.links.find(l => l.bookingRef === focus.ref) ?? null : null

  async function linkHere() {
    if (!session || !chat) return
    setLinking(true)
    const res = await api('/api/temp-wa/links', {
      method: 'POST', body: JSON.stringify({ sessionId: session.id, chatJid: chat.jid, chatName: chat.name, ref: focus.ref, audience: linkAudience }),
    })
    setLinking(false)
    if (!res.success) { toast.error(errText(res.error)); return }
    toast.success('Chat linked')
    onChanged()
  }

  async function unlink(id: string) {
    if (!window.confirm('Unlink this chat from the booking? Messages already sent stay in the log.')) return
    const res = await api(`/api/temp-wa/links?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!res.success) { toast.error(errText(res.error)); return }
    onChanged()
  }

  if (error) return <p className="m-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>
  if (!pack) return <div className="flex justify-center py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>

  const sendTarget = chat && chatLink && session?.status === 'open' ? { session, chat, audience: chatLink.audience } : null
  const linkedElsewhere = pack.links.filter(l => !chat || l.chatJid !== chat.jid || l.sessionId !== session?.id)

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {/* Booking header */}
      <div className="bg-gradient-to-br from-emerald-500 via-green-600 to-teal-700 p-3.5 text-white">
        <div className="flex items-center gap-2">
          <span className="text-[17px] font-extrabold tracking-tight">{pack.shownRef}</span>
          <span>{countryFlag(pack.country as OperationCountry | null)}</span>
          <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold">{pack.channel}</span>
          <Link href={`/dashboard/bookings/${pack.bookingRef}`} target="_blank" title="Open booking" className="ml-auto grid h-7 w-7 place-items-center rounded-lg bg-white/15 hover:bg-white/25">
            <ArrowUpRight className="h-4 w-4" />
          </Link>
          <button onClick={() => onFocus(null)} title="Close" className="grid h-7 w-7 place-items-center rounded-lg bg-white/15 text-lg leading-none hover:bg-white/25">×</button>
        </div>
        <p className="truncate text-[13px] font-semibold text-white/95">{pack.leadName ?? 'Guest'} · {pack.pax}</p>
        <p className="text-[11.5px] text-white/80">{shortDay(pack.arrival)} → {shortDay(pack.departure)}{pack.agent ? ` · ${pack.agent}` : ''}</p>
        {!pack.live && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-white/15 p-2 text-[11px] font-semibold">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" /> Not live (cancelled, draft, replaced, guest messages off or a test booking). Trip messages are blocked.
          </p>
        )}
      </div>

      {/* Where it goes */}
      <div className="border-b border-slate-100 p-3">
        {chat ? (
          chatLink ? (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-2.5">
              <MessageCircle className="h-4 w-4 shrink-0 text-emerald-600" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-bold text-slate-900">Sends go to: {chat.name}</span>
                <span className="text-[11px] text-emerald-700">{AUDIENCE_LABEL[chatLink.audience]}</span>
              </span>
              <button onClick={() => unlink(chatLink.id)} title="Unlink" className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-white hover:text-rose-500"><Unlink className="h-3.5 w-3.5" /></button>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5">
              <p className="text-[12px] font-bold text-amber-900">“{chat.name}” is not linked to {pack.shownRef}</p>
              <p className="text-[11px] text-amber-800">Link it before sending, so the right people get it and nothing goes twice.</p>
              <div className="mt-2 flex items-center gap-1.5">
                <AudienceSelect value={linkAudience} onChange={setLinkAudience} />
                <button onClick={linkHere} disabled={linking || !session}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-[12px] font-bold text-white hover:bg-amber-600 disabled:opacity-50">
                  {linking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />} Link this chat
                </button>
              </div>
            </div>
          )
        ) : (
          <p className="rounded-xl bg-slate-50 p-2.5 text-[11.5px] text-slate-500">Open the guest&apos;s group or chat in the middle to send.</p>
        )}
        {linkedElsewhere.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {linkedElsewhere.map(l => (
              <button key={l.id} onClick={() => onOpenChat(l.sessionId, l.chatJid, l.chatName)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-emerald-100">
                <Link2 className="h-3 w-3" /> {l.chatName ?? 'Chat'} <span className="text-slate-400">· {AUDIENCE_LABEL[l.audience]}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Messages */}
      <div className="space-y-1.5 p-3">
        <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">Trip messages</p>
        {pack.items.map(item => (
          <ItemRow key={`${item.kind}|${item.date ?? ''}`} item={item} pack={pack} target={sendTarget}
            canSend={canSend && pack.live} autoOpen={focus.kind === item.kind && (focus.kind !== 'daily' || focus.date === item.date)}
            onSent={() => { load(); onChanged() }} />
        ))}
      </div>

      {/* Today at a glance */}
      {pack.brief && (pack.brief.focusPlan.length > 0 || pack.brief.drivers.length > 0) && (
        <div className="mx-3 mb-3 rounded-xl bg-slate-50 p-2.5">
          {pack.brief.focusPlan.length > 0 && (
            <>
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">Plan · {shortDay(pack.brief.focusDate)}</p>
              <ul className="mt-1 space-y-0.5">
                {pack.brief.focusPlan.slice(0, 8).map((p, i) => (
                  <li key={i} className="text-[11.5px] text-slate-700"><span className="font-mono text-slate-400">{p.time ?? '—'}</span> {p.title}</li>
                ))}
              </ul>
            </>
          )}
          {pack.brief.drivers.length > 0 && (
            <div className="mt-2">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">Drivers</p>
              {pack.brief.drivers.map((d, i) => (
                <p key={i} className="flex items-center gap-1 text-[11.5px] text-slate-700"><Car className="h-3 w-3 text-slate-400" /> {d.name}{d.phone ? ` · ${d.phone}` : ''}{d.plate ? ` · ${d.plate}` : ''}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* History */}
      {pack.history.length > 0 && (
        <div className="px-3 pb-4">
          <p className="mb-1 flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider text-slate-400"><History className="h-3 w-3" /> Sent from Temp WhatsApp</p>
          <ul className="space-y-1">
            {pack.history.map(h => (
              <li key={h.id} className="rounded-lg border border-slate-100 px-2 py-1.5 text-[11px]">
                <span className={`mr-1 font-bold ${h.status === 'sent' ? 'text-emerald-700' : h.status === 'failed' ? 'text-rose-600' : 'text-slate-500'}`}>{h.status}</span>
                <span className="text-slate-700">{h.kind === 'free' ? 'Message' : KIND_INFO[h.kind as keyof typeof KIND_INFO]?.label ?? h.kind}{h.targetDate ? ` (${h.targetDate})` : ''}</span>
                <span className="text-slate-400"> → {h.chatName ?? 'chat'} · {h.sentByName ?? ''} · {stamp(h.createdAt)}</span>
                {h.detail && <p className="text-rose-600">{h.detail}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function ItemRow({ item, pack, target, canSend, autoOpen, onSent }: {
  item: PackItem
  pack: BookingPack
  target: { session: PhoneSession; chat: { jid: string; name: string }; audience: Audience } | null
  canSend: boolean
  autoOpen: boolean
  onSent: () => void
}) {
  const [open, setOpen] = useState(autoOpen)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [attach, setAttach] = useState(true)
  const [sending, setSending] = useState(false)
  const Icon = KIND_ICON[item.kind]
  const chip = STATUS_CHIP[item.status]
  const isDoc = item.kind === 'day7' || item.kind === 'day3'

  const loadPreview = useCallback(async () => {
    setLoading(true)
    const res = await api<PreviewResult>('/api/temp-wa/preview', { method: 'POST', body: JSON.stringify({ ref: pack.bookingRef, kind: item.kind, date: item.date }) })
    setLoading(false)
    if (!res.success || !res.data) { toast.error(errText(res.error)); return }
    setPreview(res.data)
    setText(res.data.text ?? '')
  }, [pack.bookingRef, item.kind, item.date])

  useEffect(() => { if (open && !preview && !loading) loadPreview() }, [open, preview, loading, loadPreview])
  useEffect(() => { if (autoOpen) setOpen(true) }, [autoOpen])

  async function send() {
    if (!target) return
    setSending(true)
    const ok = await sendWithConfirm({
      sessionId: target.session.id, chatJid: target.chat.jid, chatName: target.chat.name, ref: pack.bookingRef,
      kind: item.kind, date: item.date, text, attach: isDoc && attach, audience: target.audience,
    })
    setSending(false)
    if (ok) { toast.success(`${KIND_INFO[item.kind].label} sent to ${target.chat.name}`); onSent() }
  }

  return (
    <div className={`overflow-hidden rounded-xl border transition ${open ? 'border-emerald-300 shadow-sm' : 'border-slate-200'}`}>
      <button onClick={() => setOpen(o => !o)} className="flex w-full items-center gap-2.5 p-2.5 text-left hover:bg-slate-50">
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white ${KIND_TINT[item.kind]}`}><Icon className="h-3.5 w-3.5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-bold text-slate-900">{KIND_INFO[item.kind].label}{item.date ? ` · ${shortDay(item.date)}` : ''}</span>
          <span className="block truncate text-[10.5px] text-slate-500">{item.statusAt ? `${item.statusBy ?? ''} · ${stamp(item.statusAt)}` : KIND_INFO[item.kind].when}</span>
        </span>
        <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold ${chip.cls}`}>{chip.label}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="border-t border-slate-100 bg-slate-50/60 p-2.5">
          {loading && <div className="flex justify-center py-4 text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /></div>}
          {!loading && preview && !preview.text && (
            <p className="rounded-lg bg-amber-50 p-2 text-[11.5px] font-semibold text-amber-800">{preview.empty ?? 'Nothing to send'}</p>
          )}
          {!loading && preview?.text != null && preview.text !== '' && (
            <>
              <div className="mb-1.5 max-h-44 overflow-y-auto rounded-lg bg-[#d9fdd3] p-2 text-[12px] leading-snug text-slate-800 shadow-inner">
                <WaText text={text} />
              </div>
              <textarea value={text} onChange={e => setText(e.target.value)} rows={4}
                className="w-full rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11.5px] outline-none focus:border-emerald-300" />
              {preview.extraFiles > 0 && (
                <p className="mt-1 text-[10.5px] text-slate-500">{preview.extraFiles} ticket/voucher file{preview.extraFiles > 1 ? 's' : ''} are not sent from here. Send them from the booking page if needed.</p>
              )}
              {isDoc && (
                <label className="mt-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
                  <input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} className="accent-emerald-600" />
                  <Paperclip className="h-3.5 w-3.5" /> Attach {preview.attachment ?? 'the PDF'} (text becomes its caption)
                </label>
              )}
              <div className="mt-2 flex items-center gap-1.5">
                <button onClick={loadPreview} title="Rebuild from the booking" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-emerald-600">
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
                <button onClick={send} disabled={!target || !canSend || sending || (!text.trim() && !(isDoc && attach))}
                  title={!target ? 'Open and link the guest chat first' : undefined}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 py-2 text-[12.5px] font-bold text-white shadow-sm hover:bg-emerald-600 disabled:bg-slate-300">
                  {sending ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Sending…</> : <><Send className="h-3.5 w-3.5" /> {target ? `Send to ${target.chat.name}` : 'Open & link a chat to send'}</>}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
