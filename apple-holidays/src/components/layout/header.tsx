'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { Menu } from 'lucide-react'
import { ROLE_LABELS } from '@/lib/rbac'
import { getInitials } from '@/lib/utils'
import { useSidebar } from '@/hooks/use-sidebar'
import NotificationsBell from '@/components/layout/notifications-bell'
import LastMinuteAlert from '@/components/layout/last-minute-alert'
import LastMinutePanel from '@/components/layout/last-minute-panel'
import D7AmendmentAlert from '@/components/layout/d7-amendment-alert'
import D7AmendmentPanel from '@/components/layout/d7-amendment-panel'
import B2cAmendmentChip from '@/components/layout/b2c-amendment-chip'
import NotesHeaderButton from '@/components/notes/notes-header-button'
import { FestiveChip, FestiveLights } from '@/components/festive/festive-decor'
import type { UserRole } from '@prisma/client'

interface HeaderProps {
  title: React.ReactNode
  subtitle?: React.ReactNode
  actions?: React.ReactNode
  /** A long button row: drawn on its own full-width line under the title,
   *  so neither the title nor the header icons get squeezed. */
  toolbar?: React.ReactNode
}

export default function Header({ title, subtitle, actions, toolbar }: HeaderProps) {
  const { data: session } = useSession()
  const role = session?.user?.role as UserRole | undefined
  const { openMobile } = useSidebar()
  const userId = session?.user?.id
  const [photoFailed, setPhotoFailed] = useState(false)

  return (
    <header className="sticky top-0 z-20 bg-white/80 backdrop-blur border-b border-slate-200">
      <div className="px-4 sm:px-8 py-3 sm:py-4 flex items-center justify-between gap-3">
        {/* Left: hamburger (mobile) + title */}
        {/* The title keeps at least 12rem, so the right side can never push it
            off the left edge (agenda + All Bookings pages, 2026-12-14). */}
        <div className="flex items-center gap-3 flex-1 min-w-[12rem]">
          <button
            onClick={openMobile}
            className="lg:hidden p-2 -ml-1 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors flex-shrink-0"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 leading-tight truncate">{title}</h1>
            {subtitle && <p className="text-xs sm:text-sm text-slate-500 mt-0.5 truncate">{subtitle}</p>}
          </div>
        </div>

        {/* Right side: page actions + the header icons. They used to sit in one
            row that could not shrink, so a long right side pushed the title off
            the left and the profile off the right. Now, when the two do not fit
            beside the title they wrap onto two right-aligned lines; wrap-reverse
            keeps the icons on top and puts the page actions underneath. When
            everything fits, it is one line exactly as before. */}
        <div className="min-w-0 flex flex-wrap-reverse items-center justify-end gap-x-2 sm:gap-x-3 gap-y-2">
        {actions && (
          <div className="min-w-0 max-w-full flex flex-wrap items-center justify-end gap-2 sm:gap-3 [&>*]:justify-end">
            {actions}
          </div>
        )}

        {/* Festive chip + alerts + bell + user, kept together on one line */}
        <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
          {/* Festive Theme chip (countdown, Let it snow, Hide for me) — only while it is on. */}
          <FestiveChip />

          {/* Internal chat button removed from the header 2026-12-03 — Chat is
              parked under Under Development in the sidebar until it shows data. */}

          {/* Bookings sold inside D-4 that nobody has picked up yet. Renders its
              own chip only when there is something outstanding, and carries the
              recurring alarm dialog with it. */}
          <LastMinuteAlert />

          {/* The permanent way in to the same D-4 rule. The chip above vanishes
              the moment everything is acknowledged — this icon does not, so the
              week's late files stay reachable after the alarm has been answered. */}
          <LastMinutePanel />

          {/* Bookings amended inside D-7 (or on tour) that nobody has picked up
              yet — same chip + recurring popup as the last-minute alert. */}
          <D7AmendmentAlert />

          {/* Permanent way in to the same D-7 rule — stays after everything is
              acknowledged, like the last-minute board beside it. */}
          <D7AmendmentPanel />

          {/* Aahaas B2C bookings amended in the store (old bookings re-opened)
              that nobody has checked yet. Renders nothing when there are none. */}
          <B2cAmendmentChip />

          {/* Staff notes — sticky notes between the team (or to yourself),
              with fade times and reminders. Quiet until the notes SQL is applied. */}
          <NotesHeaderButton />

          {/* Live traveller-experience alerts (complaints raised on AI calls) */}
          <NotificationsBell />

          {/* The user chip is the way in to /dashboard/profile — the photo set
              there is the same one the Accounts system shows in chat. It falls
              back to initials whenever there is no photo, or the photo fails to
              load, so it is never a broken image. */}
          <Link
            href="/dashboard/profile"
            title="My profile"
            className="flex items-center gap-2 pl-2 sm:pl-3 border-l border-slate-200 rounded-r-lg hover:bg-slate-50 transition-colors py-1 pr-2 -mr-1"
          >
            <div className="w-8 h-8 rounded-full bg-brand-500 flex items-center justify-center flex-shrink-0 overflow-hidden">
              {userId && !photoFailed ? (
                /* eslint-disable-next-line @next/next/no-img-element -- served
                   from an authenticated route, not an optimisable static asset */
                <img
                  src={`/api/chat/avatar/ops/${encodeURIComponent(userId)}`}
                  alt={session?.user?.name ?? 'My profile'}
                  onError={() => setPhotoFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-white text-xs font-bold">
                  {getInitials(session?.user?.name ?? 'U')}
                </span>
              )}
            </div>
            <div className="hidden md:block text-left">
              <p className="text-sm font-semibold text-slate-800 leading-tight">
                {session?.user?.name}
              </p>
              <p className="text-xs text-slate-500">
                {role ? ROLE_LABELS[role] : ''}
              </p>
            </div>
          </Link>
        </div>
        </div>
      </div>
      {toolbar && (
        <div className="px-4 sm:px-8 pb-3 flex flex-wrap items-center justify-end gap-2 [&>*]:justify-end">
          {toolbar}
        </div>
      )}
      {/* Fairy lights along the bottom edge — only while Festive Theme is on. */}
      <FestiveLights />
    </header>
  )
}
