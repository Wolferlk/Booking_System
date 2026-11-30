'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle, ArrowLeft, Database, Loader2, LogOut, MoreVertical, Pencil, Plus, Power, QrCode, RefreshCw,
  ServerOff, Settings2, ShieldAlert, Smartphone, Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { countryFlag } from '@/lib/country-detection'
import type { OperationCountry } from '@prisma/client'
import type { ChatDetail, ChatSummary, DeskState, PhoneSession, QueueItem } from '@/lib/temp-wa/shared'
import { api, errText, STATUS_META } from './client'
import { QueuePanel } from './queue-panel'
import { ChatPanel } from './chat-panel'
import { BookingPanel, type Focus } from './booking-panel'
import { SendRun } from './send-run'

const SESSION_KEY = 'tempwa.session'

export function TempWhatsAppDesk() {
  const [state, setState] = useState<DeskState | null>(null)
  const [stateError, setStateError] = useState<string | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [chat, setChat] = useState<{ jid: string; name: string } | null>(null)
  const [detail, setDetail] = useState<ChatDetail | null>(null)
  const [focus, setFocus] = useState<Focus | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [run, setRun] = useState<QueueItem[] | null>(null)
  const pendingOpen = useRef<{ sessionId: string; jid: string; name: string | null } | null>(null)

  const loadState = useCallback(async () => {
    const res = await api<DeskState>('/api/temp-wa/state')
    if (res.success && res.data) { setState(res.data); setStateError(null) } else setStateError(errText(res.error))
  }, [])

  useEffect(() => { setSessionId(localStorage.getItem(SESSION_KEY)); loadState() }, [loadState])
  const busyPhones = state?.sessions.some(s => s.status === 'qr' || s.status === 'connecting')
  useEffect(() => {
    const t = setInterval(loadState, busyPhones ? 3000 : 20_000)
    return () => clearInterval(t)
  }, [loadState, busyPhones])

  const session = useMemo(
    () => state?.sessions.find(s => s.id === sessionId) ?? state?.sessions[0] ?? null,
    [state, sessionId],
  )
  useEffect(() => { if (session) localStorage.setItem(SESSION_KEY, session.id) }, [session])

  const canSend = Boolean(state?.enabled && state.tablesReady && session?.status === 'open')

  const loadDetail = useCallback(async (sid: string, jid: string) => {
    const res = await api<ChatDetail>(`/api/temp-wa/chat?session=${encodeURIComponent(sid)}&jid=${encodeURIComponent(jid)}`)
    if (res.success && res.data) {
      setDetail(res.data)
      // A chat linked to exactly one booking brings that booking up, unless the desk is already on one of its bookings.
      setFocus(f => {
        if (f && res.data!.links.some(l => l.bookingRef === f.ref)) return f
        if (res.data!.links.length === 1 && !f) return { ref: res.data!.links[0].bookingRef }
        return f
      })
    } else if (res.error) toast.error(errText(res.error))
  }, [])

  const openChat = useCallback((jid: string, name: string | null) => {
    if (!session) return
    setChat({ jid, name: name ?? 'Chat' })
    setDetail(null)
    loadDetail(session.id, jid)
  }, [session, loadDetail])

  const openChatOn = useCallback((sid: string, jid: string, name: string | null) => {
    if (session?.id === sid) { openChat(jid, name); return }
    pendingOpen.current = { sessionId: sid, jid, name }
    setSessionId(sid)
  }, [session, openChat])

  // Finish an "open chat" that needed a phone switch first.
  useEffect(() => {
    const p = pendingOpen.current
    if (p && session?.id === p.sessionId) { pendingOpen.current = null; openChat(p.jid, p.name) }
  }, [session, openChat])

  function pickQueueItem(i: QueueItem) {
    setSelectedKey(i.key)
    setFocus({ ref: i.bookingRef, kind: i.kind, date: i.date })
    // Jump to its linked chat (this phone first). With none, the open chat stays
    // and the right panel offers to link it to this booking.
    const here = i.links.find(l => l.sessionId === session?.id)
    const any = here ?? i.links.find(l => state?.sessions.some(s => s.id === l.sessionId))
    if (any) openChatOn(any.sessionId, any.chatJid, any.chatName)
  }

  function onChatPicked(c: ChatSummary) {
    // A chat linked to one booking brings it up; an unlinked chat keeps the
    // booking in view so the desk can link the two.
    if (c.links.length === 1 && focus?.ref !== c.links[0].bookingRef) setFocus({ ref: c.links[0].bookingRef })
    openChat(c.jid, c.name)
  }

  const changed = useCallback(() => {
    setTick(t => t + 1)
    if (session && chat) loadDetail(session.id, chat.jid)
  }, [session, chat, loadDetail])

  function switchSession(id: string) {
    setSessionId(id)
    setChat(null)
    setDetail(null)
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-emerald-50/40 text-slate-900">
      <TopBar state={state} session={session} onSelect={switchSession} onReload={loadState} />
      <Banners state={state} stateError={stateError} />

      <div className="flex min-h-0 flex-1">
        <QueuePanel sessionId={session?.id ?? null} selectedKey={selectedKey} reloadKey={tick} onPick={pickQueueItem} onStartRun={items => setRun(items)} />

        {session?.status === 'open' ? (
          <ChatPanel session={session} chatJid={chat?.jid ?? null} detail={detail} canSend={canSend} reloadKey={tick}
            onOpen={onChatPicked} onSent={changed} />
        ) : (
          <PhoneSetup state={state} session={session} onReload={loadState} />
        )}

        <BookingPanel session={session} chat={chat} detail={detail} focus={focus} canSend={canSend} reloadKey={tick}
          onFocus={f => { setFocus(f); if (!f) setSelectedKey(null) }} onChanged={changed} onOpenChat={openChatOn} />
      </div>

      {run && session && (
        <SendRun items={run} session={session} onOpenChat={openChat}
          onClose={sentAny => { setRun(null); if (sentAny) changed() }} />
      )}
    </div>
  )
}

// ── Top bar ──────────────────────────────────────────────────────────────────

function TopBar({ state, session, onSelect, onReload }: {
  state: DeskState | null; session: PhoneSession | null; onSelect: (id: string) => void; onReload: () => void
}) {
  const [adding, setAdding] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-slate-200/80 bg-white/90 px-4 py-2.5 backdrop-blur">
      <Link href="/dashboard/whatsapp" title="Back to the WhatsApp inbox" className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700">
        <ArrowLeft className="h-4 w-4" />
      </Link>
      <span className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 via-emerald-500 to-green-700 text-white shadow-lg shadow-emerald-500/30">
        <QrCode className="h-5 w-5" />
      </span>
      <div className="mr-2">
        <p className="flex items-center gap-1.5 text-[15px] font-extrabold leading-tight tracking-tight">
          Temp WhatsApp <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-amber-800">WhatsApp Web</span>
        </p>
        <p className="text-[11px] text-slate-400">Real groups from a QR-linked phone</p>
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
        {state?.sessions.map(s => (
          <PhoneChip key={s.id} s={s} active={s.id === session?.id} canAdmin={state.canAdmin} onSelect={() => onSelect(s.id)} onReload={onReload} />
        ))}
        {state?.canAdmin && state.online && (
          <button onClick={() => setAdding(true)} className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-dashed border-emerald-300 px-2.5 py-1.5 text-[12px] font-bold text-emerald-700 hover:bg-emerald-50">
            <Plus className="h-3.5 w-3.5" /> Link a phone
          </button>
        )}
      </div>

      <button onClick={onReload} title="Refresh" className="grid h-9 w-9 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"><RefreshCw className="h-4 w-4" /></button>
      {state?.canAdmin && (
        <div className="relative">
          <button onClick={() => setSettingsOpen(o => !o)} title="Settings" className="grid h-9 w-9 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"><Settings2 className="h-4 w-4" /></button>
          {settingsOpen && <SettingsPopover state={state} onClose={() => setSettingsOpen(false)} onSaved={onReload} />}
        </div>
      )}
      {adding && <AddPhoneModal onClose={() => setAdding(false)} onAdded={id => { setAdding(false); onSelect(id); onReload() }} />}
    </header>
  )
}

function PhoneChip({ s, active, canAdmin, onSelect, onReload }: {
  s: PhoneSession; active: boolean; canAdmin: boolean; onSelect: () => void; onReload: () => void
}) {
  const [menu, setMenu] = useState(false)
  const meta = STATUS_META[s.status]

  async function act(action: string, extra?: Record<string, unknown>) {
    setMenu(false)
    if (action === 'logout' && !window.confirm(`Log out "${s.label}"? The phone is unlinked and its cached chats are deleted. Chat links stay.`)) return
    if (action === 'stop' && !window.confirm(`Stop "${s.label}"? It stays linked and can be reconnected.`)) return
    const res = await api(`/api/temp-wa/phones/${encodeURIComponent(s.id)}`, { method: 'POST', body: JSON.stringify({ action, ...extra }) })
    if (!res.success) toast.error(errText(res.error))
    onReload()
  }

  return (
    <div className={`relative flex shrink-0 items-center rounded-xl border transition ${active ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
      <button onClick={onSelect} className="flex items-center gap-2 py-1.5 pl-2.5 pr-1.5 text-left">
        <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
        <span>
          <span className="block text-[12px] font-bold leading-tight text-slate-800">
            {s.country ? `${countryFlag(s.country as OperationCountry)} ` : ''}{s.label}
          </span>
          <span className={`block text-[10.5px] leading-tight ${meta.tone}`}>
            {s.status === 'open' ? `${s.me?.phone ? `+${s.me.phone}` : 'Connected'} · ${s.sentToday} sent today` : meta.label}
          </span>
        </span>
      </button>
      <button onClick={() => setMenu(m => !m)} className="grid h-7 w-6 place-items-center text-slate-400 hover:text-slate-600"><MoreVertical className="h-3.5 w-3.5" /></button>
      {menu && (
        <div className="absolute right-0 top-full z-50 mt-1 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-[12.5px] shadow-xl" onMouseLeave={() => setMenu(false)}>
          <MenuItem icon={Power} onClick={() => act('start')}>Reconnect / new QR</MenuItem>
          <MenuItem icon={Users} onClick={() => act('refresh-groups')}>Reload groups</MenuItem>
          {canAdmin && <>
            <MenuItem icon={Pencil} onClick={() => { const label = window.prompt('Phone name', s.label); if (label?.trim()) act('rename', { label: label.trim() }) }}>Rename</MenuItem>
            <MenuItem icon={Power} onClick={() => act('stop')}>Stop (stay linked)</MenuItem>
            <MenuItem icon={LogOut} danger onClick={() => act('logout')}>Log out phone</MenuItem>
          </>}
        </div>
      )}
    </div>
  )
}

function MenuItem({ icon: Icon, danger, onClick, children }: { icon: typeof Power; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-50 ${danger ? 'text-rose-600' : 'text-slate-700'}`}>
      <Icon className="h-3.5 w-3.5" /> {children}
    </button>
  )
}

function AddPhoneModal({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const [label, setLabel] = useState('')
  const [country, setCountry] = useState('SRILANKA')
  const [busy, setBusy] = useState(false)
  async function add() {
    setBusy(true)
    const res = await api<PhoneSession>('/api/temp-wa/phones', { method: 'POST', body: JSON.stringify({ label, country }) })
    setBusy(false)
    if (!res.success || !res.data) { toast.error(errText(res.error)); return }
    onAdded(res.data.id)
  }
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
        <p className="flex items-center gap-2 text-[15px] font-extrabold"><Smartphone className="h-4 w-4 text-emerald-600" /> Link a phone</p>
        <p className="mt-1 text-[12px] text-slate-500">Use a desk number, not the WhatsApp API number and not a personal phone. A QR code appears next; scan it from that phone.</p>
        <label className="mt-4 block text-[11.5px] font-bold text-slate-600">Name</label>
        <input autoFocus value={label} onChange={e => setLabel(e.target.value)} placeholder="Sri Lanka ops desk"
          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-300" />
        <label className="mt-3 block text-[11.5px] font-bold text-slate-600">Country</label>
        <select value={country} onChange={e => setCountry(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none">
          <option value="SRILANKA">🇱🇰 Sri Lanka</option>
          <option value="VIETNAM">🇻🇳 Vietnam</option>
          <option value="SINGAPORE_MALAYSIA">🇸🇬 Singapore / Malaysia</option>
        </select>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
          <button onClick={add} disabled={busy || !label.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Show QR code
          </button>
        </div>
      </div>
    </div>
  )
}

function SettingsPopover({ state, onClose, onSaved }: { state: DeskState; onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(state.enabled)
  const [cap, setCap] = useState(state.dailyCap)
  const [quiet, setQuiet] = useState(state.quietHours)
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    const res = await api('/api/temp-wa/settings', { method: 'POST', body: JSON.stringify({ enabled, dailyCap: cap, quietHours: quiet }) })
    setBusy(false)
    if (!res.success) { toast.error(errText(res.error)); return }
    toast.success('Settings saved')
    onSaved()
    onClose()
  }
  return (
    <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl">
      <p className="text-[13px] font-extrabold">Temp WhatsApp settings</p>
      <Toggle label="Sending switched on" hint="Off stops every send from this page at once." value={enabled} onChange={setEnabled} />
      <Toggle label="Guest quiet hours" hint="Ask before messaging a guest chat between 22:00 and 07:00 their time." value={quiet} onChange={setQuiet} />
      <label className="mt-3 block text-[12px] font-bold text-slate-700">Daily limit per phone</label>
      <input type="number" min={10} max={300} value={cap} onChange={e => setCap(Number(e.target.value))}
        className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-emerald-300" />
      <p className="mt-1 text-[10.5px] text-slate-400">Keeps the number looking like a person, not a sender bot. 10–300.</p>
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
        <button onClick={save} disabled={busy} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[12.5px] font-bold text-white disabled:opacity-50">Save</button>
      </div>
    </div>
  )
}

function Toggle({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)} className="mt-3 flex w-full items-start gap-2.5 text-left">
      <span className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${value ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`h-4 w-4 rounded-full bg-white shadow transition ${value ? 'translate-x-4' : ''}`} />
      </span>
      <span>
        <span className="block text-[12px] font-bold text-slate-700">{label}</span>
        <span className="block text-[10.5px] text-slate-400">{hint}</span>
      </span>
    </button>
  )
}

// ── Banners and the phone setup area ─────────────────────────────────────────

function Banners({ state, stateError }: { state: DeskState | null; stateError: string | null }) {
  const lines: { tone: string; icon: typeof AlertTriangle; text: string }[] = []
  if (stateError) lines.push({ tone: 'bg-rose-50 text-rose-800', icon: AlertTriangle, text: stateError })
  if (state && !state.tablesReady) lines.push({ tone: 'bg-amber-50 text-amber-900', icon: Database, text: 'Setup needed: the Temp WhatsApp tables are not created yet, so sending and chat links are off. An admin runs prisma/sql/apply-temp-whatsapp.sh on the server (two new tables, nothing existing is changed).' })
  if (state && !state.enabled) lines.push({ tone: 'bg-slate-100 text-slate-700', icon: Power, text: 'Sending is switched off in Temp WhatsApp settings.' })
  if (!lines.length) return null
  return (
    <div className="shrink-0">
      {lines.map((l, i) => (
        <p key={i} className={`flex items-center gap-2 px-4 py-1.5 text-[12px] font-semibold ${l.tone}`}><l.icon className="h-3.5 w-3.5 shrink-0" /> {l.text}</p>
      ))}
    </div>
  )
}

function PhoneSetup({ state, session, onReload }: { state: DeskState | null; session: PhoneSession | null; onReload: () => void }) {
  const [busy, setBusy] = useState(false)
  async function start() {
    if (!session) return
    setBusy(true)
    const res = await api(`/api/temp-wa/phones/${encodeURIComponent(session.id)}`, { method: 'POST', body: JSON.stringify({ action: 'start' }) })
    setBusy(false)
    if (!res.success) toast.error(errText(res.error))
    onReload()
  }

  const card = (icon: React.ReactNode, title: string, body: React.ReactNode, action?: React.ReactNode) => (
    <div className="grid flex-1 place-items-center bg-[#efeae2] p-6">
      <div className="w-full max-w-md rounded-3xl bg-white p-7 text-center shadow-xl">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">{icon}</div>
        <p className="text-[17px] font-extrabold text-slate-900">{title}</p>
        <div className="mt-2 text-[12.5px] leading-relaxed text-slate-500">{body}</div>
        {action && <div className="mt-5">{action}</div>}
      </div>
    </div>
  )
  const btn = (label: string) => (
    <button onClick={start} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-emerald-500/25 hover:bg-emerald-600 disabled:opacity-60">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />} {label}
    </button>
  )

  if (!state) return card(<Loader2 className="h-7 w-7 animate-spin" />, 'Loading…', null)
  if (!state.configured) {
    return card(<ServerOff className="h-7 w-7" />, 'Not set up on this server yet', (
      state.canAdmin ? (
        <ol className="space-y-1 text-left">
          <li>1. Add <code className="rounded bg-slate-100 px-1">WA_WEB_BRIDGE_SECRET</code> (any long random text, 24+ characters) to the app&apos;s .env.</li>
          <li>2. In <code className="rounded bg-slate-100 px-1">wa-web-bridge/</code>: <code className="rounded bg-slate-100 px-1">npm ci --omit=dev</code>, then <code className="rounded bg-slate-100 px-1">pm2 start ecosystem.config.cjs</code>.</li>
          <li>3. Restart the app so it reads the new setting.</li>
        </ol>
      ) : 'Ask an admin to set up Temp WhatsApp.'
    ))
  }
  if (!state.online) {
    return card(<ServerOff className="h-7 w-7" />, 'The WhatsApp Web service is not running', (
      <>{state.problem}<br />{state.canAdmin ? <>On the server: <code className="rounded bg-slate-100 px-1">pm2 start wa-web-bridge/ecosystem.config.cjs</code> (or <code className="rounded bg-slate-100 px-1">pm2 logs wa-web-bridge</code> to see why it stopped).</> : 'Ask an admin to start it.'}</>
    ))
  }
  if (!session) {
    return card(<Smartphone className="h-7 w-7" />, 'No phone linked yet', state.canAdmin
      ? 'Press “Link a phone” at the top, then scan the QR code from that phone: WhatsApp → Settings → Linked devices → Link a device.'
      : 'Ask an admin to link the desk phone.')
  }

  if (session.status === 'qr' || (session.status === 'connecting' && session.qrDataUrl)) {
    if (!state.canAdmin) return card(<QrCode className="h-7 w-7" />, 'Waiting for an admin to scan the QR code', null)
    return (
      <div className="grid flex-1 place-items-center bg-[#efeae2] p-6">
        <div className="flex w-full max-w-3xl flex-col items-center gap-8 rounded-3xl bg-white p-8 shadow-xl md:flex-row">
          <div className="flex-1">
            <p className="text-[20px] font-extrabold tracking-tight text-slate-900">Link “{session.label}”</p>
            <ol className="mt-4 space-y-2.5 text-[13.5px] text-slate-600">
              <li><b>1.</b> Open WhatsApp on the desk phone</li>
              <li><b>2.</b> Tap <b>Settings</b> (iPhone) or <b>⋮ Menu</b> (Android) → <b>Linked devices</b></li>
              <li><b>3.</b> Tap <b>Link a device</b> and point the phone at this code</li>
            </ol>
            <p className="mt-5 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-[11.5px] text-amber-900">
              <ShieldAlert className="mt-px h-4 w-4 shrink-0" />
              This is the WhatsApp Web route, which Meta does not officially allow for businesses. Use a desk number (never the API number or a personal phone). Sends are spaced out and capped per day to keep the number safe.
            </p>
          </div>
          <div className="shrink-0 rounded-2xl border border-slate-200 p-3">
            {session.qrDataUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={session.qrDataUrl} alt="WhatsApp QR code" className="h-64 w-64" />
              : <div className="grid h-64 w-64 place-items-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>}
            <p className="mt-2 text-center text-[11px] text-slate-400">The code refreshes on its own</p>
          </div>
        </div>
      </div>
    )
  }
  if (session.status === 'connecting') return card(<Loader2 className="h-7 w-7 animate-spin" />, 'Connecting…', session.lastError ?? 'Talking to WhatsApp.')
  if (session.status === 'banned') return card(<ShieldAlert className="h-7 w-7 text-rose-600" />, 'WhatsApp refused this number', session.lastError ?? 'The number may be restricted. Stop using it here.')

  const titles: Record<string, string> = {
    qr_expired: 'The QR code expired', stopped: 'This phone is stopped', logged_out: 'The phone was unlinked',
    replaced: 'Opened somewhere else', error: 'Something went wrong',
  }
  const label = session.status === 'stopped' || session.status === 'replaced' || session.status === 'error' ? 'Reconnect' : 'Show a new QR code'
  return card(<Smartphone className="h-7 w-7" />, titles[session.status] ?? 'Not connected',
    session.lastError ?? (session.status === 'qr_expired' ? 'Nobody scanned it in time. Show a new one when the phone is ready.' : null),
    state.canAdmin || session.status === 'stopped' || session.status === 'replaced' || session.status === 'error' ? btn(label) : 'Ask an admin to link the phone again.')
}
