'use client'

/**
 * The Festive Theme's pieces that live inside the OPS chrome. Each renders
 * nothing unless the theme is on (useFestive().on), so dropping them into the
 * sidebar and the header costs nothing the rest of the year.
 *
 *  • <FestiveRail/>   — inside the sidebar <aside>, UNDER its links (z -1):
 *                       aurora glow, falling snow, stars, a moonlit pine
 *                       forest with a lit cabin along the foot.
 *  • <FestiveHat/>    — the Santa hat on the sidebar logo.
 *  • <FestiveLights/> — fairy lights hanging from the bottom edge of every page
 *                       header, twinkling in a slow chase.
 *  • <FestiveChip/>   — the header chip: countdown + Let it snow / Call Santa /
 *                       Hide for me.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { Eye, EyeOff, Gift, Settings2, Snowflake, Sparkles, Volume2, VolumeX, Wind } from 'lucide-react'
import { SNOW_DENSITY, festiveCountdown } from '@/lib/festive-theme'
import { useFestive } from './festive-provider'
import Snowfall from './snowfall'
import { NewYearChip, NewYearHat, NewYearLights, NewYearRail } from './new-year/new-year'
import { santaSoundCheck } from './santa-sound'

/* ── sidebar ─────────────────────────────────────────────────────────────── */

/** Deterministic pseudo-random so the forest is the same on every render. */
function seeded(n: number) {
  const x = Math.sin(n * 9301 + 49297) * 233280
  return x - Math.floor(x)
}

/** A three-tier pine as polygons: [tier, snowcap] pairs. */
function pine(x: number, base: number, h: number) {
  const w = h * 0.52
  const tiers: { body: string; cap: string }[] = []
  for (let i = 0; i < 3; i += 1) {
    const top = base - h + i * h * 0.26
    const bottom = base - h * 0.1 - (2 - i) * h * 0.2
    const half = (w / 2) * (0.62 + i * 0.19)
    tiers.push({
      body: `${x},${top} ${x + half},${bottom} ${x - half},${bottom}`,
      cap: `${x},${top} ${x + half * 0.3},${top + (bottom - top) * 0.3} ${x + half * 0.06},${top + (bottom - top) * 0.25} ${x - half * 0.14},${top + (bottom - top) * 0.33} ${x - half * 0.3},${top + (bottom - top) * 0.3}`,
    })
  }
  return { trunk: `${x - h * 0.035},${base - h * 0.12} ${x + h * 0.035},${base - h * 0.12} ${x + h * 0.035},${base} ${x - h * 0.035},${base}`, tiers }
}

function Forest() {
  const back = useMemo(() => Array.from({ length: 9 }, (_, i) => pine(i * 31 + seeded(i) * 14, 124, 46 + seeded(i + 20) * 26)), [])
  const front = useMemo(() => Array.from({ length: 6 }, (_, i) => pine(i * 50 + 12 + seeded(i + 40) * 18, 134, 58 + seeded(i + 60) * 30)), [])
  return (
    <svg className="ops-xmas-forest" viewBox="0 0 260 140" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <radialGradient id="ops-xmas-window" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff3c4" />
          <stop offset="60%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* far hill */}
      <path d="M0 112 Q60 92 130 104 T260 98 V140 H0Z" className="ops-xmas-hill" />
      {back.map((t, i) => (
        <g key={`b${i}`} className="ops-xmas-pine ops-xmas-pine--back">
          <polygon points={t.trunk} className="ops-xmas-trunk" />
          {t.tiers.map((tier, j) => <polygon key={j} points={tier.body} />)}
          {t.tiers.map((tier, j) => <polygon key={`c${j}`} points={tier.cap} className="ops-xmas-cap" />)}
        </g>
      ))}
      {/* the cabin, its window lit */}
      <g className="ops-xmas-cabin">
        <polygon points="176,122 176,108 190,98 204,108 204,122" />
        <polygon points="173,109 190,95 207,109 204,110 190,99 176,110" className="ops-xmas-cap" />
        <rect x="185" y="110" width="9" height="8" rx="1" className="ops-xmas-window" />
        <circle cx="189.5" cy="114" r="15" fill="url(#ops-xmas-window)" className="ops-xmas-windowglow" />
        <rect x="197" y="96" width="3.5" height="8" />
      </g>
      {front.map((t, i) => (
        <g key={`f${i}`} className="ops-xmas-pine ops-xmas-pine--front">
          <polygon points={t.trunk} className="ops-xmas-trunk" />
          {t.tiers.map((tier, j) => <polygon key={j} points={tier.body} />)}
          {t.tiers.map((tier, j) => <polygon key={`c${j}`} points={tier.cap} className="ops-xmas-cap" />)}
        </g>
      ))}
      {/* snowy ground */}
      <path d="M0 128 Q40 120 90 126 T180 124 T260 127 V140 H0Z" className="ops-xmas-ground" />
    </svg>
  )
}

const STARS = Array.from({ length: 16 }, (_, i) => ({
  left: `${6 + seeded(i + 100) * 88}%`,
  top: `${4 + seeded(i + 200) * 52}%`,
  size: 1.5 + seeded(i + 300) * 2,
  delay: `${-seeded(i + 400) * 6}s`,
}))

export function FestiveRail() {
  const { on, newYearOn, theme, flurry } = useFestive()
  if (newYearOn) return <NewYearRail />
  if (!on) return null
  const snow = theme.snow !== 'off' ? SNOW_DENSITY[theme.snow] : null
  return (
    <div aria-hidden="true" className="ops-xmas-rail">
      <span className="ops-xmas-aurora ops-xmas-aurora--a" />
      <span className="ops-xmas-aurora ops-xmas-aurora--b" />
      <span className="ops-xmas-aurora ops-xmas-aurora--c" />
      <span className="ops-xmas-moon" />
      {STARS.map((s, i) => (
        <span key={i} className="ops-xmas-star" style={{ left: s.left, top: s.top, width: s.size, height: s.size, animationDelay: s.delay }} />
      ))}
      {snow && <Snowfall tone="dark" density={snow.rail[0]} max={snow.rail[1]} flurry={flurry} />}
      <Forest />
    </div>
  )
}

export function FestiveHat() {
  const { on, newYearOn } = useFestive()
  if (newYearOn) return <NewYearHat />
  if (!on) return null
  // eslint-disable-next-line @next/next/no-img-element -- decorative static art
  return <img src="/seasonal/xmas/santa-hat.webp" alt="" aria-hidden="true" className="ops-xmas-hat" draggable={false} />
}

/** A little filled tree with a star and baubles — reads as Christmas at 14px. */
export function XmasTreeIcon({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 3.6 6.4 10.2h2.7l-4.3 5.3h3.3L4 21h16l-4.1-5.5h3.3l-4.3-5.3h2.7Z" fill="currentColor" />
      <path d="m12 .6.9 1.9 2 .2-1.5 1.3.5 2-1.9-1-1.9 1 .5-2L9.1 2.7l2-.2Z" fill="#fde047" />
      <rect x="10.6" y="21" width="2.8" height="2.4" rx=".5" fill="currentColor" opacity=".8" />
      <circle cx="10" cy="13.2" r="1.05" fill="#fde047" /><circle cx="14.4" cy="17.6" r="1.05" fill="#fde047" />
      <circle cx="13.6" cy="9.3" r=".9" fill="#fff" opacity=".9" /><circle cx="8.6" cy="18.4" r=".9" fill="#fff" opacity=".9" />
    </svg>
  )
}

/* ── header ──────────────────────────────────────────────────────────────── */

const PERIOD = 54 // px between bulbs

/** Fairy lights strung under the header's bottom edge. Its parent is positioned. */
export function FestiveLights() {
  const { on, newYearOn, theme } = useFestive()
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.getBoundingClientRect().width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [on, theme.lights])

  if (newYearOn && theme.lights) return <NewYearLights />
  if (!on || !theme.lights) return null
  const n = Math.max(0, Math.ceil(width / PERIOD) + 1)
  const wire = Array.from({ length: n }, (_, i) => `M${i * PERIOD} 0 Q${i * PERIOD + PERIOD / 2} 13 ${(i + 1) * PERIOD} 0`).join(' ')

  return (
    <div ref={ref} aria-hidden="true" className="ops-xmas-lights">
      <svg className="ops-xmas-wire" width={n * PERIOD} height="16" viewBox={`0 0 ${n * PERIOD} 16`}>
        <path d={wire} />
      </svg>
      {Array.from({ length: n }, (_, i) => (
        <span
          key={i}
          className={`ops-xmas-bulb ops-xmas-bulb--${i % 4}`}
          style={{
            left: i * PERIOD + PERIOD / 2,
            transform: `translateX(-50%) rotate(${(seeded(i) - 0.5) * 18}deg)`,
            animationDelay: `${(i % 12) * 0.18}s`,
          }}
        />
      ))}
    </div>
  )
}

/** Header chip. Shown while the admin switch is on — even when hidden for me, so it can be turned back. */
export function FestiveChip() {
  const f = useFestive()
  const { data: session } = useSession()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const iv = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(iv)
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  if (f.newYear) return <NewYearChip />
  if (!f.active) return null
  const cd = festiveCountdown(now)
  const isAdmin = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session?.user?.role ?? '')
  const showText = f.on && f.theme.countdown

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        title={f.on ? cd.label : 'Festive theme hidden for you — click to show'}
        aria-expanded={open}
        className={f.on ? 'ops-xmas-chip' : 'ops-xmas-chip ops-xmas-chip--muted'}
      >
        <span className="ops-xmas-chip__icon">
          {cd.today ? <Gift className="h-3.5 w-3.5" /> : <XmasTreeIcon />}
        </span>
        {showText && <span className="hidden xl:inline">{cd.label}</span>}
      </button>

      {open && (
        <div className="ops-xmas-pop" role="dialog" aria-label="Festive theme">
          <div className="ops-xmas-pop__head">
            <span className="ops-xmas-pop__glow" aria-hidden="true" />
            <p className="ops-xmas-pop__title">{cd.label}</p>
            <p className="ops-xmas-pop__sub">{cd.sub}</p>
          </div>
          <div className="p-1.5">
            {f.on && (
              <>
                <button type="button" className="ops-xmas-pop__item" onClick={() => { f.letItSnow(); setOpen(false) }}>
                  <Wind className="h-4 w-4 text-sky-500" />
                  <span><b>Let it snow</b><small>A quick flurry across the screen</small></span>
                </button>
                {f.theme.santa && (
                  <button type="button" className="ops-xmas-pop__item" onClick={() => { f.callSanta(); setOpen(false) }}>
                    <Sparkles className="h-4 w-4 text-amber-500" />
                    <span><b>Call Santa</b><small>Send the sleigh across now</small></span>
                  </button>
                )}
                {f.theme.santa && f.theme.santaSound && (
                  <button
                    type="button"
                    className="ops-xmas-pop__item"
                    onClick={() => { const next = !f.sound; f.setSound(next); if (next) santaSoundCheck() }}
                  >
                    {f.sound ? <VolumeX className="h-4 w-4 text-slate-500" /> : <Volume2 className="h-4 w-4 text-rose-500" />}
                    <span>
                      <b>{f.sound ? 'Mute Santa' : 'Santa sound on'}</b>
                      <small>{f.sound ? 'Stereo bells follow the sleigh — only on this browser' : 'Bells ring left → right with the sleigh'}</small>
                    </span>
                  </button>
                )}
              </>
            )}
            <button type="button" className="ops-xmas-pop__item" onClick={() => { f.setMuted(!f.muted); setOpen(false) }}>
              {f.muted ? <Eye className="h-4 w-4 text-emerald-600" /> : <EyeOff className="h-4 w-4 text-slate-500" />}
              <span>
                <b>{f.muted ? 'Show decorations' : 'Hide for me'}</b>
                <small>{f.muted ? 'Bring the snow and lights back' : 'Only on this browser — others keep it'}</small>
              </span>
            </button>
            {isAdmin && (
              <Link href="/dashboard/admin/config#setting-festive-theme" className="ops-xmas-pop__item" onClick={() => setOpen(false)}>
                <Settings2 className="h-4 w-4 text-slate-500" />
                <span><b>Festive settings</b><small>Scene, snow, lights, Santa — for everyone</small></span>
              </Link>
            )}
          </div>
          <p className="ops-xmas-pop__foot"><Snowflake className="h-3 w-3" /> Season&rsquo;s greetings from the Aahaas team</p>
        </div>
      )}
    </div>
  )
}
