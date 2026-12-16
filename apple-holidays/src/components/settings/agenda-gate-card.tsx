'use client'

/**
 * Settings → Guest contact only after agenda confirmed.
 *
 * Per channel: does the guest wait for TE's "Confirm agenda" seal before we
 * WhatsApp, email or call them? Plus the last 7 days of what really went out,
 * so the desk can see it working. lib/agenda-gate.ts, /api/agenda-gate.
 */
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, Loader2, Lock, Mail, MessageCircle, PhoneCall, RefreshCw } from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'

interface View {
  gate: { dailyWhatsapp: boolean; dailyEmail: boolean; tourCalls: boolean; fromArrival: string | null; updatedAt: string | null; updatedBy: string | null }
  effective?: { master: boolean; dailyWhatsapp: boolean; dailyEmail: boolean; tourCalls: boolean; tripPageReminder: boolean; fromArrival: string | null }
  calls: { on: boolean; desk: boolean; server: boolean; deskEngineOn: boolean; deskUpdatedBy: string | null; deskUpdatedAt: string | null }
  release: { enabled: boolean; email: boolean; whatsapp: boolean; leadDays: number }
  proof: {
    last7: { bookings: number; whatsappOk: number; whatsappFailed: number; emailOk: number; emailFailed: number; noEmailAddress: number }
    releaseEngine: { lastTickAt: string | null; lastSummary: string | null }
    reconfirmEngine: { lastTickAt: string | null; lastSummary: string | null }
    callGate: { lastTickAt: string | null; lastSummary: string | null; pausedNow: number }
  }
  canManage: boolean
}

const ago = (iso: string | null) => {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`
  return `${Math.round(m / 1440)} days ago`
}
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

function Switch({ on, busy, disabled, onClick }: { on: boolean; busy?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled || busy} onClick={onClick}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-60 ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}>
      {busy && <Loader2 className="absolute inset-0 m-auto w-3.5 h-3.5 text-white animate-spin" />}
      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
    </button>
  )
}

function Row({ icon, title, hint, children }: { icon: React.ReactNode; title: string; hint: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 border-t border-slate-100 first:border-t-0">
      <div className="flex gap-3 min-w-0">
        <div className="mt-0.5 text-slate-500">{icon}</div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-800">{title}</p>
          <div className="text-xs text-slate-500 mt-0.5 space-y-0.5">{hint}</div>
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export default function AgendaGateCard() {
  const [v, setV] = useState<View | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const j = await fetch('/api/agenda-gate', { cache: 'no-store' }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setV(j.data)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load the agenda gate settings') }
  }, [])
  useEffect(() => { void load() }, [load])

  async function save(key: string, patch: Record<string, unknown>) {
    setBusy(key)
    try {
      const j = await fetch('/api/agenda-gate', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setV(j.data)
      toast.success('Saved')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not save') }
    finally { setBusy(null) }
  }

  if (!v) {
    return (
      <Card><CardBody className="p-5 text-sm text-slate-400 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading…
      </CardBody></Card>
    )
  }
  const ro = !v.canManage
  const p = v.proof
  const callsMixed = v.calls.desk !== v.calls.server
  // Reconfirmation → "Only after TE confirms the agenda" ON forces every channel here on.
  const master = v.effective?.master === true
  const forced = (own: boolean) => master && !own
  const masterNote = <p className="text-emerald-700">On — set by Reconfirmation settings → “Only after TE confirms the agenda”.</p>

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-slate-800 flex items-center gap-2"><Lock className="w-4 h-4 text-emerald-600" /> Guest contact only after agenda confirmed</h3>
            <p className="text-xs text-slate-500 mt-1">
              When a switch is on, the guest gets nothing on that channel until Travel Experience slides “Confirm agenda” on the Movement Chart.
              Once confirmed, held messages and calls go automatically.
            </p>
          </div>
          <button type="button" onClick={() => void load()} className="text-slate-400 hover:text-slate-600" title="Refresh"><RefreshCw className="w-4 h-4" /></button>
        </div>
      </CardHeader>
      <CardBody className="pt-0">
        <Row icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />} title="Confirmed agenda — booking details + itinerary PDF (WhatsApp + email)"
          hint={<>
            <p>Always only after confirmation. Goes D-{v.release.leadDays} from 09:00 guest time, or straight away if confirmed later.</p>
            <p>
              {v.release.enabled ? 'On' : <span className="text-red-600 font-medium">Switched off</span>}
              {' · '}WhatsApp {v.release.whatsapp ? 'on' : <span className="text-red-600">off</span>}
              {' · '}Email {v.release.email ? 'on' : <span className="text-red-600">off</span>}
              {' · '}change in AI Messages → Confirmed agenda
            </p>
          </>}>
          <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 rounded px-2 py-1">Always</span>
        </Row>

        <Row icon={<MessageCircle className="w-4 h-4" />} title="Daily trip plan — WhatsApp"
          hint={<><p>The day-by-day plan the guest gets each evening/morning on tour.</p>{forced(v.gate.dailyWhatsapp) && masterNote}</>}>
          <Switch on={v.gate.dailyWhatsapp || master} busy={busy === 'wa'} disabled={ro || forced(v.gate.dailyWhatsapp)} onClick={() => void save('wa', { dailyWhatsapp: !v.gate.dailyWhatsapp })} />
        </Row>

        <Row icon={<Mail className="w-4 h-4" />} title="Daily trip plan — email copy"
          hint={<><p>The email copy of the daily plan (only sent when Customer Daily Trip Details → “Also email guests” is on).</p>{forced(v.gate.dailyEmail) && masterNote}</>}>
          <Switch on={v.gate.dailyEmail || master} busy={busy === 'em'} disabled={ro || forced(v.gate.dailyEmail)} onClick={() => void save('em', { dailyEmail: !v.gate.dailyEmail })} />
        </Row>

        <Row icon={<MessageCircle className="w-4 h-4" />} title="Trip-page “Ready to travel?” — D-3 WhatsApp + email"
          hint={<><p>Held while the agenda is not confirmed; goes on D-2 / D-1 once it is. Follows the Reconfirmation switch.</p>{master ? masterNote : <p>Off — turn on Reconfirmation settings → “Only after TE confirms the agenda”.</p>}</>}>
          <span className={`text-xs font-semibold rounded px-2 py-1 ${master ? 'text-emerald-700 bg-emerald-50' : 'text-slate-500 bg-slate-100'}`}>{master ? 'On' : 'Off'}</span>
        </Row>

        <Row icon={<PhoneCall className="w-4 h-4" />} title="AI calls — reconfirm call + on-tour calls"
          hint={<>
            <p>Reconfirmation desk calls and final-agenda mail wait for the seal; the call server (on-tour, its own reconfirm and after-tour calls) is paused for the trip and resumed when the agenda is confirmed.</p>
            {callsMixed && (
              <p className="text-amber-700">
                Partly on — reconfirmation desk {v.calls.desk ? 'ON' : 'OFF'}
                {v.calls.deskUpdatedBy ? ` (last changed by ${v.calls.deskUpdatedBy} ${when(v.calls.deskUpdatedAt)})` : ''},
                {' '}call server {v.calls.server ? 'ON' : 'OFF'}. Turn the switch on to gate both.
              </p>
            )}
            {!v.calls.deskEngineOn && <p className="text-slate-400">Reconfirmation desk Automatic is off — the desk itself places no calls.</p>}
          </>}>
          <Switch on={v.calls.on} busy={busy === 'calls'} disabled={ro} onClick={() => void save('calls', { calls: !v.calls.on })} />
        </Row>

        <Row icon={<Lock className="w-4 h-4" />} title="Applies to trips arriving from"
          hint={<p>Guests already on tour before this date keep their daily plans and calls. Set automatically to today when you first turn a switch on.{master && !v.gate.fromArrival ? ' No date saved — only trips not yet arrived are held.' : ''}</p>}>
          <input type="date" disabled={ro || busy === 'from'} value={v.gate.fromArrival ?? ''}
            onChange={e => void save('from', { fromArrival: e.target.value || null })}
            className="text-sm border border-slate-200 rounded px-2 py-1" />
        </Row>

        <div className="mt-3 rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
          <p className="font-semibold text-slate-700">Is it working? — last 7 days</p>
          <p>
            Confirmed agenda sent for <b>{p.last7.bookings}</b> booking(s): WhatsApp <b className="text-emerald-700">{p.last7.whatsappOk} delivered</b>
            {p.last7.whatsappFailed ? <>, <b className="text-red-600">{p.last7.whatsappFailed} failed</b></> : null}
            {' · '}Email <b className="text-emerald-700">{p.last7.emailOk} sent</b>
            {p.last7.emailFailed ? <>, <b className="text-red-600">{p.last7.emailFailed} failed</b></> : null}
            {p.last7.noEmailAddress ? <>, {p.last7.noEmailAddress} had no guest/agent email on the booking</> : null}
          </p>
          <p>Agenda sweep: {p.releaseEngine.lastSummary ?? '—'} · {ago(p.releaseEngine.lastTickAt)}</p>
          <p>Reconfirmation desk: {p.reconfirmEngine.lastSummary ?? '—'} · {ago(p.reconfirmEngine.lastTickAt)}</p>
          <p>Call gate: {p.callGate.lastSummary ?? 'not run yet'}{p.callGate.lastTickAt ? ` · ${ago(p.callGate.lastTickAt)}` : ''} · {p.callGate.pausedNow} trip(s) paused now</p>
          {v.gate.updatedBy && <p className="text-slate-400">Last changed by {v.gate.updatedBy} · {when(v.gate.updatedAt ?? null)}</p>}
        </div>
        {ro && <p className="text-xs text-slate-400 mt-2">Only TE leads and admins can change these.</p>}
      </CardBody>
    </Card>
  )
}
