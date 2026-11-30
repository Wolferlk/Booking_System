'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, Keyboard, Loader2, Paperclip, Play, SkipForward, Square, X } from 'lucide-react'
import { toast } from 'sonner'
import { KIND_INFO, type PhoneSession, type PreviewResult, type QueueItem } from '@/lib/temp-wa/shared'
import { api, errText, sendWithConfirm, shortDay, WaText } from './client'
import { KIND_ICON, KIND_TINT } from './queue-panel'

type Outcome = 'sent' | 'skipped' | 'failed'

/**
 * Walks the desk through each pending message with its linked chat. A person
 * presses Send (Ctrl+Enter) for every single one: nothing is sent in bulk, and
 * the bridge spaces sends out on top of that.
 */
export function SendRun({ items, session, onOpenChat, onClose }: {
  items: QueueItem[]
  session: PhoneSession
  onOpenChat: (jid: string, name: string | null) => void
  onClose: (sentAny: boolean) => void
}) {
  const [index, setIndex] = useState(0)
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({})
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [text, setText] = useState('')
  const [attach, setAttach] = useState(true)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)

  const item = items[index] ?? null
  const link = item?.links.find(l => l.sessionId === session.id) ?? null
  const done = index >= items.length
  const sentCount = Object.values(outcomes).filter(o => o === 'sent').length
  const isDoc = item?.kind === 'day7' || item?.kind === 'day3'

  useEffect(() => {
    if (!item || !link) return
    onOpenChat(link.chatJid, link.chatName)
    let cancelled = false
    setLoading(true)
    setPreview(null)
    setAttach(true)
    api<PreviewResult>('/api/temp-wa/preview', { method: 'POST', body: JSON.stringify({ ref: item.bookingRef, kind: item.kind, date: item.date }) })
      .then(res => {
        if (cancelled) return
        setLoading(false)
        if (res.success && res.data) { setPreview(res.data); setText(res.data.text ?? '') } else toast.error(errText(res.error))
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  const next = useCallback((o: Outcome) => {
    if (item) setOutcomes(p => ({ ...p, [item.key]: o }))
    setIndex(i => i + 1)
  }, [item])

  const send = useCallback(async () => {
    if (!item || !link || sending || loading) return
    if (!text.trim() && !(isDoc && attach)) return
    setSending(true)
    const ok = await sendWithConfirm({
      sessionId: session.id, chatJid: link.chatJid, chatName: link.chatName, ref: item.bookingRef,
      kind: item.kind, date: item.date, text, attach: isDoc && attach, audience: link.audience,
    })
    setSending(false)
    if (ok) next('sent')
  }, [item, link, sending, loading, text, isDoc, attach, session.id, next])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inText = document.activeElement === textRef.current
      if (e.key === 'Escape') { e.preventDefault(); onClose(sentCount > 0) }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send() }
      else if (!inText && (e.key === 's' || e.key === 'S') && !sending) { e.preventDefault(); next('skipped') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [send, next, sending, onClose, sentCount])

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-3.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-emerald-500 to-green-600 text-white"><Play className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-extrabold text-slate-900">Send Run · {session.label}</p>
            <p className="text-[11.5px] text-slate-500">{Math.min(index + 1, items.length)} of {items.length} · {sentCount} sent</p>
          </div>
          <button onClick={() => onClose(sentCount > 0)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="h-1 bg-slate-100">
          <div className="h-1 bg-emerald-500 transition-all" style={{ width: `${(Math.min(index, items.length) / Math.max(1, items.length)) * 100}%` }} />
        </div>

        {done ? (
          <div className="p-10 text-center">
            <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-emerald-500" />
            <p className="text-lg font-extrabold text-slate-900">Run finished</p>
            <p className="mt-1 text-sm text-slate-500">
              {sentCount} sent · {Object.values(outcomes).filter(o => o === 'skipped').length} skipped
            </p>
            <button onClick={() => onClose(sentCount > 0)} className="mt-5 rounded-xl bg-slate-900 px-5 py-2 text-sm font-bold text-white">Close</button>
          </div>
        ) : item && (
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <div className="flex items-start gap-3">
              {(() => { const Icon = KIND_ICON[item.kind]; return (
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white ${KIND_TINT[item.kind]}`}><Icon className="h-5 w-5" /></span>
              ) })()}
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-extrabold text-slate-900">{item.shownRef} · {item.leadName ?? 'Guest'}</p>
                <p className="text-[12.5px] text-slate-600">{KIND_INFO[item.kind].label} · {shortDay(item.date)}{item.dayNo ? ` · Day ${item.dayNo}` : ''}</p>
                <p className="mt-0.5 text-[12px] font-semibold text-emerald-700">→ {link?.chatName ?? 'chat'}</p>
              </div>
            </div>

            {loading && <div className="flex justify-center py-10 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>}
            {!loading && preview && !preview.text && (
              <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">{preview.empty ?? 'Nothing to send'}. Press S to skip.</p>
            )}
            {!loading && preview?.text && (
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <div className="max-h-[42vh] overflow-y-auto rounded-xl bg-[#efeae2] p-3">
                  <div className="ml-auto max-w-full rounded-xl rounded-tr-sm bg-[#d9fdd3] p-2.5 text-[12.5px] leading-snug text-slate-800 shadow-sm">
                    <WaText text={text} />
                  </div>
                </div>
                <div className="flex flex-col">
                  <textarea ref={textRef} value={text} onChange={e => setText(e.target.value)}
                    className="min-h-[200px] flex-1 rounded-xl border border-slate-200 p-2.5 font-mono text-[11.5px] outline-none focus:border-emerald-300" />
                  {isDoc && (
                    <label className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold text-slate-700">
                      <input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} className="accent-emerald-600" />
                      <Paperclip className="h-3.5 w-3.5" /> Attach {preview.attachment ?? 'PDF'}
                    </label>
                  )}
                  {preview.extraFiles > 0 && <p className="mt-1 text-[11px] text-slate-500">{preview.extraFiles} ticket file(s) are not sent from here.</p>}
                </div>
              </div>
            )}
          </div>
        )}

        {!done && (
          <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
            <p className="hidden items-center gap-1 text-[11px] text-slate-400 sm:flex"><Keyboard className="h-3.5 w-3.5" /> Ctrl+Enter send · S skip · Esc stop</p>
            <button onClick={() => onClose(sentCount > 0)} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12.5px] font-bold text-slate-600"><Square className="h-3.5 w-3.5" /> Stop</button>
            <button onClick={() => next('skipped')} disabled={sending} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12.5px] font-bold text-slate-600 disabled:opacity-50"><SkipForward className="h-3.5 w-3.5" /> Skip</button>
            <button onClick={send} disabled={sending || loading || !preview?.text}
              className="inline-flex min-w-[150px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-[12.5px] font-bold text-white shadow-sm hover:bg-emerald-600 disabled:bg-slate-300">
              {sending ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Sending (typing…)</> : <>Send &amp; next</>}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
