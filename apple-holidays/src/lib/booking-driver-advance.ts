/**
 * One booking's driver advance, in one shape for both kinds of booking:
 *
 *   Apple (IS…)   `sl_driver_advance_snapshots`, written by Accounts' own code.
 *   Aahaas B2C    Accounts' `b2c-driver-advance` answer, worked out as asked.
 *
 * Nothing is computed here beyond "what is left": Accounts keeps that figure to
 * the cent of a dollar, so the rupees are re-stated from its own rupee columns
 * (its rule: in scope − paid − advance still to hand over), which is what its
 * Driver Advance screen prints.
 *
 * Pure: safe to import from client components. The Accounts payload also holds
 * the driver's bank account; only the fields below are ever copied out of it.
 */
import type { DriverAdvanceEnvelope } from './accounts-driver-advance-db'
import type { DriverAdvanceStage } from './driver-advance'

export interface BookingDriverAdvance {
  source: 'apple' | 'b2c'
  stage: DriverAdvanceStage
  /** The envelope: what the driver leaves with. */
  amount: number
  /** Before rounding into notes; null when it was not recorded. */
  exact: number | null
  /** Everything the driver pays for by the end of the tour. */
  inScope: number
  paid: number
  /** Of the envelope, still to hand over. */
  toHand: number
  /** Left for after the tour. */
  rest: number
  /** LKR per USD. */
  rate: number | null
  /** What went into the envelope. */
  sections: { label: string; amount: number; note: string | null }[]
  payee: string | null
  /** A person fixed the figure in place of the computed one. */
  override: { reason: string | null; by: string | null } | null
  payments: { stage: string; amount: number; date: string | null; reference: string | null }[]
  /** Accounts will not release it until the P&L is approved. */
  awaitingApproval: boolean
  cancelled: boolean
  /** ISO time the figure was worked out. */
  computedAt: string | null
}

export interface BookingDriverAdvanceAnswer {
  advance: BookingDriverAdvance | null
  /** Why there is none, when that is worth saying. */
  message: string | null
}

const r2 = (v: number) => Math.round(v * 100) / 100
const left = (stage: DriverAdvanceStage, amount: number, inScope: number, paid: number) => {
  const toHand = stage === 'advance_due' ? r2(Math.max(0, Math.min(amount, inScope) - paid)) : 0
  const rest = stage === 'settled' ? 0 : r2(Math.max(0, inScope - paid - toHand))
  return { toHand, rest }
}

export function fromAppleEnvelope(e: DriverAdvanceEnvelope | undefined): BookingDriverAdvanceAnswer {
  const s = e?.summary
  if (!s || s.state !== 'ok' || !s.stage) return { advance: null, message: s?.message ?? 'Accounts has no driver advance for this booking yet.' }
  if (s.stage === 'empty') return { advance: null, message: 'Accounts has nothing for the driver to pay on this booking.' }
  if (!s.rate_available || s.amount_lkr == null || s.obligation_lkr == null) {
    return { advance: null, message: 'Accounts has this driver advance in dollars only: no rupee rate is set for it.' }
  }
  const d = e?.detail
  const lkr = d?.lkr as ({ computed_exact?: number } | undefined)
  const paid = s.paid_lkr ?? 0
  return {
    message: null,
    advance: {
      source: 'apple',
      stage: s.stage,
      amount: s.amount_lkr,
      exact: lkr?.computed_exact ?? null,
      inScope: s.obligation_lkr,
      paid,
      ...left(s.stage, s.amount_lkr, s.obligation_lkr, paid),
      rate: s.rate ?? null,
      sections: (d?.sections ?? []).filter((x) => x.included && x.contribution_lkr > 0)
        .map((x) => ({ label: x.label, amount: x.contribution_lkr, note: x.basis_note || null })),
      payee: d?.allocation?.label ?? null,
      override: d?.override ? { reason: d.override.reason, by: d.override.by } : null,
      payments: (d?.history ?? []).map((p) => ({ stage: p.stage_label, amount: p.amount_lkr, date: p.date, reference: p.reference })),
      awaitingApproval: s.payable === false,
      cancelled: Boolean(s.is_cancelled),
      computedAt: s.computed_at ?? null,
    },
  }
}

/** What Accounts' `POST /api/integrations/b2c-driver-advance` answers. */
export interface AccountsB2cAdvance {
  stage: DriverAdvanceStage
  effective: number
  computed_exact: number
  obligation: number
  paid: number
  advance_outstanding: number
  rest_outstanding: number
  lkr_per_usd: number | null
  sections: { label: string; amount: number; note: string | null }[]
  driver_name: string | null
  override: { reason: string | null; by: string | null } | null
  payments: { stage: string; amount: number; date: string | null; reference: string | null }[]
  computed_at: string
}

export function fromB2cEnvelope(a: AccountsB2cAdvance): BookingDriverAdvanceAnswer {
  if (a.stage === 'empty') return { advance: null, message: null }
  return {
    message: null,
    advance: {
      source: 'b2c', stage: a.stage, amount: a.effective, exact: a.computed_exact, inScope: a.obligation, paid: a.paid,
      toHand: a.advance_outstanding, rest: a.rest_outstanding, rate: a.lkr_per_usd || null,
      sections: a.sections, payee: a.driver_name, override: a.override, payments: a.payments,
      awaitingApproval: false, cancelled: false, computedAt: a.computed_at,
    },
  }
}
