'use client'

/**
 * Agent Contact → "Guest automations to the agent" switch.
 *
 * Sits under the agent's Office Address. When ON, every automatic WhatsApp
 * (daily trip plan, feedback request, tickets, trip-portal link, QC
 * confirmation), the call-permission request and AI calls go to the agent's
 * WhatsApp (else phone) instead of the guest's. OFF by default.
 * Server side: lib/guest-route.ts + /api/bookings/[ref]/guest-route.
 *
 * While ON it shows the same "This number powers" strip the guest card has, for
 * the agent's number, so staff can see exactly what the agent will receive.
 */
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ArrowRightLeft, Building2, Loader2, User, AlertTriangle } from 'lucide-react'
import { checkPhone, type DialCountry } from '@/lib/phone-intl'
import { ContactReachStrip } from '@/components/bookings/intl-phone-input'

const digitsOf = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')

/** WhatsApp first, then phone: the same order the server uses. */
function callableDigits(whatsapp: string | null | undefined, phone: string | null | undefined, hint: DialCountry | null) {
  for (const c of [whatsapp, phone]) {
    const v = checkPhone(c, hint)
    if (v.state === 'valid') return { digits: v.digits, pretty: v.pretty }
  }
  return null
}

export function AgentRouteCard({
  bookingRef, agentWhatsapp, agentPhone, savedAgentWhatsapp, savedAgentPhone, hint,
  arrivalDate, departureDate, canEdit, reloadKey, onChanged, onOpenAiCalls,
}: {
  bookingRef: string
  /** Agent numbers as currently typed (or shown, read-only). */
  agentWhatsapp: string
  agentPhone: string
  /** Agent numbers as stored: the switch only works off a saved number. */
  savedAgentWhatsapp: string | null
  savedAgentPhone: string | null
  hint: DialCountry | null
  arrivalDate?: string | null
  departureDate?: string | null
  canEdit: boolean
  reloadKey?: number
  /** Called after the switch flips, so the guest strip and the rest of the page refresh. */
  onChanged?: () => void
  onOpenAiCalls?: () => void
}) {
  const [routed, setRouted] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/guest-route`)
      .then(r => r.json())
      .then(j => { if (alive && j?.success) setRouted(Boolean(j.data.routed)) })
      .catch(() => {})
    return () => { alive = false }
  }, [bookingRef, reloadKey])

  const saved = callableDigits(savedAgentWhatsapp, savedAgentPhone, hint)
  const typed = callableDigits(agentWhatsapp, agentPhone, hint)
  // Typed something different from what is stored → must save first.
  const unsaved = digitsOf(agentWhatsapp) !== digitsOf(savedAgentWhatsapp) || digitsOf(agentPhone) !== digitsOf(savedAgentPhone)

  const blockOn =
    !canEdit ? 'You can view this, but not change it' :
    unsaved ? 'Click "Save Contact Info" first, then turn this on' :
    !saved ? 'Add the agent WhatsApp or phone with its country code first' : null

  const flip = async (on: boolean) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/guest-route`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on }),
      })
      const j = await res.json().catch(() => null)
      if (!res.ok || !j?.success) throw new Error(j?.error ?? j?.message ?? 'Could not change it')
      setRouted(Boolean(j.data.routed))
      setConfirming(false)
      toast.success(on ? 'Automatic messages and AI calls now go to the agent' : 'Automatic messages and AI calls are back on the guest')
      if (j.data.warning) toast.warning(j.data.warning as string, { duration: 9000 })
      if (j.data.aiCallsSync?.result === 'updated') toast.info(`AI calls moved to +${j.data.aiCallsSync.to as string}`)
      onChanged?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change it')
    } finally {
      setBusy(false)
    }
  }

  const on = routed === true

  return (
    <div className={`mt-3 rounded-xl border p-3 transition ${on ? 'border-violet-200 bg-gradient-to-br from-violet-50/70 to-white' : 'border-slate-100 bg-gradient-to-br from-slate-50 to-white'}`}>
      <div className="flex items-start gap-2.5">
        <span className={`flex items-center justify-center w-7 h-7 rounded-lg shrink-0 ${on ? 'bg-violet-100 text-violet-600' : 'bg-slate-100 text-slate-400'}`}>
          <ArrowRightLeft className="w-3.5 h-3.5" />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-slate-700">Send guest automations to the agent</p>
          <p className="text-[11px] text-slate-400 leading-snug">
            Daily trip plan, feedback request, tickets, trip-portal link, QC confirmation and AI calls
          </p>
        </div>
        <button
          type="button" role="switch" aria-checked={on}
          disabled={routed === null || busy || (on ? !canEdit : Boolean(blockOn))}
          title={on ? 'ON: click to send them to the guest again' : (blockOn ?? 'OFF: click to send them to the agent instead')}
          onClick={() => setConfirming(true)}
          className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-100"
          style={{ background: on ? '#7c3aed' : '#cbd5e1' }}
        >
          <span className={`absolute flex h-4 w-4 items-center justify-center rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`}>
            {(busy || routed === null) && <Loader2 className="w-2.5 h-2.5 animate-spin text-slate-400" />}
          </span>
        </button>
      </div>

      {/* Where things go right now */}
      <div className="mt-2.5 flex items-center gap-2 text-[11px]">
        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${!on ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-400 line-through'}`}>
          <User className="w-3 h-3" /> Guest
        </span>
        <span className="text-slate-300">or</span>
        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${on ? 'border-violet-200 bg-violet-50 text-violet-700' : 'border-slate-200 bg-white text-slate-400'}`}>
          <Building2 className="w-3 h-3" /> Agent{saved ? ` · ${saved.pretty}` : ''}
        </span>
        <span className="ml-auto text-slate-400">{routed === null ? 'Checking…' : on ? 'Going to the agent' : 'Going to the guest'}</span>
      </div>

      {/* Unsaved / missing agent number */}
      {!on && canEdit && blockOn && (agentWhatsapp.trim() || agentPhone.trim() || !saved) && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-700">
          <AlertTriangle className="w-3 h-3 shrink-0" /> {blockOn}
        </p>
      )}
      {on && unsaved && typed && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-700">
          <AlertTriangle className="w-3 h-3 shrink-0" /> New agent number: everything moves to {typed.pretty} once you save
        </p>
      )}

      {/* Confirm step: this decides who real messages go to */}
      {confirming && (
        <div className={`mt-2.5 rounded-lg border px-3 py-2 ${on ? 'border-slate-200 bg-white' : 'border-violet-200 bg-white'}`}>
          <p className="text-[11px] text-slate-700 leading-snug">
            {on
              ? 'Send all automatic WhatsApps and AI calls to the guest again? AI calls move back to the guest WhatsApp.'
              : `All automatic WhatsApps and AI calls for ${bookingRef} will go to the agent (${saved?.pretty ?? 'agent number'}) and the guest gets none of them. AI calls move to this number too.`}
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setConfirming(false)}
              className="rounded-md px-2.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100">
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={() => flip(!on)}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-60 ${on ? 'bg-slate-700 hover:bg-slate-800' : 'bg-violet-600 hover:bg-violet-700'}`}>
              {busy && <Loader2 className="w-3 h-3 animate-spin" />}
              {on ? 'Back to guest' : 'Send to agent'}
            </button>
          </div>
        </div>
      )}

      {/* While ON: exactly what the agent's number now drives */}
      {on && (
        <ContactReachStrip
          audience="agent"
          bookingRef={bookingRef}
          whatsapp={agentWhatsapp}
          phone={agentPhone}
          savedWhatsapp={savedAgentWhatsapp || savedAgentPhone}
          hint={hint}
          arrivalDate={arrivalDate}
          departureDate={departureDate}
          reloadKey={reloadKey}
          onOpenAiCalls={onOpenAiCalls}
        />
      )}
    </div>
  )
}
