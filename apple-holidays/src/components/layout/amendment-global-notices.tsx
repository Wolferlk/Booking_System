'use client'

/**
 * "Amended after agenda confirm" on EVERY dashboard page (2026-12-18) — the
 * same popup + right-edge cards the Agenda Confirmation desk shows
 * (components/agenda/amendment-notices.tsx), mounted once in the dashboard
 * layout. Open → the desk with that booking selected (`?ref=`), where it is
 * acknowledged and updated. Acknowledge works from here too (TE / admins).
 *
 * Not on the desk itself (it mounts its own, wired to its middle panel), and
 * not on full-screen display pages. The 15-min "Remind me later" snooze is the
 * desk's sessionStorage key, so snoozing on one page quiets every page.
 */
import { useCallback } from 'react'
import { useUiPrefs } from '@/lib/ui-prefs-client'
import { usePathname, useRouter } from 'next/navigation'
import { AmendmentPopup, AmendmentSideNotices, useAmendmentFeed } from '@/components/agenda/amendment-notices'

/** Pages that already show these alerts, or have no room for them. */
const HIDE_ON = [
  '/dashboard/agenda-confirmation',
]

export default function AmendmentGlobalNotices() {
  const pathname = usePathname() ?? ''
  const hidden = HIDE_ON.some(p => pathname === p || pathname.startsWith(`${p}/`))
  // My Profile → Notifications. With both switched off nothing is polled either.
  const ui = useUiPrefs()
  const cards = ui.may('agendaAmended.cards')
  return hidden || (!cards && !ui.may('agendaAmended.popup')) ? null : <Notices cards={cards} />
}

/** Split out so the feed only polls on pages that show it. */
function Notices({ cards }: { cards: boolean }) {
  const router = useRouter()
  const feed = useAmendmentFeed()
  const open = useCallback((ref: string) => {
    router.push(`/dashboard/agenda-confirmation?ref=${encodeURIComponent(ref)}`)
  }, [router])
  // Both render nothing while the list is empty; kept mounted so a booking that
  // arrives while the page is open slides in with its flash.
  return (
    <>
      <AmendmentPopup feed={feed} onOpen={open} />
      {cards && <AmendmentSideNotices feed={feed} onOpen={open} />}
    </>
  )
}
