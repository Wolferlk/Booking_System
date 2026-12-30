import { AlertTriangle, Bus, Clock, MessageSquareText, Package, Users } from 'lucide-react'
import type { SoldLine } from '@/lib/b2c-sold-lines'

/**
 * What the Aahaas order sold for one agenda row: vehicle and seats, package,
 * running hours and the desk's remark, as Travel Quote GPT shows them.
 * Read-only: nothing here is saved on the agenda. Documents print a shorter,
 * guest-safe version of it (`soldDocText`).
 */
export default function SoldLineStrip({ line, className = '' }: { line: SoldLine | null | undefined; className?: string }) {
  if (!line || !(line.vehicle || line.package || line.hours || line.remark)) return null
  const small = [
    line.category,
    line.productId ? `#${line.productId}` : null,
    line.byHand ? 'chosen by hand' : null,
  ].filter(Boolean).join(' · ')
  const chip = 'inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold'
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`} title="From the Aahaas order and its Travel Quote GPT quotation">
      {line.vehicle && (
        <span className={`${chip} border-sky-200 bg-sky-50 text-sky-700`}>
          <Bus className="h-3 w-3 flex-shrink-0" /><span className="break-words">{line.vehicle}</span>
        </span>
      )}
      {line.package && (
        <span className={`${chip} border-violet-200 bg-violet-50 text-violet-700`}>
          <Package className="h-3 w-3 flex-shrink-0" /><span className="break-words">{line.package}</span>
        </span>
      )}
      {line.hours && (
        <span title="Hours this rate runs. Not a confirmed pickup time." className={`${chip} border-slate-200 bg-slate-50 text-slate-600`}>
          <Clock className="h-3 w-3 flex-shrink-0" />Runs {line.hours}
        </span>
      )}
      {line.travelling != null && (
        <span className={`${chip} border-slate-200 bg-slate-50 text-slate-600`}>
          <Users className="h-3 w-3 flex-shrink-0" />{line.travelling} travelling
        </span>
      )}
      {small && <span className="text-[11px] text-slate-400">{small}</span>}
      {line.bookedAs && (
        <span title="The quotation and the store order hold different packages. Check which one to arrange."
          className={`${chip} border-amber-300 bg-amber-50 text-amber-800`}>
          <AlertTriangle className="h-3 w-3 flex-shrink-0" />Order booked as {line.bookedAs}
        </span>
      )}
      {line.remark && (
        <p className="flex w-full items-start gap-1.5 border-l-2 border-amber-400 pl-2 text-[11px] font-medium text-amber-800">
          <MessageSquareText className="mt-0.5 h-3 w-3 flex-shrink-0" />
          <span className="min-w-0 break-words"><span className="mr-1 text-[10px] font-bold uppercase tracking-wide">Remark</span>{line.remark}</span>
        </p>
      )}
    </div>
  )
}
