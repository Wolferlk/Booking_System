'use client'

/**
 * My Profile → Notifications. Which pop-ups, sounds and header icons this person
 * sees. Rules and wording: lib/ui-prefs.ts. Saves by itself.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { BellRing, CalendarClock, CloudOff, FilePenLine, Info, LayoutPanelTop, MessagesSquare, StickyNote, Zap } from 'lucide-react'
import { ALERT_CARDS } from '@/lib/ui-prefs'
import { changeUiPrefs, setAlertOn, useUiPrefs } from '@/lib/ui-prefs-client'
import { isMuted, muteLabel, onAlertPrefsChange, readAlertPrefs, setAlertSound, unmuteAlert, DEFAULT_PREFS } from '@/lib/last-minute-alert-prefs'
import type { UserRole } from '@prisma/client'
import { navItemsForRole } from '@/components/layout/sidebar'
import { LoadProblem, SaveNote, Toggle } from './pref-bits'

const ICONS: Record<string, typeof Zap> = {
  lastMinute: Zap, d7: FilePenLine, agendaAmended: CalendarClock, asImport: CloudOff,
  notes: StickyNote, chat: MessagesSquare, header: LayoutPanelTop,
}

export default function AlertPreferences() {
  const { data: session } = useSession()
  const ui = useUiPrefs()
  const [here, setHere] = useState(DEFAULT_PREFS)
  useEffect(() => {
    const sync = () => setHere(readAlertPrefs())
    sync()
    return onAlertPrefsChange(sync)
  }, [])

  const quiet = isMuted(here)
  const offCount = ui.prefs.off.length

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Notifications, alerts and pop-ups</h3>
          <p className="mt-1 text-sm text-slate-500">
            Only for you, on every computer you sign in to. Changes save by themselves.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <SaveNote save={ui.save} />
          <button
            type="button" disabled={!ui.loaded || offCount === 0}
            onClick={() => changeUiPrefs(p => ({ ...p, off: [] }))}
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Turn everything on
          </button>
        </div>
      </div>

      {ui.loadFailed && !ui.loaded && <LoadProblem />}

      {(quiet || !here.soundOn) && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>
            On this browser, last-minute and D-7 {quiet ? 'pop-ups are also muted' : 'sounds are also off'}
            {quiet && muteLabel(here) ? ` (${muteLabel(here)!.toLowerCase()})` : ''}.
          </span>
          <button type="button" className="font-semibold underline" onClick={() => { unmuteAlert(); setAlertSound(true) }}>
            Turn back on here
          </button>
        </div>
      )}

      <ul className="mt-5 divide-y divide-slate-100">
        {ALERT_CARDS.map(card => {
          const Icon = ICONS[card.key] ?? BellRing
          return (
            <li key={card.key} className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_15rem]">
              <div className="flex gap-3">
                <Icon className={`mt-0.5 h-5 w-5 flex-shrink-0 ${card.urgent ? 'text-red-600' : 'text-slate-500'}`} />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">{card.title}</p>
                  <p className="text-sm text-slate-600">{card.about}</p>
                  <p className="mt-1 text-xs text-slate-500">{card.stillAt}</p>
                </div>
              </div>
              <div className="space-y-2">
                {card.switches.map(s => {
                  const blocked = !!s.needs && !ui.on(s.needs)
                  return (
                    <div key={s.id} className="flex items-center justify-between gap-3">
                      <span className={`text-sm ${blocked ? 'text-slate-400' : 'text-slate-700'}`}>{s.label}</span>
                      <Toggle
                        label={`${card.title}: ${s.label}`} on={ui.on(s.id) && !blocked}
                        disabled={!ui.loaded || blocked} onChange={on => setAlertOn(s.id, on)}
                      />
                    </div>
                  )
                })}
              </div>
            </li>
          )
        })}
      </ul>

      <div className="mt-5 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
        <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <p>
          Switching something off here never marks a booking as handled, and your colleagues still see it.
          Short messages such as “Saved” or “Failed” after you press a button always show.
          {navItemsForRole(session?.user?.role as UserRole | undefined).some(i => i.href === '/dashboard/whatsapp') && (
            <> The WhatsApp message sound has its own settings inside <Link href="/dashboard/whatsapp" target="_blank" className="font-semibold underline">WhatsApp</Link>.</>
          )}
        </p>
      </div>
    </section>
  )
}
