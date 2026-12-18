'use client'

/**
 * "Guest PDF" strip under the Guest delivery card on the agenda page.
 *
 * Keeps the page copy of "Download with all details" current in the background
 * (useAgendaPagePdf) and says, in one line, which document the automatic sends
 * will attach: this exact page copy, or — while it is being redrawn — the
 * system PDF with all details. See lib/agenda-page-pdf.ts.
 */

import { motion, useReducedMotion } from 'framer-motion'
import { CheckCircle2, Eye, FileText, Loader2, RefreshCw, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAgendaPagePdf } from './agenda-page-pdf-capture'

function when(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const mins = Math.floor((Date.now() - d.getTime()) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function AgendaPagePdfStrip({
  bookingRef, refreshKey, enabled,
}: { bookingRef: string; refreshKey: unknown; enabled: boolean }) {
  const still = Boolean(useReducedMotion())
  const { status, busy, error, captureNow } = useAgendaPagePdf(bookingRef, { enabled, bump: refreshKey })
  if (!enabled) return null

  const good = !!status?.current && !busy
  const tone = busy ? 'sky' : good ? 'emerald' : error ? 'rose' : 'amber'
  const ring = {
    sky: 'border-sky-200 bg-sky-50/70',
    emerald: 'border-emerald-200 bg-emerald-50/70',
    rose: 'border-rose-200 bg-rose-50/70',
    amber: 'border-amber-200 bg-amber-50/70',
  }[tone]

  return (
    <div className={cn('rounded-2xl border px-4 py-3 flex items-start gap-3', ring)}>
      <div className="relative mt-0.5">
        {/* A page that "prints" itself while the copy is being drawn. */}
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white shadow-sm border border-slate-200">
          <FileText className={cn('h-4 w-4', good ? 'text-emerald-600' : busy ? 'text-sky-600' : 'text-amber-600')} />
        </span>
        {busy && !still && (
          <motion.span
            aria-hidden
            className="absolute left-1.5 right-1.5 h-0.5 rounded-full bg-sky-500"
            initial={{ top: 6 }}
            animate={{ top: [6, 28, 6] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Guest PDF · automatic sends</p>
        <p className="mt-0.5 text-[13px] font-semibold text-slate-800 flex items-center gap-1.5 flex-wrap">
          {busy ? (
            <><Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" /> Drawing “Download with all details” for the guest…</>
          ) : good ? (
            <><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Same document as “Download with all details”</>
          ) : status?.exists ? (
            <><TriangleAlert className="h-3.5 w-3.5 text-amber-600" /> Booking changed — page copy out of date</>
          ) : (
            <><TriangleAlert className="h-3.5 w-3.5 text-amber-600" /> No page copy yet</>
          )}
        </p>
        <p className="mt-0.5 text-[11px] text-slate-500 leading-snug">
          {good
            ? <>D-3 release and the Reconfirmation desk attach this exact PDF{status?.pages ? ` · ${status.pages} page${status.pages === 1 ? '' : 's'}` : ''}{status?.at ? ` · drawn ${when(status.at)}` : ''}{status?.by ? ` by ${status.by}` : ''}.</>
            : error
              ? <span className="text-rose-700">{error} Sends use the system PDF with all details until it is redrawn.</span>
              : status?.note ?? 'Checking…'}
        </p>
      </div>

      <div className="flex flex-col items-end gap-1.5 shrink-0">
        {status?.exists && (
          <a
            href={`/api/bookings/${encodeURIComponent(bookingRef)}/agenda/page-pdf?file=1`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800"
          >
            <Eye className="h-3 w-3" /> View
          </a>
        )}
        <button
          onClick={() => void captureNow('manual')}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-slate-400 disabled:opacity-50"
          title="Redraw the guest PDF from this page now"
        >
          <RefreshCw className={cn('h-3 w-3', busy && 'animate-spin')} /> Redraw
        </button>
      </div>
    </div>
  )
}
