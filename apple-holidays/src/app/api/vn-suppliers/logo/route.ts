/**
 * POST multipart { brand: ASIA_CHARM | AAHAAS, file }  — admins upload the logo a
 * brand's supplier emails carry. PNG / JPG / WEBP, ≤ 1 MB. Saved under
 * uploads/branding/vn-logos/ and set on that brand in Settings.
 * DELETE ?brand=…  — back to the brand's default logo.
 */
import { NextRequest } from 'next/server'
import crypto from 'crypto'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { putUpload } from '@/lib/storage'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { getVnSettings, saveVnSettings } from '@/lib/vn-services/settings'
import type { VnBrand } from '@/lib/vn-services/settings-shared'

export const dynamic = 'force-dynamic'

const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const isBrand = (v: unknown): v is VnBrand => v === 'ASIA_CHARM' || v === 'AAHAAS'

/** First bytes really are that image type (not just the declared type). */
function sniff(buf: Buffer): string | null {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png'
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

export async function POST(req: NextRequest) {
  const g = await vnDeskGuard('admin')
  if ('error' in g) return g.error
  const form = await req.formData().catch(() => null)
  const brand = form?.get('brand')
  const file = form?.get('file')
  if (!isBrand(brand)) return buildApiError('Pick Asia Charm or Aahaas')
  if (!file || typeof file === 'string') return buildApiError('Choose an image file')
  if (!TYPES[file.type]) return buildApiError('Use a PNG, JPG or WEBP image')
  if (file.size > 1024 * 1024) return buildApiError('The logo must be 1 MB or smaller')
  const buf = Buffer.from(await file.arrayBuffer())
  const ext = sniff(buf)
  if (!ext) return buildApiError('That file is not a PNG, JPG or WEBP image')
  try {
    const url = await putUpload(`branding/vn-logos/${brand.toLowerCase()}-${crypto.randomBytes(6).toString('hex')}.${ext}`, buf, file.type)
    const current = await getVnSettings(true)
    const saved = await saveVnSettings({ logos: { ...current.logos, [brand]: url } })
    return buildApiSuccess({ settings: saved, isAdmin: true }, 'Logo saved')
  } catch (err) {
    console.error('[vn-suppliers logo] failed:', err)
    return buildApiError('Could not save the logo', 500)
  }
}

export async function DELETE(req: NextRequest) {
  const g = await vnDeskGuard('admin')
  if ('error' in g) return g.error
  const brand = req.nextUrl.searchParams.get('brand')
  if (!isBrand(brand)) return buildApiError('Pick Asia Charm or Aahaas')
  const current = await getVnSettings(true)
  const saved = await saveVnSettings({ logos: { ...current.logos, [brand]: null } })
  return buildApiSuccess({ settings: saved, isAdmin: true }, 'Back to the default logo')
}
