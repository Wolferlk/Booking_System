'use client'

/**
 * "Complete QC" — QA 19 Dec: marking QC complete took ~10 clicks (one Workflow
 * button per status from Draft to QC2 Pass, plus the Client Confirm dialog,
 * with a page reload after each). This runs the same steps in one go:
 *
 *   click "Complete QC" → check the step list (+ optional note) → "Run N steps"
 *
 * Nothing is bypassed. Every step calls the endpoint its own Workflow button
 * calls, so each keeps its permission check, its status event and its side
 * effects (QC1 / QC2 auto-sends to the guest run exactly as when clicked by
 * hand). Only the steps this user's role may take are planned; the run stops
 * at the first step that fails and says which one.
 */
import { useMemo, useState } from 'react'
import { CheckCircle2, ClipboardCheck, Loader2, XCircle, Circle, Lock } from 'lucide-react'
import { toast } from 'sonner'
import type { BookingStatus, UserRole } from '@prisma/client'
import { TRANSITIONS, canTransition } from '@/lib/state-machine'
import { ROLE_LABELS } from '@/lib/rbac'

/** The main line from a new booking to QC2 Pass (side branches left out). */
const QC_LINE: BookingStatus[] = [
  'DRAFT', 'BT_CONFIRMED', 'GT_REVIEW', 'GT_VERIFIED', 'OPERATIONS_READY',
  'CLIENT_LIVE', 'IN_PROGRESS', 'TE_REVIEWED', 'DRIVER_ALLOCATED', 'QC1_PASS',
  'TICKETS_ISSUED', 'QC2_PASS',
]

/** Set by the server on its own right after the step before (advance-status). */
const AUTO: Partial<Record<BookingStatus, BookingStatus>> = {
  DRIVER_ALLOCATED: 'QC1_PASS',
  TICKETS_ISSUED:   'QC2_PASS',
}

/** The endpoint (and body) each Workflow button uses for that target status. */
function stepCall(to: BookingStatus, note: string): { endpoint: string; body: Record<string, unknown> } | null {
  switch (to) {
    case 'BT_CONFIRMED':     return { endpoint: 'confirm', body: {} }
    case 'GT_REVIEW':        return { endpoint: 'submit-ground', body: {} }
    case 'GT_VERIFIED':      return { endpoint: 'verify', body: { note, notes: note } }
    case 'OPERATIONS_READY': return { endpoint: 'mark-operations-ready', body: {} }
    case 'CLIENT_LIVE':      return { endpoint: 'client-live', body: {} }
    case 'IN_PROGRESS':      return { endpoint: 'in-progress', body: {} }
    case 'TE_REVIEWED':
    case 'DRIVER_ALLOCATED':
    case 'TICKETS_ISSUED':   return { endpoint: 'advance-status', body: { to } }
    default:                 return null
  }
}

interface Step { to: BookingStatus; label: string; auto: boolean }

function plan(status: BookingStatus, role: UserRole): { steps: Step[]; blocked: { label: string; roles: string } | null } {
  const at = QC_LINE.indexOf(status)
  if (at < 0) return { steps: [], blocked: null }
  const steps: Step[] = []
  let cur = status
  for (const next of QC_LINE.slice(at + 1)) {
    const label = TRANSITIONS.find(t => t.to === next && (Array.isArray(t.from) ? t.from.includes(cur) : t.from === cur))?.label ?? next
    if (AUTO[cur] === next) { steps.push({ to: next, label, auto: true }); cur = next; continue }
    if (!canTransition(cur, next, role)) {
      const t = TRANSITIONS.find(x => x.to === next)
      const roles = (t?.allowedRoles ?? []).map(r => ROLE_LABELS[r as UserRole] ?? r).join(', ')
      return { steps, blocked: { label, roles } }
    }
    steps.push({ to: next, label, auto: false })
    cur = next
  }
  return { steps, blocked: null }
}

async function readStatus(ref: string): Promise<BookingStatus | null> {
  const res = await fetch(`/api/bookings/${encodeURIComponent(ref)}`, { cache: 'no-store' })
  const json = await res.json().catch(() => null)
  return (json?.data?.status as BookingStatus | undefined) ?? null
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

export default function QcFastTrack({ bookingRef, status, role, onDone }: {
  bookingRef: string
  status: BookingStatus
  role: UserRole
  onDone: () => void | Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [running, setRunning] = useState(false)
  const [state, setState] = useState<Record<string, 'done' | 'run' | 'fail'>>({})
  const [error, setError] = useState<string | null>(null)

  const { steps, blocked } = useMemo(() => plan(status, role), [status, role])
  const manual = steps.filter(s => !s.auto).length
  if (steps.length === 0) return null

  async function run() {
    setRunning(true); setError(null); setState({})
    let cur = status
    try {
      for (const s of steps) {
        setState(m => ({ ...m, [s.to]: 'run' }))
        if (s.auto) {
          // The server sets it in the background; wait for it (up to ~20 s).
          let seen: BookingStatus | null = null
          for (let i = 0; i < 14 && seen !== s.to; i++) { await wait(1500); seen = await readStatus(bookingRef) }
          if (seen !== s.to) throw new Error(`${s.label} did not complete yet — the status is ${seen ?? 'unknown'}. Refresh in a moment.`)
        } else {
          const call = stepCall(s.to, note.trim())
          if (!call) throw new Error(`No action for ${s.label}`)
          const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/${call.endpoint}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(call.body),
          })
          const json = await res.json().catch(() => ({}))
          if (!json?.success) throw new Error(`${s.label}: ${json?.error ?? `HTTP ${res.status}`}`)
        }
        cur = s.to
        setState(m => ({ ...m, [s.to]: 'done' }))
      }
      toast.success(`QC run complete — booking is now ${cur.replace(/_/g, ' ')}`)
      setOpen(false)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'QC run failed'
      setError(msg)
      setState(m => {
        const failed = steps.find(x => m[x.to] === 'run')
        return failed ? { ...m, [failed.to]: 'fail' } : m
      })
      toast.error(msg)
    } finally {
      setRunning(false)
      await onDone()
    }
  }

  return (
    <>
      <button
        onClick={() => { setOpen(true); setError(null); setState({}) }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
        title={`Runs the ${manual} Workflow step(s) up to ${steps[steps.length - 1].label} in one go`}
      >
        <ClipboardCheck className="h-3.5 w-3.5" /> {blocked ? 'Run QC steps' : 'Complete QC'} · 2 clicks
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => !running && setOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="border-b border-slate-100 px-5 py-4">
              <p className="text-sm font-bold text-slate-800">Complete QC — {bookingRef}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Runs these Workflow steps in order, exactly as if each button were clicked. QC1 and QC2 send their usual guest messages.
              </p>
            </div>
            <ol className="max-h-72 space-y-1.5 overflow-y-auto px-5 py-3 text-xs">
              {steps.map((s, i) => {
                const st = state[s.to]
                return (
                  <li key={s.to} className="flex items-center gap-2">
                    {st === 'done' ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      : st === 'run' ? <Loader2 className="h-4 w-4 animate-spin text-brand-500" />
                      : st === 'fail' ? <XCircle className="h-4 w-4 text-red-600" />
                      : <Circle className="h-4 w-4 text-slate-300" />}
                    <span className="font-medium text-slate-700">{i + 1}. {s.label}</span>
                    {s.auto && <span className="rounded bg-slate-100 px-1.5 text-[10px] text-slate-500">automatic</span>}
                  </li>
                )
              })}
              {blocked && (
                <li className="flex items-start gap-2 pt-1 text-amber-700">
                  <Lock className="mt-px h-4 w-4 shrink-0" />
                  <span>Stops before <b>{blocked.label}</b> — that step belongs to {blocked.roles || 'another role'}.</span>
                </li>
              )}
            </ol>
            {steps.some(s => s.to === 'GT_VERIFIED') && (
              <div className="px-5 pb-2">
                <label className="text-[11px] font-semibold text-slate-500">Client confirmation note (optional)</label>
                <textarea
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  rows={2}
                  disabled={running}
                  placeholder="e.g. Spoke with the guest, all details confirmed"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-brand-400 focus:outline-none"
                />
              </div>
            )}
            {error && <p className="mx-5 mb-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button disabled={running} onClick={() => setOpen(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                Cancel
              </button>
              <button disabled={running} onClick={run} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60">
                {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {running ? 'Running…' : `Run ${steps.length} step${steps.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
