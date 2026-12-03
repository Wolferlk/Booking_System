/**
 * GET /api/notes/people — active staff a note can be addressed to
 * (id, name, role, country only — no contact details).
 */
import { buildApiSuccess } from '@/lib/utils'
import { listNotePeople } from '@/lib/notes/staff-notes'
import { notesError, notesViewer } from '@/lib/notes/notes-session'

export const dynamic = 'force-dynamic'

export async function GET() {
  const viewer = await notesViewer()
  if (viewer instanceof Response) return viewer
  try {
    return buildApiSuccess({ me: viewer.id, people: await listNotePeople() })
  } catch (err) {
    return notesError(err, 'people')
  }
}
