/**
 * GET /api/notes/summary — what the header icon needs on every poll:
 * unread count, reminders that are due now, and the newest unread notes.
 * Returns { ready: false } (not an error) until the tables exist, so the
 * header never breaks on a database the SQL has not been applied to.
 */
import { buildApiSuccess } from '@/lib/utils'
import { isMissingNotesTable, notesSummary } from '@/lib/notes/staff-notes'
import { notesError, notesViewer } from '@/lib/notes/notes-session'

export const dynamic = 'force-dynamic'

export async function GET() {
  const viewer = await notesViewer()
  if (viewer instanceof Response) return viewer
  try {
    return buildApiSuccess(await notesSummary(viewer))
  } catch (err) {
    if (isMissingNotesTable(err)) return buildApiSuccess({ ready: false, unread: 0, dueReminders: [], latestUnread: [] })
    return notesError(err, 'summary')
  }
}
