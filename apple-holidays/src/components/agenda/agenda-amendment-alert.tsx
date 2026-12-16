'use client'

/**
 * "Booking amended after the agenda was confirmed" — on the booking page and
 * inside the Movement Chart seal card. See lib/agenda-amendment-alert.ts.
 *
 * Two steps, in order:
 *   1. NEW (amber, loud) — what changed, who confirmed the agenda, the mails
 *      sent. Travel Experience / admins press **Acknowledge**. Until then the
 *      desk popup, side notifications and All Bookings poster keep showing it.
 *   2. UPDATE (indigo) — acknowledged; now bring things up to date:
 *        · Review the Apple System update (opens the booking page's "Fetch
 *          Data from API" review — nothing applies without a tick and Apply)
 *        · Unlock & update the agenda (slides the seal back; confirm again after)
 *        · Done — agenda still right (closes it)
 *      Re-confirming the agenda closes it too.
 *
 * Self-loading (booking page) or fed by the seal card (`view` + `onView`).
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  AlertTriangle, CheckCheck, ChevronDown, ChevronUp, Mail, MailWarning, ArrowRight,
  Eye, RefreshCw, Unlock, CloudDownload, Users,
} from 'lucide-react'
import type { AgendaSeal } from '@/lib/agenda-confirm'

interface SealView {
  seal: AgendaSeal
  canSeal: boolean
  drifted: boolean
  currentCount: number
  asPending?: { at: string; changed: string[]; reason: string | null } | null
}

/** Booking page listens for this and opens the Apple System review. */
export const AS_REVIEW_EVENT = 'ops:as-review'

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
  bookingRef, view: given, onView, showChartLink = false, compact = false, onAsReview,
}: {
  bookingRef: string
  view?: SealView | null
  onView?: (v: SealView) => void
  /** Booking page: link to the Movement Chart. */
  showChartLink?: boolean
  /** Inside the seal card: no outer border/rounding. */
  compact?: boolean
  /** Booking page: open the Apple System review in place. Elsewhere it links there. */
  onAsReview?: () => void
}) {
  const router = useRouter()
  const [own, setOwn] = useState<SealView | null>(null)
  const [busy, setBusy] = useState<null | 'ack' | 'review' | 'release'>(null)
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
  const fresh = pending.filter(a => !a.ackedAt)
  const acked = fresh.length === 0
  const ackedBy = pending.find(a => a.ackedAt)
  const confirmer = view.seal.by?.name ?? 'Travel Experience'
  const chartHref = `/dashboard/bookings/${encodeURIComponent(bookingRef)}/agenda`

  async function act(action: 'ack' | 'review' | 'release') {
    setBusy(action)
    try {
      const body = action === 'release'
        ? { action, reason: `Update after amendment: ${pending[0]?.summary ?? 'booking changed'}`.slice(0, 300) }
        : { action, note }
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/agenda/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed')
      setNote('')
      if (onView) onView(json.data); else setOwn(json.data)
      if (action === 'ack') {
        toast.success('Acknowledged', { description: 'Now update: review the Apple System update and / or the agenda.' })
      } else if (action === 'review') {
        toast.success('Done', { description: 'The agenda stays confirmed and locked as it is.' })
      } else {
        toast.success('Agenda unlocked for the update', { description: 'Edit the chart, then slide to confirm it again.' })
        // From the booking page, go to the chart; on the chart the seal card already shows it unlocked.
        if (!onView) router.push(chartHref)
      }
      window.dispatchEvent(new CustomEvent('ops:amendments-changed'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed')
    } finally {
      setBusy(null)
    }
  }

  function asReview() {
    if (onAsReview) { onAsReview(); return }
    router.push(`/dashboard/bookings/${encodeURIComponent(bookingRef)}?asReview=1`)
  }

  const tone = acked
    ? { wrap: 'border-indigo-300 bg-indigo-50', line: 'border-indigo-200', divide: 'divide-indigo-100', title: 'text-indigo-900', sub: 'text-indigo-800', chip: 'bg-indigo-100 text-indigo-800', icon: 'bg-indigo-600' }
    : { wrap: 'border-amber-300 bg-amber-50', line: 'border-amber-200', divide: 'divide-amber-200', title: 'text-amber-900', sub: 'text-amber-800', chip: 'bg-amber-100 text-amber-800', icon: 'bg-amber-500 animate-pulse' }

  return (
    <div className={compact
      ? `border-t ${tone.wrap}`
      : `overflow-hidden rounded-xl border shadow-sm ${tone.wrap}`}>
      <div className="flex flex-wrap items-start gap-3 px-4 py-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow ${tone.icon}`}>
          {acked ? <RefreshCw className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-bold ${tone.title}`}>
            {acked
              ? 'Acknowledged — now update the booking / agenda'
              : 'Booking amended after the agenda was confirmed — acknowledge it'}
          </p>
          <p className={`mt-0.5 text-xs ${tone.sub}`}>
            Agenda confirmed &amp; locked by <span className="font-semibold">{confirmer}</span>
            {view.seal.at && <> · {when(view.seal.at)}</>}.
            {' '}{pending.length} change{pending.length === 1 ? '' : 's'} since then; the chart was <b>not</b> updated automatically.
            {acked && ackedBy?.ackedBy?.name && <> Acknowledged by <b>{ackedBy.ackedBy.name}</b> · {when(ackedBy.ackedAt)}{ackedBy.ackNote ? ` — “${ackedBy.ackNote}”` : ''}.</>}
          </p>
          {/* Step tracker */}
          <ol className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
            <li className="rounded-full bg-white px-2 py-0.5 text-emerald-700 ring-1 ring-emerald-200">✓ Amended &amp; mailed</li>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <li className={`rounded-full px-2 py-0.5 ring-1 ${acked ? 'bg-white text-emerald-700 ring-emerald-200' : 'bg-amber-500 text-white ring-amber-500'}`}>{acked ? '✓ ' : '1 · '}Acknowledge</li>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <li className={`rounded-full px-2 py-0.5 ring-1 ${acked ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-400 ring-slate-200'}`}>2 · Update</li>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <li className="rounded-full bg-white px-2 py-0.5 text-slate-400 ring-1 ring-slate-200">3 · Done / re-confirm</li>
          </ol>
        </div>
        <button type="button" onClick={() => setOpen(v => !v)}
          className={`inline-flex items-center gap-1 rounded-full border bg-white px-2.5 py-1 text-[11px] font-semibold hover:bg-white/60 ${tone.line} ${tone.sub}`}>
          {open ? 'Hide' : 'Show'} changes {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
      </div>

      {open && (
        <ul className={`divide-y border-t bg-white/70 text-xs ${tone.divide} ${tone.line}`}>
          {pending.map(a => (
            <li key={a.id} className="px-4 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${tone.chip}`}>{a.source}</span>
                {!a.ackedAt && <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">New</span>}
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
              <div className="mt-1 flex flex-wrap gap-x-3 text-[10px]">
                {a.emailedAt ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <Mail className="h-3 w-3" /> Review mail to {(a.emailedTo ?? []).join(', ')} · {ago(a.emailedAt)}
                  </span>
                ) : a.emailError ? (
                  <span className="inline-flex items-center gap-1 text-slate-500" title={a.emailError}>
                    <MailWarning className="h-3 w-3" /> No review mail — {a.emailError}
                  </span>
                ) : (
                  <span className="text-slate-400">Review mail on its way…</span>
                )}
                {a.teamMailedAt ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700" title={(a.teamMailedTo ?? []).join(', ')}>
                    <Users className="h-3 w-3" /> Team mailed ({(a.teamMailedTo ?? []).length}) · {ago(a.teamMailedAt)}
                  </span>
                ) : a.teamMailNote ? (
                  <span className="inline-flex items-center gap-1 text-slate-500" title={a.teamMailNote}>
                    <Users className="h-3 w-3" /> Team mail: {a.teamMailNote}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Step 1 — acknowledge */}
      {!acked && (
        <div className={`flex flex-wrap items-center gap-2 border-t px-4 py-2 ${tone.line}`}>
          {view.canSeal ? (
            <>
              <input
                value={note}
                onChange={e => setNote(e.target.value)}
                maxLength={300}
                placeholder="Note (optional) — e.g. seen, will update after the agent confirms"
                className="min-w-[220px] flex-1 rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
              />
              <button type="button" disabled={!!busy} onClick={() => void act('ack')}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50">
                <Eye className="h-3.5 w-3.5" /> {busy === 'ack' ? 'Saving…' : 'Acknowledge'}
              </button>
            </>
          ) : (
            <span className="text-[11px] text-amber-800">Travel Experience acknowledges this. {confirmer} and the team have been mailed.</span>
          )}
          <span className="text-[11px] text-amber-700">After acknowledging you can update the booking and the agenda.</span>
          {showChartLink && (
            <Link href={chartHref} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:underline">
              Open Movement Chart <ArrowRight className="h-3 w-3" />
            </Link>
          )}
        </div>
      )}

      {/* Step 2 — update */}
      {acked && (
        <div className={`border-t px-4 py-3 ${tone.line}`}>
          <div className="grid gap-2 sm:grid-cols-3">
            <button type="button" onClick={asReview}
              className="group flex items-start gap-2 rounded-lg border border-indigo-200 bg-white p-2.5 text-left hover:border-indigo-400 hover:shadow-sm">
              <CloudDownload className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  Review Apple System update
                  {view.asPending && <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">Waiting</span>}
                </span>
                <span className="mt-0.5 block text-[10.5px] text-slate-500">
                  {view.asPending
                    ? `Held back${view.asPending.changed.length ? `: ${view.asPending.changed.slice(0, 4).join(', ')}` : ''} — tick what to take, then Apply.`
                    : 'Pull the latest from Apple System and pick what to take. Nothing applies without Apply.'}
                </span>
              </span>
            </button>
            <button type="button" disabled={!view.canSeal || !!busy} onClick={() => void act('release')}
              className="group flex items-start gap-2 rounded-lg border border-indigo-200 bg-white p-2.5 text-left hover:border-indigo-400 hover:shadow-sm disabled:opacity-50">
              <Unlock className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
              <span className="min-w-0">
                <span className="block text-xs font-bold text-slate-800">{busy === 'release' ? 'Unlocking…' : 'Unlock & update agenda'}</span>
                <span className="mt-0.5 block text-[10.5px] text-slate-500">Slides the seal back so the chart can be edited. Confirm it again when done.</span>
              </span>
            </button>
            <button type="button" disabled={!view.canSeal || !!busy} onClick={() => void act('review')}
              className="group flex items-start gap-2 rounded-lg border border-emerald-200 bg-white p-2.5 text-left hover:border-emerald-400 hover:shadow-sm disabled:opacity-50">
              <CheckCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span className="min-w-0">
                <span className="block text-xs font-bold text-slate-800">{busy === 'review' ? 'Saving…' : 'Done — agenda still right'}</span>
                <span className="mt-0.5 block text-[10.5px] text-slate-500">Nothing on the chart needs to change. Closes the alert, keeps the lock.</span>
              </span>
            </button>
          </div>
          {showChartLink && (
            <div className="mt-2 text-right">
              <Link href={chartHref} className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-800 hover:underline">
                Open Movement Chart <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
