import { Package } from 'lucide-react'
import { packageInNotes } from '@/lib/b2c-package'

/** The package the store sold this ticket on ("Premium ticket") — what to actually buy. */
export default function PackageChip({ notes, label, className = '' }: { notes?: string | null; label?: string | null; className?: string }) {
  const text = label ?? packageInNotes(notes)
  if (!text) return null
  return (
    <span title={`Package sold: ${text}`}
      className={`inline-flex max-w-full items-center gap-1 rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 ${className}`}>
      <Package className="h-3 w-3 flex-shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  )
}
