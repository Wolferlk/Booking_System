'use client'

/**
 * Public supplier confirmation page — opened from the booking request email.
 * No login: the token in the URL is the key (only its hash is stored). The
 * supplier confirms each part with their own confirmation number, or says they
 * cannot do it and why. Bilingual, phone-first. See lib/vn-services/requests.ts.
 */
import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  BedDouble, Bus, BusFront, CalendarDays, Check, CheckCircle2, Clock, Loader2, Ship, Ticket, Users, UtensilsCrossed, X, XCircle,
  type LucideIcon,
} from 'lucide-react'
import type { PartAnswer, PublicRequestView, ServiceKind } from '@/lib/vn-services/shared'

const ICON: Record<ServiceKind, LucideIcon> = {
  SIC: BusFront, TRANSPORT: Bus, RESTAURANT: UtensilsCrossed, HOTEL: BedDouble, DAY_CRUISE: Ship, TICKET: Ticket,
}

const dateLabel = (iso: string | null) => {
  if (!iso) return ''
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

interface Draft { answer: PartAnswer | null; ref: string; note: string }

export default function SupplierConfirmPage() {
  const { token } = useParams<{ token: string }>()
  const [view, setView] = useState<PublicRequestView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [done, setDone] = useState<{ allConfirmed: boolean } | null>(null)

  useEffect(() => {
    fetch(`/api/public/vn-service-confirm/${encodeURIComponent(token)}`)
      .then(r => r.json())
      .then(j => {
        if (!j.success) { setError(j.error || 'This link is not valid'); return }
        const v = j.data as PublicRequestView
        setView(v)
        setName(v.responderName ?? '')
        setDrafts(Object.fromEntries(v.parts.map(p => [p.id, {
          answer: p.response?.answer ?? null,
          ref: p.response?.ref ?? p.confirmationRef ?? '',
          note: p.response?.note ?? '',
        }])))
      })
      .catch(() => setError('Could not open this page — please reply to the email instead'))
  }, [token])

  const live = useMemo(() => view?.parts.filter(p => !p.cancelled) ?? [], [view])
  const answered = live.filter(p => drafts[p.id]?.answer).length
  const set = (id: string, patch: Partial<Draft>) => setDrafts(d => ({ ...d, [id]: { ...d[id], ...patch } }))

  async function submit() {
    if (!view) return
    setFormError(null)
    if (!name.trim()) { setFormError('Vui lòng nhập tên của bạn / Please enter your name'); return }
    const answers = live.filter(p => drafts[p.id]?.answer).map(p => ({
      serviceId: p.id, answer: drafts[p.id].answer, ref: drafts[p.id].ref || null, note: drafts[p.id].note || null,
    }))
    if (!answers.length) { setFormError('Vui lòng xác nhận ít nhất một dịch vụ / Please answer at least one service'); return }
    if (answers.some(a => a.answer === 'DECLINED' && !a.note)) { setFormError('Vui lòng ghi lý do / Please give a reason for each service you cannot do'); return }
    setBusy(true)
    try {
      const res = await fetch(`/api/public/vn-service-confirm/${encodeURIComponent(token)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, note, answers }),
      })
      const j = await res.json()
      if (!j.success) { setFormError(j.error || 'Could not send'); return }
      setDone({ allConfirmed: answers.length === live.length && answers.every(a => a.answer === 'CONFIRMED') })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      setFormError('Could not send — please check your connection and try again')
    } finally {
      setBusy(false)
    }
  }

  if (error) {
    return (
      <Shell>
        <div className="rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
          <XCircle className="mx-auto mb-3 h-10 w-10 text-rose-400" />
          <p className="font-semibold text-slate-800">{error}</p>
          <p className="mt-1 text-sm text-slate-500">Vui lòng trả lời email đặt dịch vụ. / Please reply to the booking email.</p>
        </div>
      </Shell>
    )
  }
  if (!view) return <Shell><div className="flex justify-center py-24"><Loader2 className="h-8 w-8 animate-spin text-emerald-600" /></div></Shell>

  if (done) {
    return (
      <Shell>
        <div className="rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
          <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
            <CheckCircle2 className="h-9 w-9 text-emerald-600" />
          </span>
          <h2 className="text-xl font-bold text-slate-900">Cảm ơn! / Thank you!</h2>
          <p className="mt-2 text-slate-600">
            {done.allConfirmed
              ? 'Tất cả dịch vụ đã được xác nhận. / All services are confirmed.'
              : 'Câu trả lời của bạn đã được gửi. / Your answer has been sent to our team.'}
          </p>
          <p className="mt-1 text-sm text-slate-400">{view.sender} · Tour code {view.bookingRef}</p>
          <button onClick={() => setDone(null)} className="mt-6 text-sm font-medium text-emerald-700 hover:underline">
            Sửa câu trả lời / Change my answer
          </button>
        </div>
      </Shell>
    )
  }

  return (
    <Shell>
      {/* Booking */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
        <div className="bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-4 text-white">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/80">{view.sender} · Xác nhận đặt dịch vụ</p>
          <h1 className="mt-0.5 text-lg font-bold">Booking request for {view.providerName}</h1>
          <p className="mt-2 inline-flex rounded-md bg-yellow-300 px-2 py-0.5 text-sm font-bold text-slate-900">Tour code {view.bookingRef}</p>
        </div>
        <div className="grid grid-cols-1 gap-3 px-5 py-4 text-sm sm:grid-cols-3">
          <Info label="Tên khách / Guest">{view.leadName ? `${view.leadName} (Lead)` : '—'}</Info>
          <Info label="Số khách / Guests"><Users className="mr-1 inline h-3.5 w-3.5 text-slate-400" />{view.paxLabel}</Info>
          {view.childAges && <Info label="Tuổi trẻ em / Child age">{view.childAges}</Info>}
        </div>
        {view.note && <p className="mx-5 mb-4 whitespace-pre-line rounded-lg border-l-4 border-orange-400 bg-orange-50 px-3 py-2 text-sm text-slate-700">{view.note}</p>}
        {view.respondedAt && (
          <p className="mx-5 mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
            Đã trả lời bởi / Answered by <b>{view.responderName}</b> · {new Date(view.respondedAt).toLocaleString()} — you can change your answer below.
          </p>
        )}
        {view.expired && (
          <p className="mx-5 mb-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
            Liên kết đã hết hạn. Vui lòng trả lời email. / This link has expired — please reply to the email.
          </p>
        )}
      </div>

      {/* Parts */}
      <div className="mt-4 flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-700">Dịch vụ / Services · {answered}/{live.length}</p>
        {!view.expired && live.length > 1 && (
          <button onClick={() => live.forEach(p => set(p.id, { answer: 'CONFIRMED' }))}
            className="flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700">
            <Check className="h-3.5 w-3.5" /> Xác nhận tất cả / Confirm all
          </button>
        )}
      </div>

      <div className="mt-2 space-y-3">
        {view.parts.map(p => {
          const Icon = ICON[p.kind]
          const d = drafts[p.id] ?? { answer: null, ref: '', note: '' }
          return (
            <div key={p.id} className={`overflow-hidden rounded-2xl bg-white shadow-sm ring-1 transition-all ${
              p.cancelled ? 'opacity-50 ring-slate-200' : d.answer === 'CONFIRMED' ? 'ring-2 ring-emerald-400' : d.answer === 'DECLINED' ? 'ring-2 ring-rose-300' : 'ring-slate-200'}`}>
              <div className="flex gap-3 p-4">
                <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-slate-100"><Icon className="h-5 w-5 text-slate-600" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{p.kindVi} / {p.kindLabel}</p>
                  <p className="font-semibold text-slate-900">{p.quantity > 1 && p.kind === 'TICKET' ? `${p.quantity}× ` : ''}{p.title}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
                    <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                      {p.kind === 'HOTEL' ? `${dateLabel(p.serviceDate)} → ${dateLabel(p.endDate)}` : dateLabel(p.serviceDate)}</span>
                    {p.kind !== 'HOTEL' && p.timeFrom && <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5 text-slate-400" />{p.timeFrom}{p.timeTo ? ` – ${p.timeTo}` : ''}</span>}
                    <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5 text-slate-400" />{p.pax}</span>
                  </p>
                  {p.details.length > 0 && (
                    <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
                      {p.details.map(x => (
                        <div key={x.en} className="flex gap-1"><dt className="text-slate-400">{x.vi} / {x.en}:</dt><dd className="font-medium text-slate-700">{x.value}</dd></div>
                      ))}
                    </dl>
                  )}
                  {p.notes && <p className="mt-2 text-xs text-slate-500">Ghi chú / Note: {p.notes}</p>}
                  {p.cancelled && <p className="mt-2 text-xs font-semibold text-rose-600">Đã huỷ / Cancelled — no action needed</p>}
                </div>
              </div>

              {!p.cancelled && !view.expired && (
                <div className="border-t border-slate-100 bg-slate-50/60 p-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => set(p.id, { answer: d.answer === 'CONFIRMED' ? null : 'CONFIRMED' })}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all ${
                        d.answer === 'CONFIRMED' ? 'border-emerald-500 bg-emerald-500 text-white shadow' : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300'}`}>
                      <Check className="h-4 w-4" /> Xác nhận / Confirm
                    </button>
                    <button onClick={() => set(p.id, { answer: d.answer === 'DECLINED' ? null : 'DECLINED' })}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all ${
                        d.answer === 'DECLINED' ? 'border-rose-500 bg-rose-500 text-white shadow' : 'border-slate-200 bg-white text-slate-700 hover:border-rose-300'}`}>
                      <X className="h-4 w-4" /> Không thể / Can&apos;t do
                    </button>
                  </div>
                  {d.answer === 'CONFIRMED' && (
                    <input value={d.ref} onChange={e => set(p.id, { ref: e.target.value })}
                      placeholder="Mã xác nhận (không bắt buộc) / Confirmation no. (optional)"
                      className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100" />
                  )}
                  {d.answer === 'DECLINED' && (
                    <textarea value={d.note} onChange={e => set(p.id, { note: e.target.value })} rows={2}
                      placeholder="Lý do / Reason (e.g. fully booked, suggest another time)"
                      className="mt-2 w-full rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-sm focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100" />
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {!view.expired && (
        <div className="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Tên người xác nhận / Your name *</label>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Ms. Mến – Điều hành"
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100" />
          <label className="mt-3 block text-xs font-semibold uppercase tracking-wide text-slate-500">Ghi chú / Note (optional)</label>
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
            placeholder="Giờ đón chính xác, tên HDV… / Exact pickup time, guide name…"
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100" />
          {formError && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{formError}</p>}
          <button onClick={submit} disabled={busy}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-base font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-60">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />}
            Gửi xác nhận / Send confirmation
          </button>
        </div>
      )}
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-gradient-to-b from-emerald-50 via-slate-50 to-slate-100 px-3 py-6 sm:py-10">
      <div className="mx-auto max-w-2xl">{children}</div>
      <p className="mt-8 text-center text-[11px] text-slate-400">Secure link · do not forward / Liên kết bảo mật · không chuyển tiếp</p>
    </main>
  )
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="font-medium text-slate-800">{children}</p>
    </div>
  )
}
