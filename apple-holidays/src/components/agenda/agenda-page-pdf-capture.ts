'use client'

/**
 * Draws the agenda page's "Download with all details" document into a PDF in
 * the browser and hands it to the server, so automatic sends attach exactly
 * that document (src/lib/agenda-page-pdf.ts explains why the server can't).
 *
 * The print page is loaded in a hidden, A4-content-wide frame with
 * `?drivers=true&snapshot=1` (no print dialog; it sets
 * `<html data-agenda-ready="1">` once ticket scans have decoded), drawn with
 * html2canvas and cut into A4 pages with the print page's own margins
 * (`@page { margin: 12mm 11mm }`). Pages end between agenda cards, notes
 * blocks or table rows — never through a line of text.
 *
 * ⚠️ An image of the page, like every browser-made PDF in OPS.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

const W = 210
const H = 297
const SIDE = 11
const TOP = 12
const BOTTOM = 12
const CONTENT_W_MM = W - SIDE * 2
/** 188 mm at 96 dpi — the width the browser lays the print page out at. */
const FRAME_W_PX = Math.round((CONTENT_W_MM / 25.4) * 96)
const READY_TIMEOUT_MS = 45_000

export interface PagePdfStatus {
  exists: boolean
  current: boolean
  at: string | null
  by: string | null
  bytes: number | null
  pages: number | null
  note: string
  fingerprint: string | null
}

export type CaptureTrigger = 'open' | 'confirm' | 'manual'

/** One capture per booking at a time, across every hook on the page. */
const inFlight = new Map<string, Promise<PagePdfStatus>>()

async function waitReady(frame: HTMLIFrameElement): Promise<Document> {
  const t0 = Date.now()
  for (;;) {
    const doc = frame.contentDocument
    const flag = doc?.documentElement?.dataset?.agendaReady
    if (flag === '1' && doc) return doc
    if (flag === 'error') throw new Error('The agenda could not be loaded for the PDF.')
    if (Date.now() - t0 > READY_TIMEOUT_MS) throw new Error('The agenda took too long to prepare.')
    await new Promise(r => setTimeout(r, 250))
  }
}

async function waitImages(doc: Document): Promise<void> {
  const imgs = Array.from(doc.images).filter(i => !i.complete)
  await Promise.all(imgs.map(i => new Promise<void>(res => {
    i.addEventListener('load', () => res(), { once: true })
    i.addEventListener('error', () => res(), { once: true })
    setTimeout(res, 8000)
  })))
}

/** Draw `/print/agenda/<ref>?drivers=true` into an A4 PDF. */
export async function drawAgendaPagePdf(ref: string): Promise<Blob> {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  Object.assign(frame.style, {
    position: 'fixed', left: '-10000px', top: '0', width: `${FRAME_W_PX}px`, height: '1400px',
    border: '0', opacity: '0', pointerEvents: 'none',
  })
  frame.src = `/print/agenda/${encodeURIComponent(ref)}?drivers=true&snapshot=1`
  document.body.appendChild(frame)
  try {
    const doc = await waitReady(frame)
    await waitImages(doc)
    const body = doc.body

    const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')])
    const canvas = await html2canvas(body, {
      scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false,
      windowWidth: doc.documentElement.clientWidth,
      windowHeight: doc.documentElement.scrollHeight,
      onclone: (d: Document) => {
        const style = d.createElement('style')
        style.textContent = 'table{font-size:inherit;font-weight:inherit;font-style:inherit;font-variant:inherit}'
        d.head.appendChild(style)
      },
    })

    const k = canvas.width / body.scrollWidth // canvas px per CSS px
    const mm = CONTENT_W_MM / body.scrollWidth // mm per CSS px
    const top0 = body.getBoundingClientRect().top
    const bottomOf = (el: Element) => Math.round(el.getBoundingClientRect().bottom - top0)
    const KEEP = '.agenda-card, .notes-section'
    // Preferred breaks: after a whole card / notes block, a table row, or any
    // block that is not inside a card. Fallback breaks: any block at all (a
    // card taller than a page has to break somewhere).
    const preferred = new Set<number>()
    const fallback = new Set<number>()
    body.querySelectorAll<HTMLElement>('div, table, tr, p, section').forEach(el => {
      if (/^H[1-6]$/.test(el.tagName)) return
      const b = bottomOf(el)
      fallback.add(b)
      if (el.matches(KEEP) || el.tagName === 'TR' || !el.parentElement?.closest(KEEP)) preferred.add(b)
    })
    const sorted = (s: Set<number>) => Array.from(s).sort((a, b) => a - b)
    const pref = sorted(preferred)
    const any = sorted(fallback)
    const total = Math.max(body.scrollHeight, any.length ? any[any.length - 1] : 0)
    const pageCss = (H - TOP - BOTTOM) / mm

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
    let first = true
    for (let start = 0; start < total - 1;) {
      let end = start + pageCss
      if (end >= total) end = total
      else {
        const inWindow = (list: number[]) => list.filter(c => c > start + 60 && c <= end)
        const p = inWindow(pref)
        const f = inWindow(any)
        if (p.length) end = p[p.length - 1]
        else if (f.length) end = f[f.length - 1]
      }
      const slice = document.createElement('canvas')
      slice.width = canvas.width
      slice.height = Math.max(1, Math.round((end - start) * k))
      slice.getContext('2d')!.drawImage(canvas, 0, Math.round(start * k), canvas.width, slice.height, 0, 0, canvas.width, slice.height)
      if (!first) pdf.addPage()
      first = false
      pdf.addImage(slice.toDataURL('image/jpeg', 0.9), 'JPEG', SIDE, TOP, CONTENT_W_MM, (end - start) * mm)
      start = end
    }
    return pdf.output('blob')
  } finally {
    frame.remove()
  }
}

export async function fetchPagePdfStatus(ref: string): Promise<PagePdfStatus | null> {
  try {
    const res = await fetch(`/api/bookings/${encodeURIComponent(ref)}/agenda/page-pdf`, { cache: 'no-store' })
    const json = await res.json()
    return json.success ? json.data as PagePdfStatus : null
  } catch { return null }
}

/** Draw + upload. Resolves with the new status; rejects with a readable error. */
export function captureAgendaPagePdf(ref: string, trigger: CaptureTrigger): Promise<PagePdfStatus> {
  const key = ref.trim().toUpperCase()
  const running = inFlight.get(key)
  if (running) return running
  const job = (async () => {
    const before = await fetchPagePdfStatus(ref)
    const blob = await drawAgendaPagePdf(ref)
    const res = await fetch(`/api/bookings/${encodeURIComponent(ref)}/agenda/page-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/pdf',
        'x-capture-trigger': trigger,
        ...(before?.fingerprint ? { 'x-doc-fingerprint': before.fingerprint } : {}),
      },
      body: blob,
    })
    const json = await res.json().catch(() => ({}))
    if (!json.success) throw new Error(json.error ?? 'Could not save the page copy')
    return json.data as PagePdfStatus
  })()
  inFlight.set(key, job)
  job.finally(() => inFlight.delete(key)).catch(() => {})
  return job
}

/**
 * Keeps the booking's page copy current while the agenda page is open: checks
 * on mount (and whenever `bump` changes — e.g. after a save or a confirm) and,
 * if the stored copy is missing or out of date, redraws it in the background
 * once the browser is idle. Silent: a failure only shows on the status card.
 */
export function useAgendaPagePdf(ref: string | null | undefined, opts: { enabled: boolean; bump?: unknown }) {
  const [status, setStatus] = useState<PagePdfStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const run = useCallback(async (trigger: CaptureTrigger) => {
    if (!ref) return
    setBusy(true); setError(null)
    try {
      const s = await captureAgendaPagePdf(ref, trigger)
      if (alive.current) setStatus(s)
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : String(err))
      const s = await fetchPagePdfStatus(ref)
      if (alive.current && s) setStatus(s)
    } finally {
      if (alive.current) setBusy(false)
    }
  }, [ref])

  useEffect(() => {
    if (!ref || !opts.enabled) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    // Let the page (and any save that triggered the bump) settle first.
    timer = setTimeout(async () => {
      const s = await fetchPagePdfStatus(ref)
      if (cancelled || !alive.current) return
      setStatus(s)
      if (s && !s.current) {
        const go = () => { if (!cancelled) void run('open') }
        const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
        if (idle) idle(go, { timeout: 8000 }); else setTimeout(go, 1500)
      }
    }, 2500)
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [ref, opts.enabled, opts.bump, run])

  return { status, busy, error, captureNow: run }
}
