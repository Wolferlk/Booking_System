'use client'

/**
 * Under "File Handler" on a TravelQuoteGPT booking: where the name came from
 * (quote handler / agency handler / built the quotation), who is covering the
 * agency on a loan, and — when somebody typed a different name in OPS — what
 * TravelQuoteGPT says, with one click to use it.
 */
import { useCallback, useEffect, useState } from 'react'
import { Loader2, RefreshCw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { readApiResponse } from '@/lib/utils'

interface Mark {
  name: string | null
  source: 'quote' | 'agency' | 'delegate' | 'owner' | null
  manual?: boolean
  coveredBy?: { name: string; until: string | null } | null
  at: string
}

export default function B2cFileHandlerHint({ bookingRef, fileHandler, onChange }: {
  bookingRef: string
  fileHandler: string | null
  onChange?: () => void
}) {
  const [mark, setMark] = useState<Mark | null>(null)
  const [label, setLabel] = useState<string | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/b2c-file-handler`)
      const json = await readApiResponse<{ mark: Mark | null; sourceLabel: string | null; canEdit: boolean }>(res)
      if (json.success) {
        setMark(json.data?.mark ?? null)
        setLabel(json.data?.sourceLabel ?? null)
        setCanEdit(!!json.data?.canEdit)
      }
    } catch { /* hint only */ } finally { setLoaded(true) }
  }, [bookingRef])

  useEffect(() => { load() }, [load, fileHandler])

  async function act(use: boolean) {
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/b2c-file-handler`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(use ? { use: true } : {}),
      })
      const json = await readApiResponse(res)
      if (!json.success) throw new Error(json.error || 'Could not read TravelQuoteGPT')
      toast.success(json.message || 'Done')
      await load()
      onChange?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read TravelQuoteGPT')
    } finally {
      setBusy(false)
    }
  }

  if (!loaded) return null
  const btn = 'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-60'

  if (!mark?.name) {
    if (!canEdit) return null
    return (
      <button onClick={() => act(false)} disabled={busy} className={`${btn} mt-1 border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100`}
        title="Read the file handler from the TravelQuoteGPT quotation">
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />} From TravelQuoteGPT
      </button>
    )
  }

  return (
    <div className="mt-1 space-y-0.5">
      <p className="flex flex-wrap items-center gap-1 text-[10px] text-violet-700">
        <Sparkles className="h-3 w-3" />
        TravelQuoteGPT{mark.manual ? <> says <span className="font-semibold">{mark.name}</span></> : null} · {label}
        {canEdit && !mark.manual && (
          <button onClick={() => act(false)} disabled={busy} title="Check TravelQuoteGPT again" className="ml-0.5 text-violet-400 hover:text-violet-700">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          </button>
        )}
      </p>
      {mark.coveredBy && (
        <p className="text-[10px] text-slate-500">
          Covered by {mark.coveredBy.name}{mark.coveredBy.until ? ` until ${new Date(mark.coveredBy.until).toLocaleDateString()}` : ''}
        </p>
      )}
      {mark.manual && canEdit && (
        <button onClick={() => act(true)} disabled={busy} className={`${btn} border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100`}>
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null} Use {mark.name}
        </button>
      )}
    </div>
  )
}
