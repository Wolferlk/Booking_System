'use client'

/**
 * Help Guide — the OPS desk handbook, Part 1.
 *
 * Read-only page: no API calls, no data. Everything comes from
 * `guide-content.json`, the same file the downloadable PDF
 * (`/help/OPS_Guide_Part_1.pdf`) is built from, so the two never drift apart.
 * Screens live in `public/help/*.jpg`.
 */

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  BookOpen, Download, Search, X, ArrowRight, ExternalLink, Lightbulb, AlertTriangle,
  ZoomIn, Sun, HelpCircle, ChevronRight,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import guide from './guide-content.json'

// ─── Types (the JSON is heterogeneous, so it is typed here once) ─────────────

interface Shot { src: string; caption: string; callouts: string[] }
interface Feature { icon: string; name: string; text: string }
interface StatusItem { name: string; text: string }
interface Topic {
  id: string
  title: string
  lead?: string
  steps?: string[]
  features?: Feature[]
  statusList?: StatusItem[]
  shot?: Shot
  shot2?: Shot
  tips?: string[]
  warn?: string[]
  try?: { label: string; href: string }
  qc?: boolean
}
interface Chapter {
  id: string; no: string; title: string; route: string; accent: Accent
  /** Shown instead of `route` when the page needs a booking (e.g. /dashboard/bookings/‹ref›/agenda). */
  routeLabel?: string
  /** Button text when `route` is only the way in, not the page itself. */
  openLabel?: string
  tagline: string; intro: string; topics: Topic[]
  /** Added to the page after the PDF was built — shown with a "not in the PDF yet" badge. */
  webOnly?: boolean
}
interface Guide {
  title: string; part: string; subtitle: string; edition: string; pdf: string
  day: { time: string; title: string; text: string; chapter: string }[]
  chapters: Chapter[]
  glossary: { term: string; def: string }[]
}
type Accent = 'amber' | 'emerald' | 'sky' | 'violet' | 'green' | 'teal' | 'indigo' | 'rose' | 'cyan' | 'fuchsia' | 'orange'

const G = guide as unknown as Guide

const ACCENT: Record<Accent, { grad: string; text: string; soft: string; ring: string; step: string; dot: string; bar: string }> = {
  amber:   { grad: 'from-yellow-400 to-amber-600',  text: 'text-amber-700',   soft: 'bg-amber-50',   ring: 'ring-amber-200',   step: 'bg-amber-500',   dot: 'bg-amber-500', bar: 'border-amber-500' },
  emerald: { grad: 'from-emerald-400 to-emerald-700', text: 'text-emerald-700', soft: 'bg-emerald-50', ring: 'ring-emerald-200', step: 'bg-emerald-600', dot: 'bg-emerald-500', bar: 'border-emerald-500' },
  sky:     { grad: 'from-sky-400 to-sky-700',        text: 'text-sky-700',     soft: 'bg-sky-50',     ring: 'ring-sky-200',     step: 'bg-sky-600',     dot: 'bg-sky-500', bar: 'border-sky-500' },
  violet:  { grad: 'from-violet-400 to-violet-700',  text: 'text-violet-700',  soft: 'bg-violet-50',  ring: 'ring-violet-200',  step: 'bg-violet-600',  dot: 'bg-violet-500', bar: 'border-violet-500' },
  green:   { grad: 'from-green-400 to-green-700',    text: 'text-green-700',   soft: 'bg-green-50',   ring: 'ring-green-200',   step: 'bg-green-600',   dot: 'bg-green-500', bar: 'border-green-500' },
  teal:    { grad: 'from-teal-400 to-teal-700',      text: 'text-teal-700',    soft: 'bg-teal-50',    ring: 'ring-teal-200',    step: 'bg-teal-600',    dot: 'bg-teal-500', bar: 'border-teal-500' },
  indigo:  { grad: 'from-indigo-400 to-indigo-700',  text: 'text-indigo-700',  soft: 'bg-indigo-50',  ring: 'ring-indigo-200',  step: 'bg-indigo-600',  dot: 'bg-indigo-500', bar: 'border-indigo-500' },
  rose:    { grad: 'from-rose-400 to-rose-700',      text: 'text-rose-700',    soft: 'bg-rose-50',    ring: 'ring-rose-200',    step: 'bg-rose-600',    dot: 'bg-rose-500', bar: 'border-rose-500' },
  cyan:    { grad: 'from-cyan-400 to-cyan-700',      text: 'text-cyan-700',    soft: 'bg-cyan-50',    ring: 'ring-cyan-200',    step: 'bg-cyan-600',    dot: 'bg-cyan-500', bar: 'border-cyan-500' },
  fuchsia: { grad: 'from-fuchsia-400 to-fuchsia-700', text: 'text-fuchsia-700', soft: 'bg-fuchsia-50', ring: 'ring-fuchsia-200', step: 'bg-fuchsia-600', dot: 'bg-fuchsia-500', bar: 'border-fuchsia-500' },
  orange:  { grad: 'from-orange-400 to-orange-600',  text: 'text-orange-700',  soft: 'bg-orange-50',  ring: 'ring-orange-200',  step: 'bg-orange-500',  dot: 'bg-orange-500', bar: 'border-orange-500' },
}
const ICON: Record<string, string> = {
  'all-bookings': '📄', 'mc-report': '🗓️', 'ops-board': '✅', 'ai-call-bot': '🤖', whatsapp: '💬', 'ai-messages': '📨', 'movement-chart': '🧭',
  'agenda-report': '🕘', complaints: '🚨', 'vn-driver-sync': '🚗', feedbacks: '👍', notes: '🗒️',
}
/** The WhatsApp inbox is a full-screen portal that the sidebar also opens in a new tab. */
const opensNewTab = (href: string) => href.startsWith('/dashboard/whatsapp')

/** `**bold**` → <b>. The only markup the guide text uses. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g)
  return <>{parts.map((p, i) => (i % 2 ? <b key={i} className="font-semibold text-slate-900">{p}</b> : <span key={i}>{p}</span>))}</>
}

function topicText(t: Topic): string {
  return [
    t.title, t.lead, ...(t.steps ?? []), ...(t.tips ?? []), ...(t.warn ?? []),
    ...(t.features ?? []).flatMap(f => [f.name, f.text]),
    ...(t.statusList ?? []).flatMap(s => [s.name, s.text]),
    t.shot?.caption, ...(t.shot?.callouts ?? []), t.shot2?.caption, ...(t.shot2?.callouts ?? []),
  ].filter(Boolean).join(' ').toLowerCase()
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function HelpGuidePage() {
  const [query, setQuery] = useState('')
  const [zoom, setZoom] = useState<Shot | null>(null)
  const [active, setActive] = useState<string>(G.chapters[0].id)

  const q = query.trim().toLowerCase()
  const visible = useMemo(() => G.chapters
    .map(ch => ({ ...ch, topics: q ? ch.topics.filter(t => topicText(t).includes(q) || ch.title.toLowerCase().includes(q)) : ch.topics }))
    .filter(ch => ch.topics.length > 0), [q])
  const hits = visible.reduce((n, ch) => n + ch.topics.length, 0)

  // Highlight the chapter being read in the side index.
  useEffect(() => {
    const els = G.chapters.map(c => document.getElementById(`ch-${c.id}`)).filter(Boolean) as HTMLElement[]
    const io = new IntersectionObserver(entries => {
      const top = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (top) setActive(top.target.id.replace(/^ch-/, ''))
    }, { rootMargin: '-20% 0px -70% 0px' })
    els.forEach(el => io.observe(el))
    return () => io.disconnect()
  }, [visible])

  useEffect(() => {
    if (!zoom) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoom])

  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="min-h-screen bg-slate-50">
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <div className="relative overflow-hidden bg-[#0b1023] text-white">
        <div className="pointer-events-none absolute inset-0 opacity-60"
          style={{ background: 'radial-gradient(900px 500px at 90% -20%, #3730a3 0%, transparent 60%), radial-gradient(700px 400px at -10% 120%, #713f12 0%, transparent 55%)' }} />
        <div className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,.08) 1px, transparent 1px)', backgroundSize: '22px 22px' }} />
        <div className="relative px-6 lg:px-10 pt-9 pb-8">
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-indigo-300">
            <BookOpen className="w-4 h-4" /> Help Guide <span className="text-slate-500">·</span> {G.edition}
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
            <h1 className="text-4xl lg:text-5xl font-black tracking-tight">{G.title}</h1>
            <span className="text-4xl lg:text-5xl font-black tracking-tight bg-gradient-to-b from-yellow-200 via-yellow-400 to-amber-600 bg-clip-text text-transparent">
              {G.part}
            </span>
          </div>
          <p className="mt-3 max-w-2xl text-sm lg:text-base text-slate-300">{G.subtitle}. Step-by-step, with screens.</p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-[420px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search the guide — e.g. leisure day, B2C, QC1, recording…"
                className="w-full rounded-xl border border-white/10 bg-white/10 py-2.5 pl-10 pr-9 text-sm text-white placeholder:text-slate-400 outline-none focus:border-yellow-400/60 focus:bg-white/15"
              />
              {query && (
                <button onClick={() => setQuery('')} aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <a href={G.pdf} download
              className="inline-flex items-center gap-2 rounded-xl bg-yellow-400 px-4 py-2.5 text-sm font-bold text-slate-900 shadow-lg shadow-yellow-500/20 hover:bg-yellow-300">
              <Download className="w-4 h-4" /> Download PDF guide
            </a>
            {q && <span className="text-xs text-slate-400">{hits} topic{hits === 1 ? '' : 's'} match “{query}”</span>}
          </div>

          {/* Chapter cards */}
          <div className="mt-7 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
            {G.chapters.map(ch => (
              <button key={ch.id} onClick={() => go(`ch-${ch.id}`)}
                className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[.06] p-3 text-left hover:bg-white/[.12] transition-colors">
                <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-sm font-black', ACCENT[ch.accent].grad)}>
                  {ch.no}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{ICON[ch.id]} {ch.title}</span>
                  <span className="block text-[11px] text-slate-400">{ch.topics.length} topics{ch.webOnly && <span className="ml-1.5 rounded bg-yellow-400/90 px-1 text-[9px] font-bold uppercase text-slate-900">New</span>}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="px-6 lg:px-10 py-8 lg:grid lg:grid-cols-[220px_1fr] lg:gap-10">
        {/* ── Side index ───────────────────────────────────────────────── */}
        <aside className="hidden lg:block">
          <nav className="sticky top-6 space-y-1">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">In this guide</p>
            {G.chapters.map(ch => (
              <div key={ch.id}>
                <button onClick={() => go(`ch-${ch.id}`)}
                  className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors',
                    active === ch.id ? 'bg-white font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-800')}>
                  <span className={cn('h-2 w-2 rounded-full', ACCENT[ch.accent].dot)} />
                  {ch.title}
                </button>
                {active === ch.id && (
                  <div className="ml-4 mt-1 mb-2 space-y-0.5 border-l border-slate-200 pl-3">
                    {ch.topics.map((t, i) => (
                      <button key={t.id} onClick={() => go(`${ch.id}-${t.id}`)}
                        className="block w-full text-left text-[11.5px] leading-snug text-slate-500 hover:text-slate-900 py-0.5">
                        {ch.no}.{i + 1} {t.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div className="pt-3 space-y-1">
              <button onClick={() => go('cheat-sheet')} className="block px-2.5 py-1 text-sm text-slate-500 hover:text-slate-800">“Where do I find…?”</button>
              <button onClick={() => go('glossary')} className="block px-2.5 py-1 text-sm text-slate-500 hover:text-slate-800">Glossary</button>
            </div>
          </nav>
        </aside>

        <main className="min-w-0 max-w-5xl space-y-12">
          {/* ── A day on the desk ──────────────────────────────────────── */}
          {!q && (
            <section className="rounded-3xl bg-slate-900 p-5 lg:p-6 text-white">
              <h2 className="flex items-center gap-2 text-lg font-bold"><Sun className="w-5 h-5 text-yellow-400" /> A day on the desk</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-4 xl:grid-cols-8">
                {G.day.map(d => {
                  const ch = G.chapters.find(c => c.id === d.chapter)
                  const a = ACCENT[ch?.accent ?? 'amber']
                  return (
                    <button key={d.time + d.title} onClick={() => go(`ch-${d.chapter}`)}
                      className="flex flex-col gap-2 text-left group">
                      <span className="text-sm font-extrabold text-yellow-300">{d.time}</span>
                      <span className={cn('h-1 rounded-full', a.dot)} />
                      <span className="flex-1 rounded-xl border border-white/10 bg-white/5 p-3 group-hover:bg-white/10 transition-colors">
                        <span className="block text-sm font-semibold">{d.title}</span>
                        <span className="mt-1 block text-xs text-slate-300">{d.text}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              <p className="mt-4 flex items-center gap-2 text-xs text-slate-400">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-[10px] font-bold text-white">1</span>
                Red numbers on a screen match the numbered list under it. Click any screen to enlarge it.
              </p>
            </section>
          )}

          {visible.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <HelpCircle className="mx-auto w-8 h-8 text-slate-300" />
              <p className="mt-2 text-sm text-slate-500">Nothing in the guide matches “{query}”.</p>
            </div>
          )}

          {/* ── Chapters ───────────────────────────────────────────────── */}
          {visible.map(ch => {
            const a = ACCENT[ch.accent]
            const full = G.chapters.find(c => c.id === ch.id)!
            return (
              <section key={ch.id} id={`ch-${ch.id}`} className="scroll-mt-6 space-y-6">
                <div className={cn('relative overflow-hidden rounded-3xl bg-gradient-to-br p-6 lg:p-7 text-white', a.grad)}>
                  <span className="pointer-events-none absolute -bottom-10 right-2 text-[150px] font-black leading-none opacity-[.15] tracking-tighter">{ch.no}</span>
                  <div className="relative flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/25 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em]">Chapter {ch.no}</span>
                    <code className="rounded-lg bg-black/15 px-2.5 py-1 text-[11px]">{ch.routeLabel ?? ch.route}</code>
                    {ch.webOnly && (
                      <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-slate-800">New · on this page only, not in the PDF yet</span>
                    )}
                  </div>
                  <h2 className="relative mt-5 text-3xl font-black tracking-tight">{ICON[ch.id]} {ch.title}</h2>
                  <p className="relative mt-1 max-w-2xl text-sm lg:text-base text-white/90">{ch.tagline}</p>
                  <div className="relative mt-5">
                    <PageLink href={ch.route} className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-sm font-bold text-slate-900 shadow hover:bg-white/90">
                      {ch.openLabel ?? `Open ${ch.title}`} <ArrowRight className="w-4 h-4" />
                    </PageLink>
                  </div>
                </div>
                {!q && (
                  <p className="max-w-3xl text-[15px] leading-relaxed text-slate-600"><Rich text={full.intro} /></p>
                )}
                {ch.topics.map(t => {
                  const idx = full.topics.findIndex(x => x.id === t.id)
                  return <TopicCard key={t.id} ch={ch} t={t} idx={idx} onZoom={setZoom} />
                })}
              </section>
            )
          })}

          {/* ── Cheat sheet + glossary ─────────────────────────────────── */}
          {!q && (
            <>
              <section id="cheat-sheet" className="scroll-mt-6 rounded-3xl border border-slate-200 bg-white p-6">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Cheat sheet</p>
                <h2 className="mt-1 text-2xl font-black tracking-tight">“Where do I find…?”</h2>
                <div className="mt-4 divide-y divide-dashed divide-slate-200">
                  {CHEATS.map(([question, answer, href, accent]) => (
                    <div key={question} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span className="text-sm font-medium text-slate-800">{question}</span>
                      <PageLink href={href}
                        className={cn('inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ring-1 hover:opacity-80', ACCENT[accent].soft, ACCENT[accent].text, ACCENT[accent].ring)}>
                        {answer} <ChevronRight className="w-3 h-3" />
                      </PageLink>
                    </div>
                  ))}
                </div>
              </section>

              <section id="glossary" className="scroll-mt-6">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Glossary</p>
                <h2 className="mt-1 text-2xl font-black tracking-tight">Words you will see</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {G.glossary.map(g => (
                    <div key={g.term} className="rounded-2xl border border-slate-200 bg-white p-4">
                      <p className="text-sm font-bold text-slate-900">{g.term}</p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">{g.def}</p>
                    </div>
                  ))}
                </div>
              </section>

              <div className="flex flex-wrap items-center gap-4 rounded-3xl bg-gradient-to-r from-slate-900 to-indigo-950 p-6 text-white">
                <BookOpen className="w-8 h-8 text-yellow-400" />
                <div className="flex-1 min-w-[200px]">
                  <p className="font-bold">Part 2 is coming</p>
                  <p className="text-sm text-slate-300">Booking page, tickets and the driver app. Found a wrong step? Tell the OPS system team.</p>
                </div>
                <a href={G.pdf} download className="inline-flex items-center gap-2 rounded-xl bg-yellow-400 px-4 py-2 text-sm font-bold text-slate-900 hover:bg-yellow-300">
                  <Download className="w-4 h-4" /> PDF
                </a>
              </div>
            </>
          )}
        </main>
      </div>

      {/* ── Lightbox ─────────────────────────────────────────────────────── */}
      {zoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm" onClick={() => setZoom(null)}>
          <div className="relative max-h-full w-full max-w-7xl overflow-auto rounded-2xl bg-white p-3" onClick={e => e.stopPropagation()}>
            <button onClick={() => setZoom(null)} aria-label="Close"
              className="absolute right-4 top-4 z-10 rounded-full bg-slate-900/80 p-1.5 text-white hover:bg-slate-900">
              <X className="w-4 h-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/help/${zoom.src}`} alt={zoom.caption} className="w-full rounded-xl" />
            <p className="mt-2 px-1 text-sm font-semibold text-slate-700">{zoom.caption}</p>
            <Callouts items={zoom.callouts} />
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Pieces ──────────────────────────────────────────────────────────────────

const CHEATS: [string, string, string, Accent][] = [
  ['How many bookings were created today? B2B or B2C?', 'All Bookings → Created Today', '/dashboard/bookings?quick=created_today', 'amber'],
  ['Who is in the country right now?', 'All Bookings → On Ground', '/dashboard/bookings?quick=on_ground', 'amber'],
  ['Who arrives tomorrow?', 'All Bookings → Arriving Tomorrow', '/dashboard/bookings?quick=arrivals_tomorrow', 'amber'],
  ['Which arrivals still have no driver?', 'MC Report → Arrivals without a driver', '/dashboard/mc-report?flow=arrivals&driver=needs', 'emerald'],
  ['Which movements still need a driver?', 'MC Report → Everything unallocated', '/dashboard/mc-report?driver=needs', 'emerald'],
  ['Show the leisure days', 'MC Report → Leisure days', '/dashboard/mc-report?flags=leisure', 'emerald'],
  ['Were the daily plans sent? Is QC done?', 'Ops Board', '/dashboard/accounts/reports', 'sky'],
  ['How did today’s AI calls go?', 'AI Call Bot → Calls Overview', '/dashboard/te/ai-call-bot', 'violet'],
  ['Reply to a guest or a driver, listen to a call', 'WhatsApp', '/dashboard/whatsapp', 'green'],
  ['Did yesterday’s WhatsApp reach the guests? Why did one fail?', 'AI Messages', '/dashboard/ai-messages', 'teal'],
  ['Open a booking’s agenda / movement chart', 'All Bookings → Agenda pill', '/dashboard/bookings', 'indigo'],
  ['Why is an airport meeting time empty?', 'Movement Chart → Add flights panel', '/dashboard/bookings', 'indigo'],
  ['Send the chart to the guest with driver details', 'Movement Chart → WhatsApp → With Drivers', '/dashboard/bookings', 'indigo'],
  ['Brief one driver about one movement', 'Movement Chart → row → WhatsApp', '/dashboard/bookings', 'indigo'],
  ['Who edited which agenda — and how much?', 'Agenda Edit Report', '/dashboard/logs/agenda', 'indigo'],
  ['Did any guest complain today? Who is on it?', 'Complaints', '/dashboard/complaints', 'rose'],
  ['Who gets complaint emails / the 06:00 brief?', 'Complaints → ⚙ Settings', '/dashboard/complaints', 'rose'],
  ['Why does a VN movement already have a driver?', 'VN Driver Sync → Log', '/dashboard/checklist-vn/driver-sync', 'cyan'],
  ['Which VN drivers are waiting to be applied?', 'VN Driver Sync → To review', '/dashboard/checklist-vn/driver-sync', 'cyan'],
  ['Everything one guest told us, as a PDF', 'Feedbacks → Booking explorer', '/dashboard/feedbacks', 'fuchsia'],
  ['A feedback report for a list of bookings', 'Feedbacks → Bulk report', '/dashboard/feedbacks', 'fuchsia'],
  ['Leave a reminder for a teammate (or me)', 'Notes — the icon next to the bell', '/dashboard/notes', 'orange'],
]

function PageLink({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  if (opensNewTab(href)) {
    return <a href={href} target="_blank" rel="noreferrer" className={className}>{children}<ExternalLink className="w-3.5 h-3.5" /></a>
  }
  return <Link href={href} className={className}>{children}</Link>
}

function Callouts({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <ol className="mt-3 grid gap-x-6 gap-y-1.5 px-1 sm:grid-cols-2">
      {items.map((c, i) => (
        <li key={i} className="flex items-start gap-2 text-[13px] text-slate-600">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-600 text-[10px] font-bold text-white">{i + 1}</span>
          <span><Rich text={c} /></span>
        </li>
      ))}
    </ol>
  )
}

function Figure({ shot, onZoom }: { shot: Shot; onZoom: (s: Shot) => void }) {
  return (
    <figure className="mt-5">
      <button type="button" onClick={() => onZoom(shot)}
        className="group relative block w-full overflow-hidden rounded-2xl ring-1 ring-slate-200 hover:ring-slate-300">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/help/${shot.src}`} alt={shot.caption} loading="lazy" className="w-full transition-transform duration-300 group-hover:scale-[1.01]" />
        <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-2.5 py-1 text-[11px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
          <ZoomIn className="w-3.5 h-3.5" /> Enlarge
        </span>
      </button>
      <figcaption className="mt-2 text-xs font-medium text-slate-500">{shot.caption}</figcaption>
      <Callouts items={shot.callouts} />
    </figure>
  )
}

function TopicCard({ ch, t, idx, onZoom }: { ch: Chapter; t: Topic; idx: number; onZoom: (s: Shot) => void }) {
  const a = ACCENT[ch.accent]
  return (
    <article id={`${ch.id}-${t.id}`} className="scroll-mt-6 rounded-3xl border border-slate-200 bg-white p-5 lg:p-7 shadow-sm">
      <div className="flex items-start gap-3">
        <span className={cn('mt-0.5 shrink-0 rounded-lg px-2 py-0.5 text-xs font-black ring-1', a.soft, a.text, a.ring)}>{ch.no}.{idx + 1}</span>
        <h3 className="text-lg lg:text-xl font-bold tracking-tight text-slate-900">{t.title}</h3>
      </div>
      {t.lead && <p className="mt-2 text-sm text-slate-500"><Rich text={t.lead} /></p>}

      {t.steps && (
        <ol className="mt-4 space-y-2.5">
          {t.steps.map((s, i) => (
            <li key={i} className="flex gap-3 text-sm leading-relaxed text-slate-700">
              <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white', a.step)}>{i + 1}</span>
              <span className="pt-0.5"><Rich text={s} /></span>
            </li>
          ))}
        </ol>
      )}

      {t.statusList && (
        <div className="mt-4 space-y-2.5">
          {t.statusList.map(s => (
            <div key={s.name} className={cn('rounded-r-xl border-l-4 bg-slate-50 px-4 py-3', a.bar)}>
              <p className={cn('text-sm font-bold', a.text)}>{s.name}</p>
              <p className="mt-0.5 text-sm text-slate-600"><Rich text={s.text} /></p>
            </div>
          ))}
        </div>
      )}

      {t.features && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {t.features.map(f => (
            <div key={f.name} className="flex gap-3 rounded-2xl border border-slate-200 p-3.5 hover:border-slate-300 hover:shadow-sm transition">
              <span className="text-2xl leading-none">{f.icon}</span>
              <div>
                <p className="text-sm font-bold text-slate-900">{f.name}</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-slate-500"><Rich text={f.text} /></p>
              </div>
            </div>
          ))}
        </div>
      )}

      {t.shot && <Figure shot={t.shot} onZoom={onZoom} />}
      {t.shot2 && <Figure shot={t.shot2} onZoom={onZoom} />}

      {(t.tips?.length || t.warn?.length) ? (
        <div className="mt-5 space-y-2">
          {t.tips?.map((x, i) => (
            <div key={`t${i}`} className="flex gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <Lightbulb className="mt-0.5 w-4 h-4 shrink-0 text-amber-500" /><span><Rich text={x} /></span>
            </div>
          ))}
          {t.warn?.map((x, i) => (
            <div key={`w${i}`} className="flex gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
              <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0 text-rose-500" /><span><Rich text={x} /></span>
            </div>
          ))}
        </div>
      ) : null}

      {t.try && (
        <div className="mt-5">
          <PageLink href={t.try.href}
            className={cn('inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold text-white shadow-sm hover:opacity-90', a.step)}>
            Try it: {t.try.label} <ArrowRight className="w-4 h-4" />
          </PageLink>
        </div>
      )}
    </article>
  )
}
