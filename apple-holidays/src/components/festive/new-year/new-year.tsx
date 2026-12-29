'use client'

/**
 * The New Year look's pieces for the OPS shell. festive-decor.tsx hands over to
 * them while the New Year is on, so the sidebar and header need no change. The
 * moving parts are in ny-core.ts, shared with the ERP.
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { Eye, EyeOff, PartyPopper, PlaneTakeoff, Settings2, Sparkles } from 'lucide-react'
import { nyChip, nyLeft, nyNow, nyPhase } from '@/lib/new-year'
import { useFestive } from '../festive-provider'
import { HAT_SVG, WISHES, mountLights, mountRail, mountShow, mountSky, type Show, type Sky } from './ny-core'

/** An empty element the core fills, and empties again on the way out. */
function Host({ className, mount }: { className: string; mount: (el: HTMLElement) => () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => (ref.current ? mount(ref.current) : undefined), [mount])
  return <div ref={ref} aria-hidden="true" className={className} />
}

export const NewYearRail = () => <Host className="ny-rail" mount={mountRail} />
export const NewYearLights = () => <Host className="ny-lights" mount={mountLights} />
export const NewYearHat = () => <span aria-hidden="true" className="ny-hat" dangerouslySetInnerHTML={{ __html: HAT_SVG }} />

/** Confetti behind the page; the plane, the last ten seconds and midnight over it. */
export function NewYearLayers({ confetti, plane, light, fly }: {
  confetti: [number, number] | null
  plane: boolean
  /** counters: each change lights a firework / sends the plane */
  light: number
  fly: number
}) {
  const back = useRef<HTMLDivElement>(null)
  const front = useRef<HTMLDivElement>(null)
  const sky = useRef<Sky | null>(null)
  const show = useRef<Show | null>(null)
  const [density, max] = confetti ?? [0, 0]

  useEffect(() => {
    if (!back.current) return
    const made = mountSky(back.current, max ? { density, max } : null)
    sky.current = made
    return () => made.destroy()
  }, [density, max])
  useEffect(() => {
    if (!front.current) return
    const made = mountShow(front.current, plane)
    show.current = made
    return () => made.destroy()
  }, [plane])

  // Only a press while this is up counts, not the ones Christmas already used.
  const pressed = useRef({ light, fly })
  useEffect(() => {
    if (light !== pressed.current.light) show.current?.celebrate()
    if (fly !== pressed.current.fly) show.current?.fly()
    pressed.current = { light, fly }
  }, [light, fly])

  return (
    <>
      <div ref={back} aria-hidden="true" className="ny-sky" />
      <div ref={front} aria-hidden="true" className="ny-show" />
    </>
  )
}

export function NewYearChip() {
  const f = useFestive()
  const { data: session } = useSession()
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(nyNow)
  const box = useRef<HTMLDivElement>(null)
  const counting = nyPhase(now) === 'countdown'

  useEffect(() => {
    const t = window.setTimeout(() => setNow(nyNow()), counting ? 1005 - (nyNow().getTime() % 1000) : 60_000)
    return () => window.clearTimeout(t)
  }, [now, counting])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  const words = nyChip(now)
  const isAdmin = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session?.user?.role ?? '')
  const act = (run: () => void) => () => { run(); setOpen(false) }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        title={f.newYearOn ? words.title : 'New Year look hidden for you — click to show'}
        aria-expanded={open}
        className={f.newYearOn ? 'ops-xmas-chip' : 'ops-xmas-chip ops-xmas-chip--muted'}
      >
        <span className="ops-xmas-chip__icon"><PartyPopper className="h-3.5 w-3.5" /></span>
        {f.newYearOn && f.theme.countdown && <span className={counting ? 'ny-num' : 'ny-num hidden xl:inline'}>{words.label}</span>}
      </button>

      {open && (
        <div className="ops-xmas-pop" role="dialog" aria-label="New Year">
          <div className="ops-xmas-pop__head">
            <span className="ops-xmas-pop__glow" aria-hidden="true" />
            <p className="ops-xmas-pop__title">{words.title}</p>
            <p className="ops-xmas-pop__sub">{words.sub}</p>
            {counting ? (
              <div className="ny-clock" role="timer">
                {nyLeft(now).map((n, i) => <span key={i}><b>{n}</b><small>{['hours', 'minutes', 'seconds'][i]}</small></span>)}
              </div>
            ) : <p className="ny-wish">{WISHES[(now.getDate() - 1) % WISHES.length]}</p>}
          </div>
          <div className="p-1.5">
            {f.newYearOn && (
              <>
                <button type="button" className="ops-xmas-pop__item" onClick={act(f.letItSnow)}>
                  <Sparkles className="h-4 w-4 text-amber-500" />
                  <span><b>Light the fireworks</b><small>A few rockets, on your screen only</small></span>
                </button>
                {f.theme.santa && (
                  <button type="button" className="ops-xmas-pop__item" onClick={act(f.callSanta)}>
                    <PlaneTakeoff className="h-4 w-4 text-indigo-600" />
                    <span><b>Send the plane</b><small>It tows a New Year banner across</small></span>
                  </button>
                )}
              </>
            )}
            <button type="button" className="ops-xmas-pop__item" onClick={act(() => f.setMuted(!f.muted))}>
              {f.muted ? <Eye className="h-4 w-4 text-emerald-600" /> : <EyeOff className="h-4 w-4 text-slate-500" />}
              <span>
                <b>{f.muted ? 'Show decorations' : 'Hide for me'}</b>
                <small>{f.muted ? 'Bring the New Year look back' : 'Only on this browser — others keep it'}</small>
              </span>
            </button>
            {isAdmin && (
              <Link href="/dashboard/admin/config#setting-festive-theme" className="ops-xmas-pop__item" onClick={() => setOpen(false)}>
                <Settings2 className="h-4 w-4 text-slate-500" />
                <span><b>Festive settings</b><small>Christmas and New Year, for everyone</small></span>
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
