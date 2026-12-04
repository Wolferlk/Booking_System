'use client'

/**
 * The Flight Only control — the button, the confirmation, and the banner.
 *
 * The mirror of `hotel-only-control.tsx`. Marking a file Flight Only switches
 * off seven modules at once (hotels, itinerary, agenda, drivers, tickets, client
 * reconfirmation, QC), so the confirmation shows the consequence: every waived
 * module with its reason, and what stays on.
 *
 * Rules live in `@/lib/flight-only`; this file only renders them.
 */
import { useState } from 'react'
import { toast } from 'sonner'
import { Plane, Undo2, Loader2, Sparkles, CalendarCheck, Ticket, BellOff } from 'lucide-react'
import Modal from '@/components/ui/modal'
import Button from '@/components/ui/button'
import { FLIGHT_ONLY_LABEL, FLIGHT_ONLY_WAIVED } from '@/lib/flight-only'

export interface FlightOnlyState {
  flightOnly?: boolean | null
  flightOnlyAt?: string | null
  flightOnlyBy?: string | null
  flightOnlyNote?: string | null
}

/** What a Flight Only booking *keeps* — the other half of the contract. */
const KEPT: { icon: typeof Plane; label: string; why: string }[] = [
  { icon: Plane,         label: 'Flights',          why: 'PNR, times and changes are the booking' },
  { icon: Ticket,        label: 'E-tickets / docs', why: 'Still issued and sent to the guest' },
  { icon: CalendarCheck, label: 'P&L and payments', why: 'The file is still costed and settled as normal' },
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

export function FlightOnlyButton({
  bookingRef, state, disabled, hotelOnly, onChanged,
}: {
  bookingRef: string
  state: FlightOnlyState
  /** True for roles that may look but not decide. */
  disabled?: boolean
  /** The booking is Hotel Only — the two marks never sit together. */
  hotelOnly?: boolean
  onChanged: () => void | Promise<void>
}) {
  const on = state.flightOnly === true
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    try {
      const res = await fetch(`/api/bookings/${bookingRef}/flight-only`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flightOnly: !on, note }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Could not save')
      toast.success(json.message ?? (on ? 'Flight Only removed' : 'Marked as Flight Only'))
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
  // A Hotel Only file offers no Flight Only button (and vice versa) — the
  // operator lifts one mark before setting the other.
  if (hotelOnly && !on) return null

  return (
    <>
      <button
        onClick={() => { setNote(''); setOpen(true) }}
        className={`btn btn-sm flex items-center gap-1.5 ${
          on
            ? 'bg-sky-600 text-white border border-sky-700 hover:bg-sky-700'
            : 'bg-sky-50 text-sky-800 border border-sky-300 hover:bg-sky-100'
        }`}
        title={on
          ? 'This booking is flights-only — click to restore the full checklist'
          : 'Flights only — waive hotels, itinerary, agenda, drivers, tickets, client reconfirmation and QC'}
      >
        {on ? <Undo2 className="w-3.5 h-3.5" /> : <Plane className="w-3.5 h-3.5" />}
        {on ? 'Remove Flight Only' : 'Set Flight Only'}
      </button>

      <Modal
        open={open}
        onClose={() => !saving && setOpen(false)}
        size="2xl"
        title={on ? 'Remove the Flight Only mark?' : `Mark ${bookingRef} as a ${FLIGHT_ONLY_LABEL} booking?`}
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
                     : 'bg-sky-600 border border-sky-700 hover:bg-sky-700'
                } disabled:opacity-60`}
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : on ? <Undo2 className="w-3.5 h-3.5" /> : <Plane className="w-3.5 h-3.5" />}
                {on ? 'Restore full checklist' : `Confirm — ${FLIGHT_ONLY_LABEL}`}
              </button>
            </div>
          </div>
        }
      >
        {on ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm text-slate-700">
                Every waived module comes back: the booking will again be chased for its
                hotels, itinerary, agenda, drivers, tickets, client reconfirmation and QC,
                and it will reappear as outstanding on the operations board and daily report
                until those are done.
              </p>
            </div>
            {state.flightOnlyBy && (
              <p className="text-xs text-slate-500">
                Marked by <span className="font-semibold text-slate-700">{state.flightOnlyBy}</span>
                {stamp(state.flightOnlyAt) && ` on ${stamp(state.flightOnlyAt)}`}
                {state.flightOnlyNote && ` — “${state.flightOnlyNote}”`}
              </p>
            )}
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Reason (optional)</span>
              <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                rows={2}
                placeholder="Why is the full checklist needed again?"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-300"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="rounded-xl bg-gradient-to-br from-sky-50 to-indigo-50 border border-sky-200 p-4 flex gap-3">
              <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
                <Plane className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-sky-900">Flights and nothing else.</p>
                <p className="text-sm text-sky-800 mt-0.5">
                  The guest arranges their own stay, transport and days. Operations owns the
                  air tickets — and only the air tickets.
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
                No longer required on this booking
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {FLIGHT_ONLY_WAIVED.map(m => (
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
                by this mark. To stop them, use the Guest Autopilot switches on this page.
              </p>
            </div>

            <label className="block">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Reason (optional)</span>
              <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                rows={2}
                placeholder="e.g. Agent sold air tickets only; no land arrangements"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-300"
              />
            </label>
          </div>
        )}
      </Modal>
    </>
  )
}

// ─── Banner ───────────────────────────────────────────────────────────────────

/** Shown at the top of a marked booking, so missing panels read as a decision. */
export function FlightOnlyBanner({ state }: { state: FlightOnlyState }) {
  if (state.flightOnly !== true) return null
  const when = stamp(state.flightOnlyAt)

  return (
    <div className="rounded-2xl border border-sky-200 bg-gradient-to-r from-sky-50 via-sky-50 to-indigo-50 p-4 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Plane className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-sky-900 flex items-center gap-2">
              {FLIGHT_ONLY_LABEL} booking
            </p>
            <p className="text-xs text-sky-800/90 leading-snug">
              Air tickets only — no hotels, itinerary, agenda, drivers, tickets,
              client reconfirmation or QC. Flights still apply.
            </p>
          </div>
        </div>
        <div className="sm:ml-auto text-[11px] text-sky-700/90 sm:text-right shrink-0">
          {state.flightOnlyBy && <p>Set by <span className="font-semibold">{state.flightOnlyBy}</span></p>}
          {when && <p>{when}</p>}
        </div>
      </div>
      {state.flightOnlyNote && (
        <p className="mt-3 pt-3 border-t border-sky-200/70 text-xs text-sky-900 italic">
          “{state.flightOnlyNote}”
        </p>
      )}
    </div>
  )
}

/** The inline chip used next to a booking reference. */
export function FlightOnlyChip({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border bg-sky-50 text-sky-800 border-sky-300 ${className}`}
      title="Flight Only — air tickets only; no hotels, agenda, drivers, tickets, client reconfirmation or QC"
    >
      <Plane className="w-3 h-3" /> {FLIGHT_ONLY_LABEL}
    </span>
  )
}
