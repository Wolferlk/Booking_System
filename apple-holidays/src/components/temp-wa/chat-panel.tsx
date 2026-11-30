'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, CheckCheck, Clock, FileText, Link2, Loader2, MessageCircle, RefreshCw, Search, Send, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { ackLabel, type ChatDetail, type ChatMessage, type ChatSummary, type PhoneSession } from '@/lib/temp-wa/shared'
import { api, chatTime, errText, gradientFor, initials, sendWithConfirm, WaText } from './client'

type Tab = 'all' | 'groups' | 'linked'

export function ChatPanel({ session, chatJid, detail, canSend, reloadKey, onOpen, onSent }: {
  session: PhoneSession
  chatJid: string | null
  detail: ChatDetail | null
  canSend: boolean
  reloadKey: number
  onOpen: (chat: ChatSummary) => void
  onSent: () => void
}) {
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [loadingChats, setLoadingChats] = useState(true)
  const [q, setQ] = useState('')
  const [tab, setTab] = useState<Tab>('all')

  const loadChats = useCallback(async () => {
    const params = new URLSearchParams({ session: session.id, ...(q.trim() ? { q: q.trim() } : {}), ...(tab === 'groups' ? { groups: '1' } : {}) })
    const res = await api<ChatSummary[]>(`/api/temp-wa/chats?${params}`)
    if (res.success && res.data) setChats(res.data)
    else if (res.error) toast.error(errText(res.error), { id: 'tempwa-chats' })
    setLoadingChats(false)
  }, [session.id, q, tab])

  useEffect(() => {
    const t = setTimeout(loadChats, q ? 300 : 0)
    return () => clearTimeout(t)
  }, [loadChats, q, reloadKey])
  useEffect(() => {
    const t = setInterval(loadChats, 10_000)
    return () => clearInterval(t)
  }, [loadChats])

  const shown = useMemo(() => tab === 'linked' ? chats.filter(c => c.links.length) : chats, [chats, tab])
  const current = chats.find(c => c.jid === chatJid) ?? null

  return (
    <div className="flex min-w-0 flex-1">
      {/* Chat list */}
      <div className="flex w-[300px] shrink-0 flex-col border-r border-slate-200/80 bg-white">
        <div className="shrink-0 space-y-2 border-b border-slate-100 p-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search chats or groups"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-[12.5px] outline-none transition focus:border-emerald-300 focus:bg-white" />
            {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"><X className="h-3.5 w-3.5" /></button>}
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5">
            {(['all', 'groups', 'linked'] as Tab[]).map(t => (
              <button key={t} onClick={() => setTab(t)}
                className={`rounded-md py-1 text-[11px] font-bold capitalize transition ${tab === t ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loadingChats && <div className="flex justify-center py-8 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>}
          {!loadingChats && shown.length === 0 && (
            <p className="px-6 py-10 text-center text-xs text-slate-400">
              {tab === 'linked' ? 'No chats linked to bookings yet.' : 'No chats yet. Groups appear after the phone connects; other chats appear as messages arrive.'}
            </p>
          )}
          {shown.map(c => (
            <button key={c.jid} onClick={() => onOpen(c)}
              className={`flex w-full items-center gap-2.5 border-b border-slate-50 px-3 py-2.5 text-left transition ${c.jid === chatJid ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}>
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br text-[13px] font-bold text-white ${gradientFor(c.jid)}`}>
                {c.isGroup ? <Users className="h-4 w-4" /> : initials(c.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1">
                  <span className="truncate text-[13px] font-bold text-slate-900">{c.name}</span>
                  <span className="ml-auto shrink-0 text-[10.5px] text-slate-400">{chatTime(c.last?.ts ?? c.ts)}</span>
                </span>
                <span className="flex items-center gap-1">
                  <span className="truncate text-[11.5px] text-slate-500">
                    {c.last ? `${c.last.fromMe ? 'You: ' : ''}${c.last.text}` : c.isGroup ? `${c.participants ?? '?'} members` : c.phone ? `+${c.phone}` : ''}
                  </span>
                  {c.unread > 0 && <span className="ml-auto grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">{c.unread}</span>}
                </span>
                {c.links.length > 0 && (
                  <span className="mt-0.5 flex flex-wrap gap-1">
                    {c.links.slice(0, 3).map(l => (
                      <span key={l.id} className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1 py-px text-[9.5px] font-bold text-emerald-800">
                        <Link2 className="h-2.5 w-2.5" /> {l.shownRef}
                      </span>
                    ))}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Thread */}
      {chatJid ? (
        <Thread key={`${session.id}|${chatJid}`} session={session} jid={chatJid} name={current?.name ?? detail?.name ?? 'Chat'}
          detail={detail} canSend={canSend} onSent={() => { onSent(); loadChats() }} />
      ) : (
        <div className="grid flex-1 place-items-center bg-[#efeae2]">
          <div className="max-w-xs text-center text-slate-500">
            <MessageCircle className="mx-auto mb-3 h-10 w-10 text-emerald-500/60" />
            <p className="text-sm font-bold text-slate-700">Pick a chat or a pending message</p>
            <p className="mt-1 text-xs">Click a pending message on the left to jump to its linked group, or open a chat to link it to a booking.</p>
          </div>
        </div>
      )}
    </div>
  )
}

function Thread({ session, jid, name, detail, canSend, onSent }: {
  session: PhoneSession; jid: string; name: string; detail: ChatDetail | null; canSend: boolean; onSent: () => void
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)

  const load = useCallback(async () => {
    const res = await api<{ messages: ChatMessage[] }>(`/api/temp-wa/messages?session=${encodeURIComponent(session.id)}&jid=${encodeURIComponent(jid)}`)
    if (res.success && res.data) setMessages(res.data.messages)
    setLoading(false)
  }, [session.id, jid])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [load])
  useEffect(() => {
    const el = scroller.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [messages])

  const isGroup = jid.endsWith('@g.us')
  const nameOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of detail?.participants ?? []) if (p.phone) m.set(p.phone, `+${p.phone}`)
    return (msg: ChatMessage) => msg.senderName || (msg.senderPhone ? m.get(msg.senderPhone) ?? `+${msg.senderPhone}` : 'Member')
  }, [detail])

  const onlyLink = detail?.links.length === 1 ? detail.links[0] : null

  async function send() {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    const ok = await sendWithConfirm({
      sessionId: session.id, chatJid: jid, chatName: name, kind: 'free', text: body,
      ref: onlyLink?.bookingRef ?? null, audience: onlyLink?.audience,
    })
    setSending(false)
    if (ok) { setText(''); atBottom.current = true; load(); onSent() }
  }

  let lastDay = ''
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-[#efeae2]">
      <div className="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br text-xs font-bold text-white ${gradientFor(jid)}`}>
          {isGroup ? <Users className="h-4 w-4" /> : initials(name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-extrabold text-slate-900">{name}</p>
          <p className="truncate text-[11px] text-slate-500">
            {isGroup ? `${detail?.participants.length ?? '…'} members` : detail?.phone ? `+${detail.phone}` : ''}
            {detail?.links.length ? ` · linked to ${detail.links.map(l => l.shownRef).join(', ')}` : ' · not linked to a booking'}
          </p>
        </div>
        <button onClick={load} title="Refresh" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-emerald-600">
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      <div ref={scroller} onScroll={e => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}
        className="min-h-0 flex-1 space-y-1 overflow-y-auto px-[6%] py-4">
        {loading && <div className="flex justify-center py-6 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>}
        {!loading && messages.length === 0 && (
          <p className="mx-auto mt-10 max-w-xs rounded-xl bg-white/80 p-3 text-center text-xs text-slate-500">
            No recent messages cached for this chat yet. New messages show here as they arrive; your sends appear straight away.
          </p>
        )}
        {messages.map(m => {
          const day = new Date(m.ts * 1000).toDateString()
          const sep = day !== lastDay
          lastDay = day
          return (
            <div key={m.id}>
              {sep && (
                <p className="my-3 text-center">
                  <span className="rounded-lg bg-white/90 px-2.5 py-1 text-[10.5px] font-semibold text-slate-500 shadow-sm">
                    {new Date(m.ts * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
                  </span>
                </p>
              )}
              <div className={`flex ${m.fromMe ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[78%] rounded-xl px-2.5 py-1.5 text-[13px] leading-snug shadow-sm ${m.fromMe ? 'rounded-tr-sm bg-[#d9fdd3]' : 'rounded-tl-sm bg-white'}`}>
                  {isGroup && !m.fromMe && <p className="mb-0.5 text-[11px] font-bold text-emerald-700">{nameOf(m)}</p>}
                  {m.media && (
                    <p className="mb-1 inline-flex items-center gap-1 rounded-md bg-black/5 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                      <FileText className="h-3 w-3" /> {m.fileName || m.pollName || m.media}
                    </p>
                  )}
                  {m.text && <p className="whitespace-pre-wrap break-words text-slate-800"><WaText text={m.text} /></p>}
                  <p className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-slate-400">
                    {new Date(m.ts * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                    {m.fromMe && <Tick status={m.status} />}
                  </p>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-[#f0f2f5] px-3 py-2.5">
        {!canSend && <p className="mb-1.5 text-center text-[11px] font-semibold text-amber-700">Sending is not available right now (see the banner at the top).</p>}
        <div className="flex items-end gap-2">
          <textarea value={text} onChange={e => setText(e.target.value)} rows={1}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
            disabled={!canSend || sending}
            placeholder={`Message ${name}${onlyLink ? ` (logged on ${onlyLink.shownRef})` : ''}`}
            className="max-h-36 min-h-[42px] flex-1 resize-none rounded-xl border-0 bg-white px-3.5 py-2.5 text-[13.5px] shadow-sm outline-none ring-1 ring-slate-200 focus:ring-emerald-300 disabled:opacity-60" />
          <button onClick={send} disabled={!canSend || sending || !text.trim()} title="Send (Enter)"
            className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-emerald-500 text-white shadow-md transition hover:bg-emerald-600 disabled:bg-slate-300">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
        <p className="mt-1 text-center text-[10px] text-slate-400">Goes from the linked phone, spaced a few seconds apart with “typing…”. Opening a chat here never sends blue ticks.</p>
      </div>
    </div>
  )
}

function Tick({ status }: { status: number | null }) {
  const a = ackLabel(status)
  if (a === 'read') return <CheckCheck className="h-3.5 w-3.5 text-sky-500" />
  if (a === 'delivered') return <CheckCheck className="h-3.5 w-3.5" />
  if (a === 'sent') return <Check className="h-3.5 w-3.5" />
  return <Clock className="h-3 w-3" />
}
