/**
 * GET  /api/notes?box=inbox|sent   — notes for me (active only) / notes I wrote
 * POST /api/notes                   — leave a note for one or more people (or me)
 *
 * Body for POST: { body, title?, color?, priority?, bookingRef?, recipientIds[],
 *                  expiresAt: ISO | null, reminder?: { at: ISO, userIds?: string[] } }
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { createNote, isMissingNotesTable, listNotes } from '@/lib/notes/staff-notes'
import { notesError, notesViewer } from '@/lib/notes/notes-session'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const viewer = await notesViewer()
  if (viewer instanceof Response) return viewer
  const box = req.nextUrl.searchParams.get('box') === 'sent' ? 'sent' : 'inbox'
  try {
    return buildApiSuccess({ ready: true, notes: await listNotes(viewer, box) })
  } catch (err) {
    if (isMissingNotesTable(err)) return buildApiSuccess({ ready: false, notes: [] })
    return notesError(err, 'list')
  }
}

export async function POST(req: NextRequest) {
  const viewer = await notesViewer()
  if (viewer instanceof Response) return viewer
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return buildApiError('Invalid request')
  try {
    return buildApiSuccess(await createNote(viewer, body), 201)
  } catch (err) {
    return notesError(err, 'create')
  }
}
