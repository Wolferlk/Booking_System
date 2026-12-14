'use client'

/**
 * AI Mails — one conversation: header, everyone on it, an AI summary, the
 * message timeline and a reply-all composer with AI writing tools.
 * Nothing is sent until the desk presses Send.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ElementType } from 'react'
import Link from 'next/link'
import {
  ArrowLeft, RefreshCw, Sparkles, ExternalLink, Send, Loader2, Undo2, Wand2, Scissors, Briefcase, Smile,
  SpellCheck, Languages, Paperclip, ChevronDown, ChevronUp, AlertTriangle, FlaskConical, CornerDownLeft,
  Reply, Brain, ListChecks, CircleAlert, CheckCircle2, MessageSquareQuote, Users,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  SOURCE_META, STATE_META, uniqAddresses,
  type AiMode, type AiSummary, type MailMessageView, type MailThreadDetail,
} from '@/lib/ai-mails/shared'
import { Avatar, AddressChips, MailBody, EmptyState } from './mail-bits'

const COUNTRY_FLAG: Record<string, string> = { VIETNAM: '🇻🇳', SRILANKA: '🇱🇰', SINGAPORE: '🇸🇬', MALAYSIA: '🇲🇾', SINGAPORE_MALAYSIA: '🇸🇬' }
const LANGS = ['English', 'Vietnamese', 'Sinhala', 'Hindi', 'Malay', 'French', 'German', 'Arabic', 'Chinese']

/** Unsent drafts survive switching threads (this tab only). */
const DRAFTS = new Map<string, { text: string; to: string[]; cc: string[] }>()

function fmtFull(s: string) {
  return new Date(s).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}
function dayKey(s: string) {
  return new Date(s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

const SENTIMENT: Record<AiSummary['sentiment'], { label: string; cls: string }> = {
  positive:  { label: 'Positive',  cls: 'bg-emerald-100 text-emerald-700' },
  neutral:   { label: 'Neutral',   cls: 'bg-slate-100 text-slate-600' },
  concerned: { label: 'Concerned', cls: 'bg-amber-100 text-amber-700' },
  urgent:    { label: 'Urgent',    cls: 'bg-rose-100 text-rose-700' },
}

export default function ThreadView({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<MailThreadDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<AiSummary | null>(null)
  const [summaryBusy, setSummaryBusy] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [showAllPeople, setShowAllPeople] = useState(false)

  // Composer
  const [to, setTo] = useState<string[]>([])
  const [cc, setCc] = useState<string[]>([])
  const [text, setText] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [aiBusy, setAiBusy] = useState<AiMode | null>(null)
  const [aiNote, setAiNote] = useState('')
  const [instruction, setInstruction] = useState('')
  const [lang, setLang] = useState('Vietnamese')
  const [langOpen, setLangOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [composerOpen, setComposerOpen] = useState(true)
  const bottomRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(async (sync: boolean) => {
    if (sync) setSyncing(true)
    try {
      const r = await fetch(`/api/ai-mails/${id}${sync ? '?sync=true' : ''}`).then(x => x.json())
      if (!r.success) throw new Error(r.error || 'Could not open the mail')
      const d = r.data as MailThreadDetail
      setDetail(d)
      setError(null)
      if (d.syncError) toast.warning(`Mailbox not reachable — showing saved messages. ${d.syncError.slice(0, 120)}`)
      return d
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the mail')
      return null
    } finally {
      setLoading(false); setSyncing(false)
    }
  }, [id])

  // Open: sync from the mailbox, set up the composer, mark replies read.
  useEffect(() => {
    let live = true
    setLoading(true); setDetail(null); setSummary(null); setAiNote(''); setHistory([]); setExpanded(new Set())
    load(true).then(d => {
      if (!live || !d) return
      const saved = DRAFTS.get(id)
      setTo(saved?.to ?? d.replyTo)
      setCc(saved?.cc ?? d.replyCc)
      setText(saved?.text ?? '')
      const msgs = d.messages
      setExpanded(new Set(msgs.slice(-2).map(m => m.id)))
      if (d.row.unreadReplies > 0) {
        fetch(`/api/ai-mails/${id}`, { method: 'PATCH' }).then(() => onChanged()).catch(() => undefined)
      }
      setTimeout(() => bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }), 250)
    })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => {
    if (!detail) return
    if (text || to.join() !== detail.replyTo.join() || cc.join() !== detail.replyCc.join()) DRAFTS.set(id, { text, to, cc })
    else DRAFTS.delete(id)
  }, [id, text, to, cc, detail])

  const people = useMemo(() => {
    if (!detail) return { to: [] as string[], cc: [] as string[] }
    const toList = uniqAddresses([...detail.row.to, ...detail.messages.filter(m => m.direction === 'IN').map(m => m.fromAddress)], [detail.mailbox])
    const ccList = uniqAddresses([...detail.row.cc, ...detail.messages.flatMap(m => [...m.to, ...m.cc])], [detail.mailbox, ...toList])
    return { to: toList, cc: ccList }
  }, [detail])

  const runAi = async (mode: AiMode, extra: Record<string, string> = {}) => {
    if (mode !== 'draft' && mode !== 'summary' && !text.trim()) { toast.error('Write something first — the AI edits the text in the box.'); return }
    if (mode === 'summary') setSummaryBusy(true); else setAiBusy(mode)
    try {
      const r = await fetch('/api/ai-mails/ai', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId: id, mode, text, ...extra }),
      }).then(x => x.json())
      if (!r.success) throw new Error(r.error || 'AI failed')
      if (mode === 'summary') { setSummary(r.data.summary); return }
      setHistory(h => [...h.slice(-19), text])
      setText(r.data.text)
      setAiNote(r.data.note || '')
      setComposerOpen(true)
      setTimeout(() => taRef.current?.focus(), 50)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'AI failed')
    } finally {
      setAiBusy(null); setSummaryBusy(false)
    }
  }

  const undo = () => {
    if (!history.length) return
    setText(history[history.length - 1])
    setHistory(history.slice(0, -1))
    setAiNote('')
  }

  const send = async (startNew = false) => {
    if (!detail) return
    if (!text.trim()) { toast.error('The message is empty'); return }
    if (!to.length) { toast.error('Add at least one "To" address'); return }
    setSending(true)
    try {
      const res = await fetch(`/api/ai-mails/${id}/reply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to, cc, text, startNew }),
      })
      const r = await res.json()
      if (r.code === 'THREAD_GONE') {
        if (confirm(`${r.error}\n\nSend it as a NEW mail instead (subject "RE: ${detail.row.subject.slice(0, 80)}")?`)) {
          setSending(false)
          return send(true)
        }
        return
      }
      if (!r.success) throw new Error(r.error || 'Not sent')
      toast.success(r.message || 'Sent')
      DRAFTS.delete(id)
      setText(''); setHistory([]); setAiNote('')
      await load(false)
      onChanged()
      setTimeout(() => bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }), 200)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Not sent')
    } finally {
      setSending(false)
    }
  }

  if (loading && !detail) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-400 p-10">
        <div className="relative w-12 h-12">
          <div className="absolute inset-0 rounded-full border-4 border-violet-100" />
          <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-violet-500 animate-spin" />
        </div>
        <span className="text-sm">Opening the conversation and checking the mailbox…</span>
      </div>
    )
  }
  if (error || !detail) {
    return <EmptyState icon={<AlertTriangle className="w-8 h-8" />} title="Could not open this mail">{error}</EmptyState>
  }

  const row = detail.row
  const state = STATE_META[row.state]
  const source = SOURCE_META[row.source]
  const msgs = detail.messages
  const words = text.trim() ? text.trim().split(/\s+/).length : 0

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ── Header ── */}
      <div className="shrink-0 border-b border-slate-200 bg-white/80 backdrop-blur px-4 sm:px-5 py-3">
        <div className="flex items-start gap-3">
          <button type="button" onClick={onBack} className="lg:hidden mt-0.5 rounded-lg p-1.5 hover:bg-slate-100 text-slate-500" aria-label="Back to the list">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug break-words">{row.subject || '(no subject)'}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${state.chip}`} title={state.hint}>
                <span className={`w-1.5 h-1.5 rounded-full ${state.dot}`} /> {state.label}
              </span>
              <span className={`rounded-full border px-2 py-0.5 font-semibold ${source.chip}`} title={source.hint}>{source.label}</span>
              {row.bookingRef && (
                <Link href={`/dashboard/bookings/${encodeURIComponent(row.bookingRef)}`} target="_blank"
                  className="inline-flex items-center gap-1 rounded-full bg-slate-900 text-white px-2 py-0.5 font-mono font-semibold hover:bg-violet-700">
                  {row.country && <span>{COUNTRY_FLAG[row.country] ?? ''}</span>} {row.bookingRef} <ExternalLink className="w-3 h-3 opacity-70" />
                </Link>
              )}
              {row.channel === 'B2C' && <span className="rounded-full bg-pink-100 text-pink-700 px-2 py-0.5 font-bold">B2C</span>}
              {row.guestName && <span className="text-slate-500">· {row.guestName}</span>}
              {row.agent && row.channel !== 'B2C' && <span className="text-slate-400">· {row.agent}</span>}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={() => runAi('summary')} disabled={summaryBusy || !msgs.length}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 shadow-sm disabled:opacity-50">
              {summaryBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Brain className="w-3.5 h-3.5" />} <span className="hidden sm:inline">AI summary</span>
            </button>
            <button type="button" onClick={() => load(true).then(() => onChanged())} disabled={syncing} title="Check the mailbox for new replies"
              className="btn-secondary btn-sm !px-2.5">
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Everyone on the thread */}
        <div className="mt-2.5 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
          <div className="flex items-start gap-2">
            <span className="w-8 shrink-0 font-bold uppercase tracking-wide text-slate-400 text-[10px] pt-0.5">With</span>
            <div className="flex flex-wrap gap-1">
              {people.to.map(a => <span key={a} className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-slate-700">{a}</span>)}
              {!people.to.length && <span className="text-slate-400">—</span>}
            </div>
          </div>
          <div className="flex items-start gap-2 mt-1">
            <span className="w-8 shrink-0 font-bold uppercase tracking-wide text-slate-400 text-[10px] pt-0.5">CC</span>
            <div className="flex flex-wrap gap-1 items-center">
              {(showAllPeople ? people.cc : people.cc.slice(0, 6)).map(a => <span key={a} className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-slate-600">{a}</span>)}
              {people.cc.length > 6 && (
                <button type="button" onClick={() => setShowAllPeople(v => !v)} className="text-violet-600 font-semibold hover:underline">
                  {showAllPeople ? 'less' : `+${people.cc.length - 6} more`}
                </button>
              )}
              {!people.cc.length && <span className="text-slate-400">nobody</span>}
              <span className="ml-1 inline-flex items-center gap-1 text-slate-400" title="Team copy added to every send">
                <Users className="w-3 h-3" /> +{detail.teamCc.length} team
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Timeline ── */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-4 space-y-3 bg-gradient-to-b from-slate-50 to-white">
        {summary && (
          <div className="rounded-2xl p-[1.5px] bg-gradient-to-r from-violet-500 via-fuchsia-500 to-amber-400 shadow-sm">
            <div className="rounded-[14px] bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-slate-800 text-sm"><Sparkles className="w-4 h-4 text-fuchsia-500" /> AI summary</div>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${SENTIMENT[summary.sentiment].cls}`}>{SENTIMENT[summary.sentiment].label}</span>
                  {summary.needsReply
                    ? <span className="rounded-full px-2 py-0.5 font-semibold bg-rose-100 text-rose-700 inline-flex items-center gap-1"><CircleAlert className="w-3 h-3" /> Waiting on us</span>
                    : <span className="rounded-full px-2 py-0.5 font-semibold bg-emerald-100 text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Nothing pending</span>}
                </div>
              </div>
              <ul className="mt-2 space-y-1 text-sm text-slate-700">
                {summary.summary.map((s, i) => <li key={i} className="flex gap-2"><span className="mt-2 w-1.5 h-1.5 rounded-full bg-violet-400 shrink-0" />{s}</li>)}
              </ul>
              {summary.asks.length > 0 && (
                <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-amber-700 flex items-center gap-1"><ListChecks className="w-3.5 h-3.5" /> They are asking</div>
                  <ul className="mt-1 text-sm text-amber-900 list-disc pl-5 space-y-0.5">{summary.asks.map((a, i) => <li key={i}>{a}</li>)}</ul>
                </div>
              )}
              {summary.nextStep && <p className="mt-3 text-sm"><span className="font-semibold text-violet-700">Next step:</span> <span className="text-slate-700">{summary.nextStep}</span></p>}
              <button type="button" onClick={() => runAi('draft')} disabled={!!aiBusy}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 text-xs font-semibold px-3 py-1.5">
                <Wand2 className="w-3.5 h-3.5" /> Draft the reply for me
              </button>
            </div>
          </div>
        )}

        {!msgs.length && (
          <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
            No messages are stored for this thread{row.error ? ` — ${row.error}` : ''}.
          </div>
        )}

        {msgs.map((m, i) => {
          const showDay = i === 0 || dayKey(msgs[i - 1].sentAt) !== dayKey(m.sentAt)
          return (
            <div key={m.id}>
              {showDay && (
                <div className="flex items-center gap-3 my-2">
                  <div className="flex-1 h-px bg-slate-200" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{dayKey(m.sentAt)}</span>
                  <div className="flex-1 h-px bg-slate-200" />
                </div>
              )}
              <MessageCard m={m} open={expanded.has(m.id)}
                onToggle={() => setExpanded(s => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n })} />
            </div>
          )
        })}
        {row.state === 'failed' && row.error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> <div><b>Not delivered:</b> {row.error}</div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* ── Composer ── */}
      <div className="shrink-0 border-t border-slate-200 bg-white shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.15)]">
        <button type="button" onClick={() => setComposerOpen(v => !v)}
          className="w-full flex items-center justify-between px-4 sm:px-5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">
          <span className="inline-flex items-center gap-1.5"><Reply className="w-3.5 h-3.5 text-violet-600" /> Reply all {!detail.hasConversation && <span className="text-amber-600 font-semibold">· sends as a new mail</span>}{text && !composerOpen && <span className="text-violet-600 font-semibold">· draft saved</span>}</span>
          {composerOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
        {composerOpen && (
          <div className="px-4 sm:px-5 pb-4">
            {detail.testMode.enabled && (
              <div className="mb-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-800 flex items-center gap-1.5">
                <FlaskConical className="w-3.5 h-3.5" /> Test mode is on — this will go only to {detail.testMode.to} (cc {detail.testMode.cc}).
              </div>
            )}
            <div className="rounded-xl border border-slate-200 px-3 divide-y divide-slate-100">
              <AddressChips label="To" values={to} onChange={setTo} placeholder="Add recipient…" />
              <AddressChips label="CC" values={cc} onChange={setCc} tone="sky" placeholder="Add CC…"
                locked={detail.teamCc.filter(t => !to.concat(cc).some(a => a.toLowerCase() === t.email.toLowerCase()))}
                suggestions={people.cc.concat(people.to).filter(a => !to.includes(a))} />
            </div>

            {/* AI tools */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <AiBtn icon={Wand2} label={text.trim() ? 'Write from my notes' : 'Write reply'} mode="draft" busy={aiBusy} onClick={() => runAi('draft', instruction.trim() ? { instruction } : {})} primary />
              <AiBtn icon={Sparkles} label="Improve" mode="improve" busy={aiBusy} onClick={() => runAi('improve')} />
              <AiBtn icon={Scissors} label="Shorter" mode="shorter" busy={aiBusy} onClick={() => runAi('shorter')} />
              <AiBtn icon={Briefcase} label="Formal" mode="formal" busy={aiBusy} onClick={() => runAi('formal')} />
              <AiBtn icon={Smile} label="Friendly" mode="friendly" busy={aiBusy} onClick={() => runAi('friendly')} />
              <AiBtn icon={SpellCheck} label="Fix grammar" mode="grammar" busy={aiBusy} onClick={() => runAi('grammar')} />
              <div className="relative">
                <AiBtn icon={Languages} label="Translate" mode="translate" busy={aiBusy} onClick={() => setLangOpen(v => !v)} />
                {langOpen && (
                  <div className="absolute bottom-full mb-1 left-0 z-20 w-40 rounded-xl border border-slate-200 bg-white shadow-xl p-1">
                    {LANGS.map(l => (
                      <button key={l} type="button" onClick={() => { setLang(l); setLangOpen(false); runAi('translate', { language: l }) }}
                        className={`w-full text-left rounded-lg px-2.5 py-1.5 text-xs hover:bg-violet-50 ${l === lang ? 'font-bold text-violet-700' : 'text-slate-700'}`}>{l}</button>
                    ))}
                  </div>
                )}
              </div>
              {history.length > 0 && (
                <button type="button" onClick={undo} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100" title="Back to the text before the last AI change">
                  <Undo2 className="w-3.5 h-3.5" /> Undo AI
                </button>
              )}
            </div>

            <div className="mt-2 relative rounded-xl border border-slate-200 focus-within:border-violet-400 focus-within:ring-4 focus-within:ring-violet-100 transition">
              {aiBusy && (
                <div className="absolute inset-0 z-10 rounded-xl bg-white/70 backdrop-blur-[1px] grid place-items-center">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-violet-700">
                    <Sparkles className="w-4 h-4 animate-pulse" /> AI is writing…
                  </span>
                </div>
              )}
              <textarea ref={taRef} value={text} onChange={e => { setText(e.target.value); if (aiNote) setAiNote('') }}
                onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (!sending) send() } }}
                rows={7} placeholder={'Type your reply — or a few notes and press “Write from my notes”.\nCtrl + Enter to send.'}
                className="w-full resize-y rounded-xl border-0 bg-transparent px-3.5 py-3 text-sm leading-relaxed text-slate-800 placeholder:text-slate-400 focus:ring-0 min-h-[140px]" />
              <div className="flex items-center gap-2 border-t border-slate-100 px-2 py-1.5">
                <MessageSquareQuote className="w-4 h-4 text-fuchsia-500 shrink-0 ml-1" />
                <input value={instruction} onChange={e => setInstruction(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && instruction.trim()) { e.preventDefault(); runAi(text.trim() ? 'custom' : 'draft', { instruction }) } }}
                  placeholder={text.trim() ? 'Ask AI to change it… e.g. “mention the pickup is at 7:30 from the lobby”' : 'Tell AI what to say… e.g. “confirm the room upgrade, apologise for the delay”'}
                  className="flex-1 min-w-0 bg-transparent border-0 p-0 py-1 text-xs outline-none focus:ring-0 placeholder:text-slate-400" />
                <button type="button" disabled={!instruction.trim() || !!aiBusy}
                  onClick={() => runAi(text.trim() ? 'custom' : 'draft', { instruction })}
                  className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-50 text-fuchsia-700 hover:bg-fuchsia-100 px-2 py-1 text-[11px] font-bold disabled:opacity-40">
                  <CornerDownLeft className="w-3 h-3" /> Ask AI
                </button>
              </div>
            </div>
            {aiNote && <p className="mt-1.5 text-[11px] text-fuchsia-700 flex items-start gap-1"><Sparkles className="w-3 h-3 mt-0.5 shrink-0" /> {aiNote}</p>}

            <div className="mt-2.5 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                {words} word{words === 1 ? '' : 's'} · {to.length} to · {cc.length + detail.teamCc.filter(t => !cc.some(a => a.toLowerCase() === t.email.toLowerCase())).length} cc · review before sending
              </span>
              <button type="button" onClick={() => send()} disabled={sending || !text.trim() || !to.length}
                className="inline-flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-bold text-white bg-gradient-to-r from-violet-600 via-indigo-600 to-fuchsia-600 hover:brightness-110 shadow-lg shadow-violet-500/25 disabled:opacity-50 disabled:shadow-none active:scale-[0.98] transition">
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function AiBtn({ icon: Icon, label, mode, busy, onClick, primary = false }: {
  icon: ElementType; label: string; mode: AiMode; busy: AiMode | null; onClick: () => void; primary?: boolean
}) {
  return (
    <button type="button" onClick={onClick} disabled={!!busy}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold border transition disabled:opacity-50 ${
        primary
          ? 'text-white border-transparent bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 shadow-sm'
          : 'text-slate-600 border-slate-200 bg-white hover:border-violet-300 hover:text-violet-700 hover:bg-violet-50'
      }`}>
      {busy === mode ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />} {label}
    </button>
  )
}

function MessageCard({ m, open, onToggle }: { m: MailMessageView; open: boolean; onToggle: () => void }) {
  const out = m.direction === 'OUT'
  const preview = (m.bodyText || '').replace(/\s+/g, ' ').trim().slice(0, 160)
  return (
    <div className={`flex ${out ? 'justify-end' : 'justify-start'}`}>
      <div className={`w-full sm:max-w-[94%] rounded-2xl border bg-white shadow-sm overflow-hidden ${
        out ? 'border-violet-200' : m.isRead ? 'border-slate-200' : 'border-sky-300 ring-2 ring-sky-100'
      }`}>
        <div className={`h-1 ${out ? 'bg-gradient-to-r from-violet-500 to-fuchsia-500' : 'bg-gradient-to-r from-sky-400 to-cyan-400'}`} data-theme-keep />
        <button type="button" onClick={onToggle} className="w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-slate-50/70">
          <Avatar name={m.fromName || m.fromAddress} seed={m.fromAddress} us={out} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold text-sm text-slate-800 truncate">
                {out ? `Apple Holidays${m.fromName ? ` · ${m.fromName}` : ''}` : (m.fromName || m.fromAddress)}
              </span>
              <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">{fmtFull(m.sentAt)}</span>
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {!out && <span>{m.fromAddress} · </span>}
              to {m.to.join(', ') || '—'}{m.cc.length ? <span className="text-slate-400"> · cc {m.cc.join(', ')}</span> : null}
            </div>
            {!open && <div className="mt-1 text-xs text-slate-500 line-clamp-1">{preview || 'Click to read'}</div>}
          </div>
          <div className="flex items-center gap-1 shrink-0 text-slate-400">
            {m.hasAttachments && <Paperclip className="w-3.5 h-3.5" aria-label="Has attachments" />}
            {!out && !m.isRead && <span className="w-2 h-2 rounded-full bg-sky-500" />}
            {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>
        {open && (
          <div className="px-4 pb-4">
            <MailBody html={m.bodyHtml} text={m.bodyText} />
            {m.hasAttachments && (
              <p className="mt-2 text-[11px] text-slate-400 flex items-center gap-1"><Paperclip className="w-3 h-3" /> This mail has attachments — open it in Outlook to download them.</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
