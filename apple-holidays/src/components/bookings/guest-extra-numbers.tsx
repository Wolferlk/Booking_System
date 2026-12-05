'use client'

/**
 * Extra guest WhatsApp numbers on the Guest / Tourist Contact card.
 *
 * The main WhatsApp field stays as it is; below it staff can add more numbers
 * (another traveller, a family member…). Every extra number gets the same
 * automatic WhatsApp messages and AI calls as the main one — see
 * lib/guest-extra-numbers.ts. The page owns the list and saves it with the
 * rest of the contact info; this component only renders it and shows, per
 * saved number, where its AI calls stand.
 */
import { useEffect, useState } from 'react'
import { Plus, X, MessageCircle, Copy, Bot } from 'lucide-react'
import { toast } from 'sonner'
import { IntlPhoneInput } from '@/components/bookings/intl-phone-input'
import { checkPhone, type DialCountry } from '@/lib/phone-intl'

export const MAX_EXTRA_WHATSAPP = 4

interface NumberState { phone: string; slot: number; teRef: string; status: string | null }

const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')

/** Load the saved extra numbers (digits) + their AI-call states. */
export function useGuestExtraNumbers(bookingRef: string, reloadKey: number) {
  const [numbers, setNumbers] = useState<NumberState[] | null>(null)
  useEffect(() => {
    let alive = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/guest-numbers`)
      .then(r => r.json())
      .then(j => { if (alive) setNumbers(j?.success ? (j.data.numbers as NumberState[]) : []) })
      .catch(() => { if (alive) setNumbers([]) })
    return () => { alive = false }
  }, [bookingRef, reloadKey])
  return numbers
}

function CallChip({ status, saved }: { status: string | null | undefined; saved: boolean }) {
  const [label, cls] = !saved
    ? ['New — saves with contact', 'border-sky-200 bg-sky-50 text-sky-700']
    : status === 'active'
      ? ['AI calls on', 'border-emerald-200 bg-emerald-50 text-emerald-700']
      : status === 'paused'
        ? ['AI calls paused', 'border-amber-200 bg-amber-50 text-amber-700']
        : status
          ? [`AI calls ${status}`, 'border-slate-200 bg-slate-50 text-slate-500']
          : ['AI calls follow main number', 'border-slate-200 bg-slate-50 text-slate-500']
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium ${cls}`}>
      <Bot className="h-3 w-3" /> {label}
    </span>
  )
}

/** Edit mode: one input per extra number + "Add another" button. */
export function GuestExtraNumbersEditor({
  value, onChange, hint, states, mainNumber,
}: {
  value: string[]
  onChange: (next: string[]) => void
  hint: DialCountry | null
  states: NumberState[] | null
  /** The main WhatsApp (or phone) as typed — extra numbers need it first. */
  mainNumber: string
}) {
  const byDigits = new Map((states ?? []).map(s => [s.phone, s]))
  const canAdd = value.length < MAX_EXTRA_WHATSAPP && !!mainNumber.trim()
  return (
    <div className="mt-2 space-y-2">
      {value.map((v, i) => {
        const v2 = checkPhone(v, hint)
        const d = v2.state === 'valid' ? v2.digits : digits(v)
        const saved = byDigits.get(d)
        return (
          <div key={i} className="rounded-lg border border-dashed border-slate-200 p-2">
            <div className="mb-1 flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-500">Extra WhatsApp {i + 2}</span>
              <CallChip status={saved?.status} saved={!!saved} />
              <button
                type="button"
                onClick={() => onChange(value.filter((_, j) => j !== i))}
                className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                title="Remove this number"
              >
                <X className="h-3.5 w-3.5" /> Remove
              </button>
            </div>
            <IntlPhoneInput kind="whatsapp" hint={hint} compact value={v}
              onChange={nv => onChange(value.map((x, j) => (j === i ? nv : x)))} />
          </div>
        )
      })}
      <button
        type="button"
        disabled={!canAdd}
        onClick={() => onChange([...value, ''])}
        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-green-300 px-2.5 py-1.5 text-xs font-medium text-green-700 hover:bg-green-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-300 disabled:hover:bg-transparent"
        title={!mainNumber.trim() ? 'Add the main WhatsApp number first' : value.length >= MAX_EXTRA_WHATSAPP ? `Up to ${MAX_EXTRA_WHATSAPP} extra numbers` : undefined}
      >
        <Plus className="h-3.5 w-3.5" /> Add another WhatsApp number
      </button>
      {value.length > 0 && (
        <p className="text-[10px] leading-snug text-slate-400">
          Every extra number gets the same daily trip plan, feedback request, tickets and AI calls as the main number.
          New numbers get the WhatsApp “Allow calls” request when you save.
        </p>
      )}
    </div>
  )
}

/** Read-only mode: the saved extra numbers. */
export function GuestExtraNumbersList({ states }: { states: NumberState[] | null }) {
  if (!states?.length) return null
  return (
    <>
      {states.map((s, i) => (
        <div key={s.slot} className="flex items-center gap-3">
          <MessageCircle className="h-4 w-4 flex-shrink-0 text-green-400" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-400">Extra WhatsApp {i + 2}</p>
            <span className="text-sm text-slate-700">+{s.phone}</span>
            <span className="ml-2 align-middle"><CallChip status={s.status} saved /></span>
          </div>
          <button
            onClick={() => { navigator.clipboard.writeText(`+${s.phone}`); toast.success('WhatsApp number copied') }}
            className="flex-shrink-0 text-slate-300 hover:text-slate-500"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </>
  )
}
