'use client'

/**
 * A WhatsApp message body as the guest's phone shows it: *bold*, _italic_,
 * ~strike~ and tappable links — instead of the raw markers (QA #16: "the
 * message formatting in OPS differs from what the guest receives").
 *
 * Parsing is lib/wa-text.ts (the same rules the email copy uses), so a marker
 * only counts where WhatsApp would count it: "2 * 3 * 4" and snake_case stay
 * as typed. An optional search term is highlighted inside every span, so the
 * inbox / mini-chat search keeps working on formatted text.
 */
import { parseWaText } from '@/lib/wa-text'

function marked(text: string, query: string, markClassName: string, keyBase: string) {
  const q = query.trim()
  if (!q) return text
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
  return parts.map((p, i) =>
    p.toLowerCase() === q.toLowerCase()
      ? <mark key={`${keyBase}-${i}`} className={markClassName}>{p}</mark>
      : <span key={`${keyBase}-${i}`}>{p}</span>,
  )
}

export function WaFormattedText({ text, query = '', markClassName = 'rounded bg-amber-200 px-0.5 text-slate-900' }: {
  text: string
  /** Search term to highlight; empty for none. */
  query?: string
  markClassName?: string
}) {
  return (
    <>
      {parseWaText(text).map((span, i) => {
        const inner = marked(span.text, query, markClassName, String(i))
        switch (span.kind) {
          case 'bold':   return <strong key={i} className="font-semibold">{inner}</strong>
          case 'italic': return <em key={i}>{inner}</em>
          case 'strike': return <s key={i}>{inner}</s>
          case 'link':
            return (
              <a key={i} href={span.text} target="_blank" rel="noopener noreferrer"
                 onClick={e => e.stopPropagation()}
                 className="break-all text-sky-700 underline underline-offset-2 hover:text-sky-800 [html.bk-dark_&]:text-sky-300">
                {inner}
              </a>
            )
          default:       return <span key={i}>{inner}</span>
        }
      })}
    </>
  )
}
