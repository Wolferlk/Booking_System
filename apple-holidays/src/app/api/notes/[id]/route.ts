/**
 * PATCH /api/notes/:id — one action on a note.
 *
 * Body: { action, ...args }
 *   as a recipient: read | unread | done | undone | pin | unpin | hide
 *                   react { reaction|null } | snooze { minutes | at }
 *                   dismiss-reminder | remind { at|null }            (me only)
 *   as the author:  remind { at|null, userIds[] } | extend { expiresAt|null }
 *                   edit { body, title?, color?, priority?, bookingRef? }
 *                   add-people { userIds[] } | delete (soft)
 *
 * Returns the note as the caller now sees it, or null after hide/delete.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { applyNoteAction, NOTE_ACTIONS, type NoteAction } from '@/lib/notes/staff-notes'
import { notesError, notesViewer } from '@/lib/notes/notes-session'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const viewer = await notesViewer()
  if (viewer instanceof Response) return viewer
  const body = await req.json().catch(() => null)
  const action = body?.action as NoteAction | undefined
  if (!action || !NOTE_ACTIONS.includes(action)) return buildApiError('Unknown action')
  const id = String(params.id ?? '')
  if (!id || id.length > 191) return buildApiError('Note not found', 404)
  try {
    return buildApiSuccess(await applyNoteAction(viewer, id, { ...body, action }))
  } catch (err) {
    return notesError(err, `action ${action}`)
  }
}
