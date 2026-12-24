'use client'

/**
 * "Apple System amended this booking — waiting for your decision."
 *
 * The daily / near-term check applies ordinary Apple System amendments by
 * itself. A risky one (new agency, total moved by half or more, dates moved
 * far, hotels or itinerary mostly gone) is split: the ordinary part goes in,
 * the risky part waits for a person. It used to wait silently in a list on
 * another page (VN44182, 22–23 Dec: never approved, finally typed by hand).
 * Now it waits HERE, on the booking, with the choice in one place: take Apple
 * System's value, or keep what OPS has. A kept value stays kept until Apple
 * System says something new.
 */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { readApiResponse } from '@/lib/utils'
import { FIELD_LABELS, SECTION_LABELS } from '@/components/bookings/applesystem-actions'

interface FieldRec { field: string; from: string | null; to: string | null }
interface Pending {
  at: string
  reason: 'auto-apply-off' | 'large-change' | 'breaker'
  notes?: string[]
  changed: string[]
  fields: FieldRec[]
  autoApplied?: string[]
  heldSections?: string[]
}

const REASON: Record<Pending['reason'], string> = {
  'large-change': 'Big change — held for a person',
  'auto-apply-off': 'Automatic updates are switched off',
  breaker: 'Many bookings changed at once in Apple System — held as a precaution',
}

const label = (k: string) =>
  FIELD_LABELS[k] ?? (SECTION_LABELS as Record<string, string>)[k] ?? k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase())

function short(v: string | null, max = 140): string {
  if (v == null || v === '') return '—'
  const s = v.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

function ago(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (!Number.isFinite(m) || m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
}

export default function AsHeldAmendment({ bookingRef, onChange }: { bookingRef: string; onChange?: () => void }) {
  const [pending, setPending] = useState<Pending | null>(null)
  const [canDecide, setCanDecide] = useState(false)
  const [choice, setChoice] = useState<Record<string, 'take' | 'keep'>>({})
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/as-held`)
      const json = await readApiResponse<{ pending: Pending | null; canDecide: boolean }>(res)
      if (!json.success) return
      setPending(json.data?.pending ?? null)
      setCanDecide(!!json.data?.canDecide)
      setChoice({})
    } catch { /* the card is informational */ }
  }, [bookingRef])

  useEffect(() => { load() }, [load])

  if (!pending) return null

  const sections = pending.heldSections ?? pending.changed.filter((c) => c in SECTION_LABELS)
  const items = [
    ...pending.fields.map((f) => ({ key: f.field, name: label(f.field), from: f.from, to: f.to })),
    ...sections.map((s) => ({ key: `section:${s}`, name: label(s), from: 'as OPS has it', to: 'Apple System\u2019s new version' })),
  ]
  const pick = (k: string) => choice[k] ?? 'take'
  const keeping = items.filter((i) => pick(i.key) === 'keep').length

  async function decide() {
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/as-held`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decisions: Object.fromEntries(items.map((i) => [i.key, pick(i.key)])) }),
      })
      const json = await readApiResponse<{ applied: string[]; kept: string[] }>(res)
      if (!json.success) throw new Error(json.error || 'Could not apply the decision')
      toast.success(json.message || 'Done')
      await load()
      onChange?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not apply the decision')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border-2 border-amber-300 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 p-4 shadow-sm">
      <div className="flex flex-wrap items-start gap-3">
        <div className="rounded-lg bg-amber-100 p-2 text-amber-700"><ShieldAlert className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-amber-900">Apple System amended this booking — waiting for your decision</p>
          <p className="text-xs text-amber-800">
            {REASON[pending.reason]} · found {ago(pending.at)}
            {pending.autoApplied?.length
              ? <> · already applied: <span className="font-semibold">{pending.autoApplied.map(label).join(', ')}</span></>
              : null}
          </p>
          {pending.notes?.length ? (
            <ul className="mt-1.5 space-y-0.5">
              {pending.notes.map((n) => (
                <li key={n} className="flex items-center gap-1 text-[11px] font-medium text-amber-900">
                  <AlertTriangle className="h-3 w-3 shrink-0" /> {n}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      <div className="mt-3 divide-y divide-amber-100 overflow-hidden rounded-lg border border-amber-200 bg-white">
        {items.map((i) => (
          <div key={i.key} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
            <span className="w-32 shrink-0 font-semibold text-slate-800">{i.name}</span>
            <span className="min-w-0 flex-1 break-words">
              <span className={pick(i.key) === 'keep' ? 'font-semibold text-slate-800' : 'text-slate-400 line-through'}>{short(i.from)}</span>
              <ArrowRight className="mx-1.5 inline h-3 w-3 text-slate-400" />
              <span className={pick(i.key) === 'take' ? 'font-semibold text-emerald-800' : 'text-slate-400 line-through'}>{short(i.to)}</span>
            </span>
            {canDecide && (
              <span className="inline-flex overflow-hidden rounded-md border border-slate-200 text-[11px] font-semibold">
                {(['take', 'keep'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={busy}
                    onClick={() => setChoice((c) => ({ ...c, [i.key]: v }))}
                    className={`px-2 py-1 transition-colors ${
                      pick(i.key) === v
                        ? v === 'take' ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-white'
                        : 'bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {v === 'take' ? 'Take Apple System' : 'Keep OPS'}
                  </button>
                ))}
              </span>
            )}
          </div>
        ))}
      </div>

      {canDecide ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={decide}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-amber-700 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            {keeping === 0 ? 'Apply from Apple System' : keeping === items.length ? 'Keep everything as OPS has it' : `Apply, keeping ${keeping} as OPS has it`}
          </button>
          <span className="text-[11px] text-amber-800">
            Re-read from Apple System when you press it. Status, tickets, drivers and confirmations are never touched. A kept value stays until Apple System changes it again.
          </span>
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-amber-800">Someone with booking-edit rights needs to decide this.</p>
      )}
    </div>
  )
}
