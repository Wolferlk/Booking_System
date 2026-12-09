'use client'

/**
 * "Booking amended after the agenda was confirmed" — the alert the team sees
 * when a TE-confirmed (locked) agenda's booking moved afterwards. Shows who
 * confirmed the agenda, every unreviewed change, whether the confirmer was
 * emailed, and a Mark reviewed button for TE / admins.
 * See lib/agenda-amendment-alert.ts.
 *
 * Self-loading (booking page) or fed by the seal card (`view` + `onView`).
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { AlertTriangle, CheckCheck, ChevronDown, ChevronUp, Mail, MailWarning, ArrowRight } from 'lucide-react'
import type { AgendaSeal } from '@/lib/agenda-confirm'

interface SealView { seal: AgendaSeal; canSeal: boolean; drifted: boolean; currentCount: number }

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

export default function AgendaAmendmentAlert({
  bookingRef, view: given, onView, showChartLink = false, compact = false,
}: {
  bookingRef: string
  view?: SealView | null
  onView?: (v: SealView) => void
  /** Booking page: link to the Movement Chart. */
  showChartLink?: boolean
  /** Inside the seal card: no outer border/rounding. */
  compact?: boolean
}) {
  const [own, setOwn] = useState<SealView | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [open, setOpen] = useState(true)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/agenda/confirm`, { cache: 'no-store' })
      const json = await res.json()
      if (json.success) setOwn(json.data)
    } catch { /* optional banner */ }
  }, [bookingRef])

  useEffect(() => { if (given === undefined) void load() }, [given, load])

  const view = given === undefined ? own : given
  if (!view?.seal?.sealed) return null
  const pending = (view.seal.amendments ?? []).filter(a => !a.reviewedAt)
  if (!pending.length) return null
  const confirmer = view.seal.by?.name ?? 'Travel Experience'

  async function review() {
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/agenda/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'review', note }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed')
      setNote('')
      if (onView) onView(json.data); else setOwn(json.data)
      toast.success('Marked reviewed', { description: 'The agenda stays confirmed and locked as it is.' })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={compact
      ? 'border-t border-amber-300 bg-amber-50'
      : 'overflow-hidden rounded-xl border border-amber-300 bg-amber-50 shadow-sm'}>
      <div className="flex flex-wrap items-start gap-3 px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white shadow">
          <AlertTriangle className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-amber-900">
            Booking amended after the agenda was confirmed — please review
          </p>
          <p className="mt-0.5 text-xs text-amber-800">
            Agenda confirmed &amp; locked by <span className="font-semibold">{confirmer}</span>
            {view.seal.at && <> · {when(view.seal.at)}</>}.
            {' '}{pending.length} change{pending.length === 1 ? '' : 's'} since then; the chart was <b>not</b> updated automatically.
          </p>
        </div>
        <button type="button" onClick={() => setOpen(v => !v)}
          className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100">
          {open ? 'Hide' : 'Show'} changes {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
      </div>

      {open && (
        <ul className="divide-y divide-amber-200 border-t border-amber-200 bg-white/70 text-xs">
          {pending.map(a => (
            <li key={a.id} className="px-4 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">{a.source}</span>
                <span className="min-w-0 flex-1 font-medium text-slate-800">{a.summary}</span>
                <span className="shrink-0 text-[10px] text-slate-400">
                  {a.by ? `${a.by} · ` : ''}{a.times > 1 ? `${a.times}× · ` : ''}{ago(a.lastAt)}
                </span>
              </div>
              {(a.changes ?? []).length > 0 && (
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 pl-1 text-[11px] text-slate-600">
                  {(a.changes ?? []).slice(0, 8).map((c, i) => (
                    <span key={i}>
                      <span className="text-slate-400">{c.field}:</span>{' '}
                      <span className="text-slate-400 line-through">{c.from || '—'}</span>{' '}
                      <ArrowRight className="inline h-3 w-3 text-slate-400" />{' '}
                      <span className="font-semibold">{c.to || '—'}</span>
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-1 text-[10px]">
                {a.emailedAt ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <Mail className="h-3 w-3" /> Review email sent to {(a.emailedTo ?? []).join(', ')} · {ago(a.emailedAt)}
                  </span>
                ) : a.emailError ? (
                  <span className="inline-flex items-center gap-1 text-slate-500" title={a.emailError}>
                    <MailWarning className="h-3 w-3" /> No email sent — {a.emailError}
                  </span>
                ) : (
                  <span className="text-slate-400">Review email on its way…</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-amber-200 px-4 py-2">
        {view.canSeal ? (
          <>
            <input
              value={note}
              onChange={e => setNote(e.target.value)}
              maxLength={300}
              placeholder="Review note (optional) — e.g. checked, agenda still right"
              className="min-w-[220px] flex-1 rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
            />
            <button type="button" disabled={busy} onClick={() => void review()}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
              <CheckCheck className="h-3.5 w-3.5" /> {busy ? 'Saving…' : 'Mark reviewed — agenda still right'}
            </button>
          </>
        ) : (
          <span className="text-[11px] text-amber-800">Travel Experience reviews this. {confirmer} has been asked to by email.</span>
        )}
        <span className="text-[11px] text-amber-700">Needs a change? Slide the seal back on the Movement Chart, edit, and confirm again.</span>
        {showChartLink && (
          <Link href={`/dashboard/bookings/${encodeURIComponent(bookingRef)}/agenda`}
            className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:underline">
            Open Movement Chart <ArrowRight className="h-3 w-3" />
          </Link>
        )}
      </div>
    </div>
  )
}
