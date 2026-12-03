/** POST /api/complaints/scan — run the sweep now ("Scan now" button). */
import { buildApiSuccess } from '@/lib/utils'
import { complaintError, complaintViewer } from '@/lib/complaints/session'
import { runComplaintSweep } from '@/lib/complaints/ingest'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST() {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  try {
    return buildApiSuccess(await runComplaintSweep())
  } catch (err) {
    return complaintError(err, 'scan')
  }
}
