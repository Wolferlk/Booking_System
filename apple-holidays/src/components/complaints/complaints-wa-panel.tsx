'use client'

/**
 * "Will the WhatsApp alert actually arrive?" — the alert template's status at
 * Meta, and for each configured number whether free text can reach it right now.
 */
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, Clock, Loader2, RefreshCw, Send, ShieldAlert, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fmtDateTime } from './ui'

interface WaStatus {
  template: { name: string; status: string | null; language: string | null; body: string; usable: boolean; error: string | null }
  numbers: { phone: string; lastInboundAt: string | null; windowOpen: boolean; windowClosesAt: string | null; usedBy: string[] }[]
}

export default function ComplaintsWaPanel({ canManage }: { canManage: boolean }) {
  const [d, setD] = useState<WaStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async (fresh = false) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/complaints/wa-status${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setD(json.data)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not check WhatsApp')
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const submit = async () => {
    if (!confirm(`Submit WhatsApp template "${d?.template.name}" to Meta for approval?\n\nMeta usually reviews it within minutes to 24 h. Once approved, complaint alerts reach every team number automatically.`)) return
    setSubmitting(true)
    try {
      const res = await fetch('/api/complaints/wa-status', { method: 'POST' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success(json.message ?? 'Submitted to Meta')
      await load(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Submission failed')
    } finally {
      setSubmitting(false)
    }
  }

  const t = d?.template
  const tone = !t ? 'slate' : t.usable ? 'emerald' : t.status === 'PENDING' || t.status === 'IN_APPEAL' ? 'amber' : 'rose'
  const toneCls: Record<string, string> = {
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    rose: 'border-rose-200 bg-rose-50 text-rose-800',
    slate: 'border-slate-200 bg-slate-50 text-slate-600',
  }
  const reachable = d?.numbers.filter(n => n.windowOpen).length ?? 0

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 p-4">
      <div className="flex items-center gap-2">
        <div className="text-sm font-bold text-slate-800">WhatsApp delivery</div>
        <button type="button" onClick={() => load(true)} disabled={loading}
          className="ml-auto flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 disabled:opacity-50">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Re-check
        </button>
      </div>

      {!d ? <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div> : (
        <>
          <div className={cn('rounded-xl border p-3 text-xs', toneCls[tone])}>
            <div className="flex flex-wrap items-center gap-2">
              {t!.usable ? <CheckCircle2 className="h-4 w-4" /> : tone === 'amber' ? <Clock className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
              <b>Template <code>{t!.name}</code>:</b>
              <span>
                {t!.usable ? 'approved — alerts reach every number, any time'
                  : t!.status === 'APPROVED' ? 'approved, but its body does not have the 3 placeholders the alert fills'
                  : t!.status ? `${t!.status.toLowerCase()} at Meta`
                  : 'not set up yet'}
              </span>
              {canManage && (!t!.status || t!.status === 'REJECTED') && (
                <button type="button" onClick={submit} disabled={submitting}
                  className="ml-auto flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                  {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Submit to Meta for approval
                </button>
              )}
            </div>
            {!t!.usable && (
              <div className="mt-1.5 leading-relaxed">
                Until it is approved, WhatsApp alerts only reach numbers that messaged our business number in the last 24 h
                ({reachable} of {d.numbers.length} right now). The others are logged as <b>not sent</b>. Email always goes.
              </div>
            )}
            {t!.error && <div className="mt-1 text-[11px] opacity-80">Meta: {t!.error}</div>}
            <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-white/70 p-2 font-sans text-[11px] text-slate-600">{t!.body}</pre>
          </div>

          {d.numbers.length > 0 && (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {d.numbers.map(n => {
                const ok = t!.usable || n.windowOpen
                return (
                  <div key={n.phone} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                    {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <XCircle className="h-4 w-4 text-rose-500" />}
                    <span className="font-mono font-semibold text-slate-800">+{n.phone}</span>
                    <span className="text-slate-400">{n.usedBy.join(', ')}</span>
                    <span className={cn('ml-auto', ok ? 'text-emerald-700' : 'text-rose-600')}>
                      {t!.usable
                        ? 'template — always reachable'
                        : n.windowOpen
                          ? `free text OK until ${fmtDateTime(n.windowClosesAt)}`
                          : n.lastInboundAt
                            ? `last messaged us ${fmtDateTime(n.lastInboundAt)} — not reachable`
                            : 'never messaged us — not reachable'}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
          {!t!.usable && d.numbers.some(n => !n.windowOpen) && (
            <div className="text-[11px] text-slate-500">
              Quick workaround until approval: ask each person to send any message (e.g. &quot;hi&quot;) to our WhatsApp business number — that opens their 24 h window.
            </div>
          )}
        </>
      )}
    </div>
  )
}
