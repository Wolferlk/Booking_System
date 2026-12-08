'use client'

/**
 * Reconfirmation — every tour reconfirmed before the guest travels.
 * D-7: AI reconfirmation calls (3 tries) → if they fail, the final agenda by
 * email + WhatsApp → reconfirmed, with how.
 */
import { Suspense } from 'react'
import { useSession } from 'next-auth/react'
import { PhoneCall } from 'lucide-react'
import Header from '@/components/layout/header'
import ReconfirmationBoard from '@/components/reconfirmation/reconfirmation-board'
import { useBookingTheme, ThemeSwitch } from '@/components/bookings/booking-theme'
import '@/app/dashboard/bookings/[ref]/booking-dark.generated.css'
import '@/app/dashboard/bookings/[ref]/booking-theme.css'

export default function ReconfirmationPage() {
  const { data: session } = useSession()
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null
  const { theme, toggle } = useBookingTheme(userId)

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header
        title={<span className="flex items-center gap-2"><PhoneCall className="h-5 w-5 text-violet-600" /> Reconfirmation</span>}
        subtitle="D-7 AI calls · 3 tries · answered = reconfirmed (+ transcript email if any) · not answered = final agenda by email + WhatsApp"
        actions={<ThemeSwitch theme={theme} onToggle={toggle} />}
      />
      <div className="mx-auto w-full max-w-[1700px] px-4 py-5 sm:px-6">
        <Suspense fallback={null}>
          <ReconfirmationBoard />
        </Suspense>
      </div>
    </div>
  )
}
