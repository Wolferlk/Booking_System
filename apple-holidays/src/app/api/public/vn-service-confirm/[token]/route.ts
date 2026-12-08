/**
 * Public — the supplier's confirmation link (/supplier-confirm/<token>).
 * No login: access is the unguessable token from the email, of which only a
 * SHA-256 is stored. It reads and answers only the parts that one email was
 * sent for. See src/lib/vn-services/requests.ts.
 */
import { NextRequest } from 'next/server'
import { publicRespond, publicView, type PublicAnswer } from '@/lib/vn-services/requests'
import { isMissingTable } from '@/lib/vn-services/server'

export const dynamic = 'force-dynamic'

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })

export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  try {
    const view = await publicView(params.token)
    if (!view) return json({ success: false, error: 'This link is not valid' }, 404)
    return json({ success: true, data: view })
  } catch (err) {
    if (isMissingTable(err)) return json({ success: false, error: 'This link is not available yet' }, 503)
    console.error('[vn-service-confirm GET] failed:', err)
    return json({ success: false, error: 'Something went wrong — please reply to the email instead' }, 500)
  }
}

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const body = await req.json().catch(() => ({})) as { name?: unknown; note?: unknown; answers?: unknown }
  const answers: PublicAnswer[] = Array.isArray(body.answers)
    ? body.answers.slice(0, 50).map(a => {
        const x = (a ?? {}) as Record<string, unknown>
        return {
          serviceId: String(x.serviceId ?? ''),
          answer: x.answer === 'DECLINED' ? 'DECLINED' : 'CONFIRMED',
          ref: x.ref === undefined || x.ref === null ? null : String(x.ref),
          note: x.note === undefined || x.note === null ? null : String(x.note),
        }
      })
    : []
  try {
    const res = await publicRespond(params.token, {
      name: String(body.name ?? ''),
      note: String(body.note ?? '').trim() || null,
      answers,
    })
    if (!res.ok) return json({ success: false, error: res.error }, res.status ?? 400)
    return json({ success: true, data: res })
  } catch (err) {
    if (isMissingTable(err)) return json({ success: false, error: 'This link is not available yet' }, 503)
    console.error('[vn-service-confirm POST] failed:', err)
    return json({ success: false, error: 'Something went wrong — please reply to the email instead' }, 500)
  }
}
