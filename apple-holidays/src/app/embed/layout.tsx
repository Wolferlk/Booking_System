import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { CountryFilterProvider } from '@/hooks/use-country-filter'
import { SidebarProvider } from '@/hooks/use-sidebar'

/**
 * Bare frame for dashboard pages shown inside another page (an <iframe>) —
 * e.g. the full Movement Chart editor inside the Agenda Confirmation desk.
 * Same providers as the dashboard layout, but no sidebar, chat dock, OPS_AI
 * or splash, so the frame is only the page itself. Staff only.
 */
export const dynamic = 'force-dynamic'

export default async function EmbedLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions)
  if (!session) redirect('/login')
  if (session.user.role === 'CLIENT') redirect('/portal')
  return (
    <SidebarProvider>
      <CountryFilterProvider>
        <div className="min-h-screen bg-slate-50">{children}</div>
      </CountryFilterProvider>
    </SidebarProvider>
  )
}
