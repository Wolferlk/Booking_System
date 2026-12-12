'use client'

/**
 * "Raise issue" — staff pick one of the custom issue types from Settings →
 * Alert Auto Mail, write a headline, and it is emailed to that type's To / CC
 * (+ the file handler) at once. A booking-log row records it.
 * /api/alert-mail/issues.
 */
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Loader2, Send, Settings2, UserCheck } from 'lucide-react'
import Modal from '@/components/ui/modal'
import EmailChips from '@/components/alert-mail/email-chips'
import { SEVERITIES, colorMeta, type AlertColor, type AlertSeverity } from '@/lib/alert-mail/types'

interface IssueType {
  id: string; name: string; description: string; emoji: string; color: AlertColor
  severity: AlertSeverity; ready: boolean; recipients: number; ccFileHandler: boolean
}

export default function RaiseIssueButton({ bookingRef, className }: { bookingRef: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const [types, setTypes] = useState<IssueType[] | null>(null)
  const [typeId, setTypeId] = useState<string | null>(null)
  const [severity, setSeverity] = useState<AlertSeverity>('high')
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [extraCc, setExtraCc] = useState<string[]>([])
  const [showCc, setShowCc] = useState(false)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (!open || types) return
    fetch('/api/alert-mail/issues').then(r => r.json())
      .then(j => { if (!j.success) throw new Error(j.error); setTypes(j.data.types) })
      .catch(e => { toast.error(e instanceof Error ? e.message : 'Could not load issue types'); setTypes([]) })
  }, [open, types])

  const picked = types?.find(t => t.id === typeId) ?? null
  const col = colorMeta(picked?.color)

  function pick(t: IssueType) { setTypeId(t.id); setSeverity(t.severity) }
  function reset() { setTypeId(null); setTitle(''); setMessage(''); setExtraCc([]); setShowCc(false) }

  async function send() {
    if (!picked) return
    setSending(true)
    try {
      const r = await fetch('/api/alert-mail/issues', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ typeId: picked.id, bookingRef, title, message, severity, extraCc }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error)
      const n = (j.data.result.to?.length ?? 0) + (j.data.result.cc?.length ?? 0)
      toast.success(`${picked.emoji} ${picked.name} raised — emailed ${n} address${n === 1 ? '' : 'es'}`)
      reset(); setOpen(false)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not raise the issue') } finally { setSending(false) }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Email an issue on this booking to the right team"
        className={className ?? 'btn btn-ghost text-sm text-rose-600 hover:bg-rose-50'}>
        <AlertTriangle className="w-4 h-4" /> Raise issue
      </button>

      <Modal open={open} onClose={() => { if (!sending) setOpen(false) }} title={`Raise an issue · ${bookingRef}`} size="2xl"
        footer={
          <div className="flex items-center gap-2 w-full">
            {picked && (
              <span className="text-xs text-slate-500 flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5" />
                {picked.recipients} address{picked.recipients === 1 ? '' : 'es'}{picked.ccFileHandler ? ' + file handler' : ''}{extraCc.length ? ` + ${extraCc.length} extra` : ''}
              </span>
            )}
            <button type="button" onClick={() => setOpen(false)} disabled={sending} className="btn btn-ghost text-sm ml-auto">Cancel</button>
            <button type="button" onClick={send} disabled={!picked || !picked.ready || title.trim().length < 3 || sending}
              className="btn text-sm text-white disabled:opacity-40" style={{ background: picked ? col.hex : '#0f172a' }}>
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send alert
            </button>
          </div>
        }>
        {!types ? (
          <div className="py-10 flex justify-center text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /></div>
        ) : types.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <Settings2 className="w-8 h-8 mx-auto text-slate-300" />
            <p className="text-sm font-medium text-slate-700">No issue types yet</p>
            <p className="text-xs text-slate-500">An admin adds them in Settings → Alert Auto Mail (hotel issue, driver no-show, flight change…).</p>
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">What kind of issue?</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {types.map(t => {
                  const c = colorMeta(t.color)
                  const on = t.id === typeId
                  return (
                    <button key={t.id} type="button" onClick={() => pick(t)} disabled={!t.ready}
                      title={t.ready ? t.description : 'No recipients yet — ask an admin'}
                      className={`relative rounded-xl border p-3 text-left transition disabled:opacity-40 ${
                        on ? `${c.soft} border-transparent ring-2 ${c.ring} shadow-sm` : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'}`}>
                      <span className="text-2xl">{t.emoji}</span>
                      <span className={`block mt-1 text-sm font-semibold ${on ? c.text : 'text-slate-800'}`}>{t.name}</span>
                      {!t.ready && <span className="block text-[10px] text-amber-700">No recipients yet</span>}
                      {on && <span className="absolute top-2 right-2 h-2.5 w-2.5 rounded-full" style={{ background: c.hex }} />}
                    </button>
                  )
                })}
              </div>
              {picked?.description && <p className="mt-2 text-xs text-slate-500">{picked.description}</p>}
            </div>

            {picked && (
              <>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">How urgent?</p>
                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                    {SEVERITIES.map(s => (
                      <button key={s.value} type="button" onClick={() => setSeverity(s.value)}
                        className={`rounded-md px-4 py-1.5 text-xs font-semibold transition ${severity === s.value ? s.badge + ' shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{s.label}</button>
                    ))}
                  </div>
                </div>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Headline</span>
                  <input value={title} onChange={e => setTitle(e.target.value)} maxLength={160} autoFocus
                    placeholder="e.g. Driver did not show for 08:00 airport pickup" className="form-input" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Details <span className="normal-case font-normal text-slate-400">(optional)</span></span>
                  <textarea value={message} onChange={e => setMessage(e.target.value)} rows={4} maxLength={3000}
                    placeholder="What happened, what is needed, by when." className="form-input" />
                </label>
                {showCc ? (
                  <div className="space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Also CC (this mail only)</span>
                    <EmailChips value={extraCc} onChange={setExtraCc} max={10} />
                  </div>
                ) : (
                  <button type="button" onClick={() => setShowCc(true)} className="text-xs font-medium text-indigo-600 hover:underline">+ CC someone else on this one</button>
                )}
              </>
            )}
          </div>
        )}
      </Modal>
    </>
  )
}
