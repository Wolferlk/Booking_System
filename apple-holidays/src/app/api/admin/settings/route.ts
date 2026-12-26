import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { SETTING_DAILY_BRIEFING_TIME, SETTING_FEEDBACK_REQUEST_TIME, normaliseBriefingTime } from '@/lib/customer-whatsapp-automation'
import { SETTING_SUPER_PARTNERS, parseSuperPartners } from '@/lib/super-partners'
import { CUSTOMER_BRANDING_KEY, parseCustomerBranding, serialiseCustomerBranding } from '@/lib/customer-branding'
import { invalidateCustomerBranding } from '@/lib/customer-branding-server'
import { logLinkedSettingSave } from '@/lib/agenda-settings-server'
import { FESTIVE_THEME_KEY, parseFestiveTheme, serialiseFestiveTheme } from '@/lib/festive-theme'

export const dynamic = 'force-dynamic'
const PROTECTED_KEYS = new Set([
  'use_test_data',
  'less_credit_mode',
  'auto_mail_enabled',
  'auto_onedrive_enabled',
  // AI Token Controls
  'ai_auto_agenda_generate',
  'ai_pnl_auto_extract',
  'ai_pnl_auto_classify',
  'onedrive_new_files_only',
  // Stands down both Accounts gates on ticket purchasing (G2 and G4). It
  // releases money, so it takes the critical services password like the rest.
  'ticket_direct_issue',
])

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session || !['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session.user.role)) return buildApiError('Forbidden', 403)

  const settings = await prisma.systemSetting.findMany()
  const map: Record<string, string> = {}
  settings.forEach(s => { map[s.key] = s.value })
  return buildApiSuccess(map)
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session || !['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session.user.role)) return buildApiError('Forbidden', 403)

  const { key, password, ...rest } = await req.json() as { key: string; value: string; password?: string }
  let { value } = rest
  if (!key) return buildApiError('Key is required')

  if (PROTECTED_KEYS.has(key)) {
    const criticalPassword =
      process.env.CRITICAL_SERVICES_PASSWORD ??
      process.env.CRITICAL_OPS_PASSWORD
    if (!criticalPassword) {
      return buildApiError('Critical services password is not configured on the server', 500)
    }
    if (!password || password !== criticalPassword) {
      return buildApiError('Incorrect critical services password', 403)
    }
  }

  // A malformed time would silently fall back to the env default, so refuse it here.
  if (key === SETTING_DAILY_BRIEFING_TIME || key === SETTING_FEEDBACK_REQUEST_TIME) {
    const time = normaliseBriefingTime(value)
    if (!time) return buildApiError('Time must be HH:MM (24-hour)')
    value = time
  }

  // Always stored as a clean JSON array, so the reader never has to guess the format.
  if (key === SETTING_SUPER_PARTNERS) {
    value = JSON.stringify(parseSuperPartners(String(value ?? '[]')))
  }

  // Normalised on the way in, so every sender reads the same well-formed policy.
  if (key === CUSTOMER_BRANDING_KEY) {
    value = serialiseCustomerBranding(parseCustomerBranding(String(value ?? '')))
  }

  // Festive Theme: normalised, stamped with who changed it and when.
  if (key === FESTIVE_THEME_KEY) {
    value = serialiseFestiveTheme({
      ...parseFestiveTheme(String(value ?? '')),
      updatedAt: new Date().toISOString(),
      updatedBy: session.user.name || session.user.email || 'admin',
    })
  }

  const previous = await prisma.systemSetting.findUnique({ where: { key }, select: { value: true } }).catch(() => null)
  await prisma.systemSetting.upsert({
    where:  { key },
    create: { key, value },
    update: { value },
  })
  if (key === CUSTOMER_BRANDING_KEY) invalidateCustomerBranding()
  // Agenda rules changed here show in the agenda page's settings history too.
  await logLinkedSettingSave(key, previous?.value, String(value ?? ''), {
    id: session.user.id, name: session.user.name || session.user.email || 'admin',
  })
  return buildApiSuccess(null, 'Setting saved')
}
