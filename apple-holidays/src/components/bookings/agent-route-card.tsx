'use client'

/**
 * Agent Contact → "Who gets the guest automations".
 *
 * Sits under the agent's Office Address. Two choices, managed together:
 *   Automatic messages  Guest · Agent · Both   (daily trip plan, feedback
 *                       request, tickets, trip-portal link, QC confirmation)
 *   AI calls            Guest · Agent          (call-permission request + AI
 *                       calls; the call service holds one number per booking)
 * Default is messages Both + calls Guest. Server side: lib/guest-route.ts +
 * /api/bookings/[ref]/guest-route.
 *
 * While anything goes to the agent it shows the same "This number powers"
 * strip the guest card has, for the agent's number, so staff can see exactly
 * what the agent will receive.
 */
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ArrowRightLeft, Building2, Loader2, User, Users, AlertTriangle, MessageSquare, Bot } from 'lucide-react'
import { checkPhone, type DialCountry } from '@/lib/phone-intl'
import { ContactReachStrip } from '@/components/bookings/intl-phone-input'

type MessageRoute = 'guest' | 'agent' | 'both'
type CallRoute = 'guest' | 'agent'
interface Route { messages: MessageRoute; calls: CallRoute }

const digitsOf = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')

/** WhatsApp first, then phone: the same order the server uses. */
function callableDigits(whatsapp: string | null | undefined, phone: string | null | undefined, hint: DialCountry | null) {
  for (const c of [whatsapp, phone]) {
    const v = checkPhone(c, hint)
    if (v.state === 'valid') return { digits: v.digits, pretty: v.pretty }
  }
  return null
}

const MSG_LABEL: Record<MessageRoute, string> = { guest: 'Guest', agent: 'Agent', both: 'Guest + Agent' }
const CALL_LABEL: Record<CallRoute, string> = { guest: 'Guest', agent: 'Agent' }

function Segmented<T extends string>({
  value, options, onChange, disabled, disabledOption,
}: {
  value: T
  options: { id: T; label: string; icon: typeof User }[]
  onChange: (v: T) => void
  disabled?: boolean
  /** Per option: a reason it can't be picked, or null. */
  disabledOption?: (id: T) => string | null
}) {
  return (
    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shrink-0">
      {options.map(o => {
        const Icon = o.icon
        const active = o.id === value
        const why = disabledOption?.(o.id) ?? null
        const off = disabled || (!active && Boolean(why))
        return (
          <button
            key={o.id} type="button" disabled={off} title={why ?? undefined}
            onClick={() => onChange(o.id)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed ${
              active
                ? o.id === 'guest' ? 'bg-emerald-600 text-white shadow-sm'
                  : o.id === 'agent' ? 'bg-violet-600 text-white shadow-sm'
                  : 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-500 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent'
            }`}
          >
            <Icon className="w-3 h-3" /> {o.label}
          </button>
        )
      })}
    </div>
  )
}

export function AgentRouteCard({
  bookingRef, agentWhatsapp, agentPhone, savedAgentWhatsapp, savedAgentPhone, hint,
  arrivalDate, departureDate, canEdit, reloadKey, onChanged, onOpenAiCalls,
}: {
  bookingRef: string
  /** Agent numbers as currently typed (or shown, read-only). */
  agentWhatsapp: string
  agentPhone: string
  /** Agent numbers as stored: sending to the agent only works off a saved number. */
  savedAgentWhatsapp: string | null
  savedAgentPhone: string | null
  hint: DialCountry | null
  arrivalDate?: string | null
  departureDate?: string | null
  canEdit: boolean
  reloadKey?: number
  /** Called after the setting changes, so the guest strip and the rest of the page refresh. */
  onChanged?: () => void
  onOpenAiCalls?: () => void
}) {
  const [route, setRoute] = useState<Route | null>(null)
  const [draft, setDraft] = useState<Route | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/guest-route`)
      .then(r => r.json())
      .then(j => {
        if (!alive || !j?.success) return
        const r = (j.data.route ?? (j.data.routed ? { messages: 'agent', calls: 'agent' } : { messages: 'both', calls: 'guest' })) as Route
        setRoute(r)
        setDraft(null)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [bookingRef, reloadKey])

  const saved = callableDigits(savedAgentWhatsapp, savedAgentPhone, hint)
  const typed = callableDigits(agentWhatsapp, agentPhone, hint)
  // Typed something different from what is stored → must save first.
  const unsaved = digitsOf(agentWhatsapp) !== digitsOf(savedAgentWhatsapp) || digitsOf(agentPhone) !== digitsOf(savedAgentPhone)

  const blockAgent =
    unsaved ? 'Click "Save Contact Info" first, then choose the agent' :
    !saved ? 'Add the agent WhatsApp or phone with its country code first' : null

  const shown = draft ?? route
  const pending = Boolean(draft && route && (draft.messages !== route.messages || draft.calls !== route.calls))
  const toAgent = Boolean(route && (route.messages !== 'guest' || route.calls === 'agent'))

  const pick = (patch: Partial<Route>) => {
    if (!route) return
    setDraft({ ...(draft ?? route), ...patch })
  }

  const save = async () => {
    if (!draft) return
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/guest-route`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: draft.messages, calls: draft.calls }),
      })
      const j = await res.json().catch(() => null)
      if (!res.ok || !j?.success) throw new Error(j?.error ?? j?.message ?? 'Could not change it')
      setRoute(j.data.route as Route)
      setDraft(null)
      toast.success(`Messages → ${MSG_LABEL[(j.data.route as Route).messages]} · AI calls → ${CALL_LABEL[(j.data.route as Route).calls]}`)
      if (j.data.warning) toast.warning(j.data.warning as string, { duration: 9000 })
      if (j.data.aiCallsSync?.result === 'updated') toast.info(`AI calls moved to +${j.data.aiCallsSync.to as string}`)
      onChanged?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change it')
    } finally {
      setBusy(false)
    }
  }

  // Can't newly pick the agent without a saved number; keeping what's already set is fine.
  // Agent-only needs a number (it cuts the guest off); 'both' with no agent number still reaches the guest.
  const msgDisabled = (id: MessageRoute) =>
    (id === 'agent' && route?.messages !== 'agent') || (id === 'both' && route?.messages === 'guest') ? blockAgent : null
  const callDisabled = (id: CallRoute) =>
    id === 'agent' && route?.calls !== 'agent' ? blockAgent : null

  const agentLabel = saved ? `Agent ${saved.pretty}` : 'the agent'

  const confirmText = (() => {
    if (!draft) return ''
    const m = draft.messages === 'both'
      ? `Automatic WhatsApps go to the guest AND ${agentLabel} (one copy each).`
      : draft.messages === 'agent'
        ? `Automatic WhatsApps go to ${agentLabel} only. The guest gets none of them.`
        : 'Automatic WhatsApps go to the guest only.'
    const c = draft.calls === 'agent'
      ? `AI calls and the call-permission request go to ${agentLabel}.`
      : 'AI calls and the call-permission request go to the guest.'
    return `${m} ${c}`
  })()

  return (
    <div className={`mt-3 rounded-xl border p-3 transition ${toAgent ? 'border-violet-200 bg-gradient-to-br from-violet-50/70 to-white' : 'border-slate-100 bg-gradient-to-br from-slate-50 to-white'}`}>
      <div className="flex items-start gap-2.5">
        <span className={`flex items-center justify-center w-7 h-7 rounded-lg shrink-0 ${toAgent ? 'bg-violet-100 text-violet-600' : 'bg-slate-100 text-slate-400'}`}>
          <ArrowRightLeft className="w-3.5 h-3.5" />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-slate-700">Who gets the guest automations</p>
          <p className="text-[11px] text-slate-400 leading-snug">
            Send them to the guest, the agent, or both. Messages and AI calls are set separately.
          </p>
        </div>
        {route === null && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
      </div>

      {shown && (
        <div className="mt-3 space-y-2">
          {/* Messages */}
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <div className="flex-1 min-w-[160px]">
              <p className="text-[11px] font-semibold text-slate-700">Automatic messages</p>
              <p className="text-[10px] text-slate-400 leading-snug">Daily trip plan, feedback request, tickets, trip-portal link, QC confirmation</p>
            </div>
            <Segmented<MessageRoute>
              value={shown.messages}
              disabled={!canEdit || busy}
              disabledOption={msgDisabled}
              onChange={v => pick({ messages: v })}
              options={[
                { id: 'guest', label: 'Guest', icon: User },
                { id: 'agent', label: 'Agent', icon: Building2 },
                { id: 'both', label: 'Both', icon: Users },
              ]}
            />
          </div>

          {/* AI calls */}
          <div className="flex flex-wrap items-center gap-2">
            <Bot className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <div className="flex-1 min-w-[160px]">
              <p className="text-[11px] font-semibold text-slate-700">AI calls</p>
              <p className="text-[10px] text-slate-400 leading-snug">Call-permission request + AI calls. The call service dials one number per booking.</p>
            </div>
            <Segmented<CallRoute>
              value={shown.calls}
              disabled={!canEdit || busy}
              disabledOption={callDisabled}
              onChange={v => pick({ calls: v })}
              options={[
                { id: 'guest', label: 'Guest', icon: User },
                { id: 'agent', label: 'Agent', icon: Building2 },
              ]}
            />
          </div>
        </div>
      )}

      {/* Where things go right now */}
      {route && !pending && (
        <p className="mt-2.5 text-[11px] text-slate-500">
          Now: messages → <span className="font-semibold text-slate-700">{MSG_LABEL[route.messages]}</span>
          {' · '}AI calls → <span className="font-semibold text-slate-700">{CALL_LABEL[route.calls]}</span>
          {toAgent && saved ? <span className="text-slate-400"> · agent {saved.pretty}</span> : null}
        </p>
      )}

      {!canEdit && (
        <p className="mt-2 text-[11px] text-slate-400">You can view this, but not change it.</p>
      )}

      {/* Unsaved / missing agent number */}
      {canEdit && blockAgent && route && !toAgent && (agentWhatsapp.trim() || agentPhone.trim() || !saved) && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-700">
          <AlertTriangle className="w-3 h-3 shrink-0" /> {blockAgent}
        </p>
      )}
      {toAgent && unsaved && typed && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-700">
          <AlertTriangle className="w-3 h-3 shrink-0" /> New agent number: what goes to the agent moves to {typed.pretty} once you save
        </p>
      )}

      {/* Confirm step: this decides who real messages and calls go to */}
      {pending && (
        <div className="mt-2.5 rounded-lg border border-violet-200 bg-white px-3 py-2">
          <p className="text-[11px] text-slate-700 leading-snug">{confirmText}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setDraft(null)}
              className="rounded-md px-2.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100">
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={save}
              className="inline-flex items-center gap-1 rounded-md bg-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
              {busy && <Loader2 className="w-3 h-3 animate-spin" />}
              Save
            </button>
          </div>
        </div>
      )}

      {/* While anything goes to the agent: exactly what the agent's number drives */}
      {toAgent && (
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
