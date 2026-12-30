'use client'

/**
 * Operations Board → "Call request not sent" bar with a bulk send.
 *
 * Lists the rows in view whose WhatsApp call request reads "Not sent" (never
 * went out, or the send failed), lets the desk untick any, and sends the same
 * request the booking page's "Send Allow request" button sends. The server
 * re-checks every booking before sending (lib/bulk-call-requests.ts).
 */
import { useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { AnimatePresence, motion } from 'framer-motion'
import { toast } from 'sonner'
import { PhoneOff, Send, Loader2, ChevronDown, CheckCircle2, MinusCircle, XCircle, ShieldCheck } from 'lucide-react'
import { cn, formatDate } from '@/lib/utils'
import type { OpsDayRow } from '@/lib/reports/ops-day-data'
import { callApplies } from '@/lib/reports/ops-board-states'
import { GUEST_AUTOMATION_ROLES } from '@/lib/guest-automation-roles'

const MAX = 40

type Result = { bookingRef: string; status: 'sent' | 'already-allowed' | 'skipped' | 'failed'; detail: string }

/** A row whose call request should go out but has not. */
export function callRequestNotSent(r: OpsDayRow): boolean {
  return !r.cancelled && callApplies(r) && !r.testFile && r.call.approval === 'not_requested'
}

const RESULT_UI: Record<Result['status'], { icon: typeof CheckCircle2; cls: string; label: string }> = {
  sent:              { icon: CheckCircle2, cls: 'text-emerald-600', label: 'Sent' },
  'already-allowed': { icon: ShieldCheck,  cls: 'text-emerald-600', label: 'Already allowed' },
  skipped:           { icon: MinusCircle,  cls: 'text-slate-400',   label: 'Skipped' },
  failed:            { icon: XCircle,      cls: 'text-rose-600',    label: 'Failed' },
}

export function BulkCallRequestBar({ rows, onDone }: { rows: OpsDayRow[]; onDone: () => void }) {
  const { data: session } = useSession()
  const canSend = GUEST_AUTOMATION_ROLES.includes((session?.user as { role?: string } | undefined)?.role ?? '')
  const pending = useMemo(() => rows.filter(callRequestNotSent), [rows])
  const [open, setOpen] = useState(false)
  const [unticked, setUnticked] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Result[] | null>(null)

  const chosen = pending.filter(r => !unticked.has(r.bookingRef)).slice(0, MAX)
  if (pending.length === 0 && !results) return null

  const toggle = (ref: string) => setUnticked(prev => {
    const next = new Set(prev)
    if (next.has(ref)) next.delete(ref); else next.add(ref)
    return next
  })

  const send = async () => {
    setBusy(true); setConfirming(false)
    try {
      const res = await fetch('/api/accounts/report/ops/call-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refs: chosen.map(r => r.bookingRef) }),
      })
      const j = await res.json()
      if (!j.success) { toast.error(j.error ?? 'Could not send call requests'); return }
      setResults(j.data.results as Result[])
      setUnticked(new Set())
      toast.success(j.message ?? 'Done')
      onDone()
    } catch {
      toast.error('Network error — nothing was confirmed. Check the results before trying again.')
    } finally { setBusy(false) }
  }

  const counts = results?.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {} as Record<string, number>)

  return (
    <div className="rounded-2xl border border-rose-200 bg-gradient-to-r from-rose-50 via-white to-white">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-600 text-white"><PhoneOff className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-slate-900">
            {pending.length > 0
              ? <>{pending.length} booking{pending.length === 1 ? '' : 's'} in view — WhatsApp call request <span className="text-rose-700">not sent</span></>
              : 'Call requests'}
          </p>
          <p className="text-[11px] text-slate-500">
            The AI cannot call these guests until they tap Allow on the request. Cancelled, flight{rows.some(r => r.hotelOnly && !r.flightOnly && !callApplies(r)) ? ', Hotel Only' : ''} and test files are left out.
          </p>
        </div>
        {pending.length > 0 && (
          <button type="button" onClick={() => setOpen(o => !o)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
            {open ? 'Hide list' : 'Review list'}
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
          </button>
        )}
        {canSend && pending.length > 0 && !confirming && (
          <button type="button" disabled={busy || chosen.length === 0} onClick={() => setConfirming(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {busy ? `Sending ${chosen.length}…` : `Send ${chosen.length} call request${chosen.length === 1 ? '' : 's'}`}
          </button>
        )}
        {canSend && confirming && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5">
            <span className="text-[11px] text-rose-800">
              Send a WhatsApp call request to <strong>{chosen.length}</strong> guest{chosen.length === 1 ? '' : 's'}?
            </span>
            <button type="button" onClick={() => setConfirming(false)} className="px-1.5 text-[11px] text-slate-500 hover:text-slate-700">Cancel</button>
            <button type="button" onClick={() => void send()}
              className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700">Yes, send</button>
          </div>
        )}
        {!canSend && pending.length > 0 && (
          <span className="text-[11px] text-slate-400">Ground / TE / admin desks can send these.</span>
        )}
      </div>

      {pending.length > MAX && canSend && (
        <p className="px-4 pb-2 text-[11px] text-amber-700">At most {MAX} go per send — the first {MAX} ticked are sent; send again for the rest.</p>
      )}

      <AnimatePresence initial={false}>
        {open && pending.length > 0 && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden border-t border-rose-100">
            <div className="max-h-72 overflow-y-auto px-4 py-2">
              <table className="w-full text-[11px]">
                <thead className="text-left text-[10px] uppercase tracking-wide text-slate-400">
                  <tr><th className="w-6 py-1" /><th>Booking</th><th>Lead guest</th><th>Country</th><th>Arrival</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {pending.map(r => (
                    <tr key={r.bookingRef} className="border-t border-slate-100">
                      <td className="py-1">
                        <input type="checkbox" disabled={!canSend || busy} checked={!unticked.has(r.bookingRef)} onChange={() => toggle(r.bookingRef)}
                          aria-label={`Include ${r.bookingRef}`} className="h-3.5 w-3.5 accent-rose-600" />
                      </td>
                      <td className="font-semibold">
                        <a href={`/dashboard/bookings/${encodeURIComponent(r.bookingRef)}`} target="_blank" rel="noreferrer" className="text-sky-700 hover:underline">{r.bookingRef}</a>
                      </td>
                      <td className="text-slate-700">{r.leadPassenger ?? '—'}</td>
                      <td className="text-slate-500">{r.countryLabel}</td>
                      <td className="text-slate-500">{formatDate(r.arrivalDate)}</td>
                      <td className="text-slate-500">{r.statusLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {results && (
        <div className="border-t border-rose-100 px-4 py-2">
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span className="font-bold text-slate-700">Last send:</span>
            {(Object.keys(RESULT_UI) as Result['status'][]).filter(k => counts?.[k]).map(k => (
              <span key={k} className={cn('font-semibold', RESULT_UI[k].cls)}>{counts![k]} {RESULT_UI[k].label.toLowerCase()}</span>
            ))}
            <button type="button" onClick={() => setResults(null)} className="ml-auto text-slate-400 hover:text-slate-600">Dismiss</button>
          </div>
          <ul className="mt-1.5 max-h-48 space-y-0.5 overflow-y-auto">
            {results.map(r => {
              const ui = RESULT_UI[r.status]
              const Icon = ui.icon
              return (
                <li key={r.bookingRef} className="flex items-start gap-1.5 text-[11px]">
                  <Icon className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', ui.cls)} />
                  <span className="font-semibold text-slate-800">{r.bookingRef}</span>
                  <span className="text-slate-500">— {r.detail}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
