'use client'

/**
 * The Activity Only control: the button, the confirmation and the banner.
 *
 * Built like `flight-only-control.tsx`, in violet. Marking a file Activity Only
 * waives hotels, hotel reconfirmation and flights. The confirmation shows what
 * is waived and what stays on: agenda, drivers, tickets, client
 * reconfirmation and QC.
 *
 * The rules live in `@/lib/activity-only`; this file only renders them.
 */
import { useState } from 'react'
import { toast } from 'sonner'
import {
  FerrisWheel, Undo2, Loader2, Sparkles, ClipboardList, Car, Ticket, PhoneCall, ShieldCheck, Receipt, BellOff,
} from 'lucide-react'
import Modal from '@/components/ui/modal'
import Button from '@/components/ui/button'
import { ACTIVITY_ONLY_LABEL, ACTIVITY_ONLY_WAIVED } from '@/lib/activity-only'

export interface ActivityOnlyState {
  activityOnly?: boolean | null
  activityOnlyAt?: string | null
  activityOnlyBy?: string | null
  activityOnlyNote?: string | null
}

/** What an Activity Only booking keeps. */
const KEPT: { icon: typeof FerrisWheel; label: string; why: string }[] = [
  { icon: ClipboardList, label: 'Tour agenda',           why: 'The activities still need a movement chart' },
  { icon: Car,           label: 'Drivers & allocation',  why: 'Transfers to and from activities still run' },
  { icon: Ticket,        label: 'Tickets',               why: 'Entrances and excursions are still issued' },
  { icon: PhoneCall,     label: 'Client reconfirmation', why: 'The guest is still called before the tour' },
  { icon: ShieldCheck,   label: 'QC1 / QC2',             why: 'The operation is still checked' },
  { icon: Receipt,       label: 'P&L and payments',      why: 'Costed and settled as normal' },
]

function stamp(at?: string | null): string {
  if (!at) return ''
  const d = new Date(at)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

// ─── Button + confirmation ────────────────────────────────────────────────────

export function ActivityOnlyButton({
  bookingRef, state, disabled, otherMark, onChanged,
}: {
  bookingRef: string
  state: ActivityOnlyState
  /** True for roles that may look but not decide. */
  disabled?: boolean
  /** The booking is Hotel Only or Flight Only: the marks never sit together. */
  otherMark?: boolean
  onChanged: () => void | Promise<void>
}) {
  const on = state.activityOnly === true
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    try {
      const res = await fetch(`/api/bookings/${bookingRef}/activity-only`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activityOnly: !on, note }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Could not save')
      toast.success(json.message ?? (on ? 'Activity Only removed' : 'Marked as Activity Only'))
      setOpen(false)
      setNote('')
      await onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  if (disabled) return null
  // A Hotel Only or Flight Only file offers no Activity Only button. The
  // operator lifts that mark first.
  if (otherMark && !on) return null

  return (
    <>
      <button
        onClick={() => { setNote(''); setOpen(true) }}
        className={`btn btn-sm flex items-center gap-1.5 ${
          on
            ? 'bg-violet-600 text-white border border-violet-700 hover:bg-violet-700'
            : 'bg-violet-50 text-violet-800 border border-violet-300 hover:bg-violet-100'
        }`}
        title={on
          ? 'This booking is activities only — click to bring hotels and flights back'
          : 'Activities only — waive hotels, hotel reconfirmation and flights'}
      >
        {on ? <Undo2 className="w-3.5 h-3.5" /> : <FerrisWheel className="w-3.5 h-3.5" />}
        {on ? 'Remove Activity Only' : 'Set Activity Only'}
      </button>

      <Modal
        open={open}
        onClose={() => !saving && setOpen(false)}
        size="2xl"
        title={on ? 'Remove the Activity Only mark?' : `Mark ${bookingRef} as an ${ACTIVITY_ONLY_LABEL} booking?`}
        footer={
          <div className="flex items-center justify-between gap-3 w-full">
            <p className="text-xs text-slate-400 hidden sm:block">
              Recorded against your name in the booking history.
            </p>
            <div className="flex gap-2 ml-auto">
              <Button variant="secondary" size="sm" onClick={() => setOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <button
                onClick={submit}
                disabled={saving}
                className={`btn btn-sm text-white flex items-center gap-1.5 ${
                  on ? 'bg-slate-700 border border-slate-800 hover:bg-slate-800'
                     : 'bg-violet-600 border border-violet-700 hover:bg-violet-700'
                } disabled:opacity-60`}
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : on ? <Undo2 className="w-3.5 h-3.5" /> : <FerrisWheel className="w-3.5 h-3.5" />}
                {on ? 'Bring hotels & flights back' : `Confirm — ${ACTIVITY_ONLY_LABEL}`}
              </button>
            </div>
          </div>
        }
      >
        {on ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm text-slate-700">
                Hotels, hotel reconfirmation and flights come back on this booking, and
                their sections show in full again.
              </p>
            </div>
            {state.activityOnlyBy && (
              <p className="text-xs text-slate-500">
                Marked by <span className="font-semibold text-slate-700">{state.activityOnlyBy}</span>
                {stamp(state.activityOnlyAt) && ` on ${stamp(state.activityOnlyAt)}`}
                {state.activityOnlyNote && ` — “${state.activityOnlyNote}”`}
              </p>
            )}
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Reason (optional)</span>
              <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                rows={2}
                placeholder="Why are hotels or flights needed again?"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-300"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="rounded-xl bg-gradient-to-br from-violet-50 to-fuchsia-50 border border-violet-200 p-4 flex gap-3">
              <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0">
                <FerrisWheel className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-violet-900">Activities, no hotel, no flights.</p>
                <p className="text-sm text-violet-800 mt-0.5">
                  The guest arranges their own stay and travel. Operations still runs the
                  tours, transfers and tickets.
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
                No longer required on this booking
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ACTIVITY_ONLY_WAIVED.map(m => (
                  <div
                    key={m.key}
                    className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
                  >
                    <span className="text-base leading-none mt-0.5 opacity-60 grayscale">{m.icon}</span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-500 line-through decoration-slate-300">{m.label}</p>
                      <p className="text-[11px] text-slate-400 leading-snug">{m.why}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-emerald-600 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Still required — unchanged
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {KEPT.map(k => (
                  <div key={k.label} className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2.5">
                    <p className="text-sm font-medium text-emerald-800 flex items-center gap-1.5">
                      <k.icon className="w-3.5 h-3.5" /> {k.label}
                    </p>
                    <p className="text-[11px] text-emerald-700/80 leading-snug mt-0.5">{k.why}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 flex items-start gap-2.5">
              <BellOff className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <p className="text-[11px] text-slate-500 leading-snug">
                Automatic guest WhatsApp and AI calls are <span className="font-semibold">not</span> changed
                by this mark.
              </p>
            </div>

            <label className="block">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Reason (optional)</span>
              <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                rows={2}
                placeholder="e.g. Agent sold day tours only; guest has their own hotel and flights"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-300"
              />
            </label>
          </div>
        )}
      </Modal>
    </>
  )
}

// ─── Banner ───────────────────────────────────────────────────────────────────

/** Shown at the top of a marked booking, so the collapsed hotel and flight cards read as a decision. */
export function ActivityOnlyBanner({ state }: { state: ActivityOnlyState }) {
  if (state.activityOnly !== true) return null
  const when = stamp(state.activityOnlyAt)

  return (
    <div className="rounded-2xl border border-violet-200 bg-gradient-to-r from-violet-50 via-violet-50 to-fuchsia-50 p-4 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-violet-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <FerrisWheel className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-violet-900 flex items-center gap-2">
              {ACTIVITY_ONLY_LABEL} booking
            </p>
            <p className="text-xs text-violet-800/90 leading-snug">
              Activities only — no hotels or flights. Agenda, drivers, tickets,
              client reconfirmation and QC still apply.
            </p>
          </div>
        </div>
        <div className="sm:ml-auto text-[11px] text-violet-700/90 sm:text-right shrink-0">
          {state.activityOnlyBy && <p>Set by <span className="font-semibold">{state.activityOnlyBy}</span></p>}
          {when && <p>{when}</p>}
        </div>
      </div>
      {state.activityOnlyNote && (
        <p className="mt-3 pt-3 border-t border-violet-200/70 text-xs text-violet-900 italic">
          “{state.activityOnlyNote}”
        </p>
      )}
    </div>
  )
}

/** The inline chip used next to a booking reference. */
export function ActivityOnlyChip({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border bg-violet-50 text-violet-800 border-violet-300 ${className}`}
      title="Activity Only — activities only; no hotels or flights"
    >
      <FerrisWheel className="w-3 h-3" /> {ACTIVITY_ONLY_LABEL}
    </span>
  )
}
