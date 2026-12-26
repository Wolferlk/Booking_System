'use client'

/**
 * The agent entered on TravelQuoteGPT, on the booking page (QA 26 Dec):
 *   • <B2cQuoteAgentName>  under "Agent / Tour Operator"
 *   • <B2cQuoteAgentCard>  on top of "Agent Contact"
 * Read live and shown only — nothing is saved until the desk copies the details
 * into the contact form and presses Save.
 */
import { useEffect, useState } from 'react'
import { ClipboardPaste, Mail, Phone, Sparkles, UserRound } from 'lucide-react'
import { readApiResponse } from '@/lib/utils'
import type { B2cQuoteAgent } from '@/lib/b2c-quote-agent'

export interface QuoteAgentState { agent: B2cQuoteAgent | null; failed: boolean }

export function useB2cQuoteAgent(bookingRef: string, enabled: boolean): QuoteAgentState {
  const [state, setState] = useState<QuoteAgentState>({ agent: null, failed: false })
  useEffect(() => {
    setState({ agent: null, failed: false })
    if (!enabled || !/^\d+$/.test(bookingRef)) return
    let alive = true
    ;(async () => {
      try {
        const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/b2c-quote-agent`)
        const json = await readApiResponse<{ agent: B2cQuoteAgent | null }>(res)
        if (alive) setState({ agent: json.data?.agent ?? null, failed: !json.success })
      } catch {
        if (alive) setState({ agent: null, failed: true })
      }
    })()
    return () => { alive = false }
  }, [bookingRef, enabled])
  return state
}

export function B2cQuoteAgentName({ state }: { state: QuoteAgentState }) {
  const { agent } = state
  if (!agent?.agency) return null
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-violet-700" title="The agent on the TravelQuoteGPT quotation">
      <Sparkles className="h-3 w-3 flex-shrink-0" />
      <span className="font-semibold">{agent.agency}</span>
      {agent.contactName && agent.contactName !== agent.agency && <span className="text-slate-500">· {agent.contactName}</span>}
    </p>
  )
}

export function B2cQuoteAgentCard({ state, onUse }: {
  state: QuoteAgentState
  /** Copies email + phone into the contact form (unsaved). Omit for view-only roles. */
  onUse?: (v: { email: string | null; phone: string | null }) => void
}) {
  const { agent, failed } = state
  if (failed) return <p className="mb-3 text-xs text-slate-400">The TravelQuoteGPT agent could not be read just now.</p>
  if (!agent) return null
  if (!agent.agency) {
    // A guest quotation has no agent by design; a B2B one without an agency is worth saying.
    return agent.type === 'b2b'
      ? <p className="mb-3 text-xs text-slate-400">No agent was selected on the TravelQuoteGPT quotation.</p>
      : null
  }
  return (
    <div className="mb-3 rounded-xl border border-violet-200 bg-violet-50/60 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-violet-600">
            <Sparkles className="h-3 w-3" /> From TravelQuoteGPT
          </p>
          <p className="text-sm font-semibold text-slate-800">{agent.agency}</p>
        </div>
        {onUse && (agent.email || agent.phone) && (
          <button
            type="button"
            onClick={() => onUse({ email: agent.email, phone: agent.phone })}
            title="Copy into the empty fields below. Nothing is saved until you press Save."
            className="inline-flex flex-shrink-0 items-center gap-1 rounded-md border border-violet-200 bg-white px-2 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100"
          >
            <ClipboardPaste className="h-3 w-3" /> Copy to form
          </button>
        )}
      </div>
      <div className="mt-1 space-y-0.5 text-xs text-slate-600">
        {agent.contactName && <p className="flex items-center gap-1.5"><UserRound className="h-3 w-3 text-slate-400" /> {agent.contactName}</p>}
        {agent.email && <p className="flex items-center gap-1.5"><Mail className="h-3 w-3 text-slate-400" /> <a className="break-all text-brand-600 hover:underline" href={`mailto:${agent.email}`}>{agent.email}</a></p>}
        {agent.phone && <p className="flex items-center gap-1.5"><Phone className="h-3 w-3 text-slate-400" /> <a className="hover:underline" href={`tel:${agent.phone}`}>{agent.phone}</a></p>}
        {!agent.email && !agent.phone && <p className="text-slate-400">No email or phone on the agent&apos;s account.</p>}
      </div>
    </div>
  )
}
