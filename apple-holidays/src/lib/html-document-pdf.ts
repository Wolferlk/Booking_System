/**
 * A document page → a downloaded PDF, made in the browser.
 *
 * The OPS server on Amplify has no headless Chromium, so a server-made PDF
 * fails there ("PDF engine is not available on this server"). This draws the
 * document the way AahaasFlow does (`Docs.jsx` documentToPdf): each A4 sheet
 * to a canvas, one A4 page each; a sheet taller than A4 breaks between blocks
 * or table rows, never through a line of text. The libraries load only when
 * somebody downloads.
 *
 * ⚠️ AN IMAGE OF THE PAGE, NOT TEXT — exactly as it looks on screen.
 * Client-only: import it from components, never from a route.
 */

/** What counts as one A4 sheet — Flow's documents use `.sheet`, the OPS invoice `.page`. */
const SHEET_SELECTOR = '.sheet, .page'
/** Screen-only chrome inside a document (its own Print bar). */
const CHROME_SELECTOR = '.bar, .noprint'

/** Remove a document's own Print bar — it needs script, and the sandbox has none. */
export function stripDocumentChrome(html: string): string {
  return html
    .replace(/<div class="bar noprint">[\s\S]*?<\/div>/, '')
    .replace(/<div class="bar">[\s\S]*?<\/div>/, '')
}

/** Draw the document inside `frame` (same-origin, already loaded) into a PDF and save it. */
export async function frameToPdf(frame: HTMLIFrameElement, filename: string): Promise<void> {
  const page = frame.contentDocument
  if (!page?.body) throw new Error('The document is not ready yet.')
  page.querySelectorAll<HTMLElement>(CHROME_SELECTOR).forEach((el) => { el.style.display = 'none' })
  await waitForImages(page)

  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')])
  const sheets = Array.from(page.querySelectorAll<HTMLElement>(SHEET_SELECTOR))
    .filter((el) => !el.parentElement?.closest(SHEET_SELECTOR))
  if (!sheets.length) sheets.push(page.body)

  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const W = 210
  const H = 297
  const CONT_TOP = 12 // mm of white above a continued page
  let first = true

  for (const sheet of sheets) {
    // The canvas belongs to the document's own frame, so it draws with the
    // document's fonts — made here, it would measure one font and draw another.
    const box = sheet.getBoundingClientRect()
    const own = page.createElement('canvas')
    own.width = Math.floor(Math.ceil(box.width) * 2)
    own.height = Math.floor(Math.ceil(box.height) * 2)
    // Laid out at the FRAME's size: by default html2canvas clones the page at
    // the outer window's width, so rows re-wrap and no longer match the breaks.
    const canvas = await html2canvas(sheet, {
      scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false, canvas: own,
      windowWidth: page.documentElement.clientWidth,
      windowHeight: page.documentElement.scrollHeight,
      // The copy html2canvas draws can come up in quirks mode, where tables
      // drop the inherited font size — rows grow and the PDF loses its last ones.
      onclone: (doc: Document) => {
        const style = doc.createElement('style')
        style.textContent = 'table{font-size:inherit;font-weight:inherit;font-style:inherit;font-variant:inherit}'
        doc.head.appendChild(style)
      },
    })
    const k = canvas.width / sheet.offsetWidth // canvas px per CSS px
    const mm = W / sheet.offsetWidth           // mm per CSS px

    // Where a page may end: the bottom of a block or a table row — never just
    // under a heading, which would leave it alone at the foot of a page.
    // Measured after drawing: html2canvas scrolls the frame while it works.
    const top0 = sheet.getBoundingClientRect().top
    const cuts = Array.from(new Set(
      Array.from(sheet.querySelectorAll<HTMLElement>(':scope > *, tr, section, .party, .vx-night'))
        .filter((el) => !/^H[1-6]$/.test(el.tagName))
        .map((el) => Math.round(el.getBoundingClientRect().bottom - top0)),
    )).sort((a, b) => a - b)
    const total = Math.min(sheet.offsetHeight, cuts.length ? cuts[cuts.length - 1] + 4 : sheet.offsetHeight)

    for (let start = 0, n = 0; start < total - 1; n += 1) {
      const offset = n === 0 ? 0 : CONT_TOP
      let end = start + (H - offset - (n === 0 ? 0 : 8)) / mm
      if (end >= total) end = total
      else {
        const fits = cuts.filter((c) => c > start + 40 && c <= end)
        if (fits.length) end = fits[fits.length - 1]
      }
      const slice = document.createElement('canvas')
      slice.width = canvas.width
      slice.height = Math.max(1, Math.round((end - start) * k))
      slice.getContext('2d')!.drawImage(canvas, 0, Math.round(start * k), canvas.width, slice.height, 0, 0, canvas.width, slice.height)
      if (!first) pdf.addPage()
      first = false
      pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', 0, offset, W, (end - start) * mm)
      start = end
    }
  }
  pdf.save(filename)
}

/**
 * Save a document's HTML as a PDF without showing it: it is laid out in a
 * hidden A4-wide frame (sandboxed — no script runs), drawn, and removed.
 */
export async function htmlToPdfDownload(html: string, filename: string): Promise<void> {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.setAttribute('aria-hidden', 'true')
  // On screen size-wise (so it lays out like A4) but out of sight.
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '840px', height: '1200px', border: '0' })
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The document took too long to lay out.')), 20_000)
      frame.onload = () => { clearTimeout(timer); resolve() }
      frame.srcdoc = stripDocumentChrome(html)
      document.body.appendChild(frame)
    })
    await frameToPdf(frame, filename)
  } finally {
    frame.remove()
  }
}

export interface PagedPdfOptions {
  /** A4 landscape (297 × 210 mm) instead of portrait. */
  landscape?: boolean
  /** Left side of the footer line; "Page n of N" is always drawn on the right. */
  footer?: string
  /** CSS selector of the main element; defaults to `.sheet, .page`, then <body>. */
  sheetSelector?: string
}

/**
 * Long table documents (the Daily Update sheet) → PDF in the browser.
 *
 * `frameToPdf` paints the whole document onto ONE canvas, which the browser
 * refuses past ~32k px — a few hundred table rows. This version decides the
 * page breaks from the layout first, then paints the document in bounded
 * chunks of whole pages. It also repeats the table header on every continued
 * page and stamps a footer with page numbers, like Chromium's print does.
 *
 * ⚠️ AN IMAGE OF THE PAGE, NOT TEXT. Client-only.
 */
export async function htmlToPagedPdfDownload(html: string, filename: string, opts: PagedPdfOptions = {}): Promise<void> {
  const landscape = !!opts.landscape
  const W = landscape ? 297 : 210
  const H = landscape ? 210 : 297
  const frameW = Math.round((W / 25.4) * 96) // the page width in CSS px at 96 dpi

  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, { position: 'fixed', left: '-20000px', top: '0', width: `${frameW}px`, height: '1200px', border: '0' })
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The document took too long to lay out.')), 30_000)
      frame.onload = () => { clearTimeout(timer); resolve() }
      frame.srcdoc = stripDocumentChrome(html)
      document.body.appendChild(frame)
    })
    const page = frame.contentDocument
    if (!page?.body) throw new Error('The document is not ready yet.')
    page.querySelectorAll<HTMLElement>(`${CHROME_SELECTOR}, .print-bar`).forEach((el) => { el.style.display = 'none' })
    // White page behind the sheet, as on paper.
    page.body.style.background = '#ffffff'
    await waitForImages(page)

    const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')])
    const sheet = page.querySelector<HTMLElement>(opts.sheetSelector ?? SHEET_SELECTOR) ?? page.body

    const table = sheet.querySelector('table')
    const thead = table?.querySelector('thead') ?? null

    // Freeze the column widths as laid out, so hiding rows while painting (see
    // `paint`) cannot re-flow the table and every page lines up with the header.
    if (table) {
      const cells = Array.from(table.rows[0]?.cells ?? [])
      if (cells.length && cells.every((c) => c.colSpan === 1)) {
        const colgroup = page.createElement('colgroup')
        for (const c of cells) {
          const col = page.createElement('col')
          col.style.width = `${c.getBoundingClientRect().width}px`
          colgroup.appendChild(col)
        }
        table.insertBefore(colgroup, table.firstChild)
        table.style.tableLayout = 'fixed'
      }
    }

    // ── Layout, in CSS px relative to the sheet's top ──────────────────────
    const top0 = sheet.getBoundingClientRect().top
    const rel = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { top: r.top - top0, bottom: r.bottom - top0 }
    }
    const total = Math.ceil(sheet.scrollHeight)
    const mm = W / sheet.offsetWidth // mm per CSS px
    const tableBox = table ? rel(table) : null
    const headBox = thead ? rel(thead) : null
    const headH = headBox ? headBox.bottom - headBox.top : 0

    // A page may end under a block or a body row — never under a heading or a
    // section band, which would leave it alone at the foot of the page.
    const cuts = Array.from(new Set(
      Array.from(sheet.querySelectorAll<HTMLElement>(':scope > *, tbody tr, section'))
        .filter((el) => !/^H[1-6]$/.test(el.tagName) && !el.classList.contains('band'))
        .map((el) => Math.round(rel(el).bottom)),
    )).sort((a, b) => a - b)

    const TOP_MM = 6
    const FOOT_MM = 10
    const usable = (H - TOP_MM - FOOT_MM) / mm // CSS px of content per page
    const insideTable = (y: number) => !!(tableBox && headBox && y >= headBox.bottom - 1 && y < tableBox.bottom - 1)

    const pages: Array<{ start: number; end: number; header: boolean }> = []
    for (let start = 0; start < total - 1;) {
      const header = pages.length > 0 && insideTable(start) && headH > 0
      let end = start + usable - (header ? headH : 0)
      if (end >= total) end = total
      else {
        const fits = cuts.filter((c) => c > start + 40 && c <= end)
        if (fits.length) end = fits[fits.length - 1]
      }
      pages.push({ start, end, header })
      start = end
    }

    // ── Paint ──────────────────────────────────────────────────────────────
    const SCALE = 2
    const JPEG_Q = 0.85
    const MAX_CHUNK = 5000 // CSS px per paint — far inside every browser's canvas limit

    // The stacked blocks a paint can switch off: the sheet's own blocks, plus
    // the table's header and body rows. Boxes measured once, before any hiding.
    const blocks = [
      ...Array.from(sheet.children).filter((el) => el !== table),
      ...(thead ? [thead] : []),
      ...(table ? Array.from(table.querySelectorAll(':scope > tbody > tr, :scope > tfoot')) : []),
    ].map((el) => ({ el: el as HTMLElement, ...rel(el) }))

    const raster = (y: number, height: number) => {
      // The canvas belongs to the document's frame so it draws with the frame's fonts.
      const own = page.createElement('canvas')
      own.width = Math.ceil(sheet.offsetWidth * SCALE)
      own.height = Math.max(1, Math.ceil(height * SCALE))
      return html2canvas(sheet, {
        scale: SCALE, useCORS: true, backgroundColor: '#ffffff', logging: false, canvas: own,
        y, height, width: sheet.offsetWidth,
        windowWidth: page.documentElement.clientWidth,
        windowHeight: page.documentElement.scrollHeight,
        onclone: (doc: Document) => {
          const style = doc.createElement('style')
          style.textContent = 'table{font-size:inherit;font-weight:inherit;font-style:inherit;font-variant:inherit}'
          doc.head.appendChild(style)
        },
      })
    }

    /**
     * Paint the band [a, b) of the sheet. html2canvas reads every element of
     * the document on each call, which on a 300-row sheet costs ~15 s a paint —
     * so everything outside the band is switched off first, leaving only the
     * band's own rows to read. If that would not reproduce the band exactly
     * (a block straddling its edge), paint with everything on and crop.
     */
    const paint = async (a: number, b: number) => {
      const off = blocks.filter((k) => k.bottom <= a + 0.5 || k.top >= b - 0.5)
      const saved = off.map((k) => k.el.style.display)
      off.forEach((k) => { k.el.style.display = 'none' })
      try {
        if (Math.abs(sheet.scrollHeight - (b - a)) <= 1.5) return await raster(0, b - a)
      } finally {
        off.forEach((k, i) => { k.el.style.display = saved[i] })
      }
      return raster(a, b - a)
    }

    const headerImg = headBox && headH > 0
      ? (await paint(headBox.top, headBox.bottom)).toDataURL('image/jpeg', JPEG_Q)
      : null

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: landscape ? 'landscape' : 'portrait', compress: true })
    const n = pages.length

    for (let i = 0; i < n;) {
      // Whole pages, as many as fit in one bounded paint.
      let j = i
      while (j + 1 < n && pages[j + 1].end - pages[i].start <= MAX_CHUNK) j += 1
      const chunkTop = pages[i].start
      const chunk = await paint(chunkTop, pages[j].end)

      for (let p = i; p <= j; p += 1) {
        const { start, end, header } = pages[p]
        const slice = document.createElement('canvas')
        slice.width = chunk.width
        slice.height = Math.max(1, Math.round((end - start) * SCALE))
        slice.getContext('2d')!.drawImage(
          chunk, 0, Math.round((start - chunkTop) * SCALE), chunk.width, slice.height, 0, 0, chunk.width, slice.height,
        )
        if (p > 0) pdf.addPage()
        let y = TOP_MM
        if (header && headerImg) {
          pdf.addImage(headerImg, 'JPEG', 0, y, W, headH * mm)
          y += headH * mm
        }
        pdf.addImage(slice.toDataURL('image/jpeg', JPEG_Q), 'JPEG', 0, y, W, (end - start) * mm)

        pdf.setFontSize(7)
        pdf.setTextColor(148, 163, 184)
        if (opts.footer) pdf.text(opts.footer, 8, H - 5)
        pdf.text(`Page ${p + 1} of ${n}`, W - 8, H - 5, { align: 'right' })
      }
      i = j + 1
    }
    pdf.save(filename)
  } finally {
    frame.remove()
  }
}

/** Photos are inlined by Flow, but a web font or a remote logo may still be loading. */
async function waitForImages(page: Document): Promise<void> {
  const pending = Array.from(page.images).filter((img) => !img.complete)
  await Promise.race([
    Promise.all(pending.map((img) => new Promise((r) => { img.onload = r; img.onerror = r }))),
    new Promise((r) => setTimeout(r, 6_000)),
  ])
  await Promise.race([(page as Document & { fonts?: FontFaceSet }).fonts?.ready, new Promise((r) => setTimeout(r, 3_000))])
}
