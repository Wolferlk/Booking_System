'use client'

/**
 * Settings → Festive Theme. One switch for everybody's OPS screens (DEFAULT
 * OFF), plus the scene, snow, lights, Santa and countdown. Saved as JSON in
 * `system_settings.ops_festive_theme` through /api/admin/settings; read by
 * every staff screen through /api/festive-theme (lib/festive-theme.ts).
 *
 * Purely visual — nothing here touches bookings, mail, WhatsApp or data.
 */
import { Gift, Snowflake, Sparkles, CalendarRange, Lightbulb, PartyPopper, Volume2 } from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import {
  FESTIVE_SCENES, FESTIVE_THEME_KEY, festiveLook, isFestiveSeason, parseFestiveTheme, resolveScene,
  serialiseFestiveTheme, type FestiveScene, type FestiveSceneChoice, type FestiveSnow, type FestiveTheme,
} from '@/lib/festive-theme'
import { FESTIVE_UPDATE_EVENT } from '@/components/festive/festive-provider'
import { XmasTreeIcon } from '@/components/festive/festive-decor'

interface Props {
  settings: Record<string, string | undefined>
  saving: string | null
  onSave: (key: string, value: string) => Promise<void>
}

const SNOWS: { id: FestiveSnow; label: string }[] = [
  { id: 'off', label: 'None' },
  { id: 'gentle', label: 'Gentle' },
  { id: 'cozy', label: 'Cozy' },
  { id: 'blizzard', label: 'Blizzard' },
]

const PREVIEW: Record<FestiveScene, { rail: string; page: string; bulbs: string[]; chip: string }> = {
  aurora: { rail: 'linear-gradient(178deg,#101b44,#050a1f)', page: 'linear-gradient(180deg,#e3edf9,#f7f9fd)', bulbs: ['#67e8f9', '#c4b5fd', '#fde68a', '#f0f9ff'], chip: 'linear-gradient(120deg,#0ea5e9,#8b5cf6)' },
  pine:   { rail: 'linear-gradient(175deg,#10503b,#06231a)', page: 'linear-gradient(180deg,#fbeef0,#fbf6f4)', bulbs: ['#ef4444', '#fbbf24', '#22c55e', '#f8fafc'], chip: 'linear-gradient(120deg,#c8102e,#d4a64a)' },
  candy:  { rail: 'linear-gradient(176deg,#5c0b1f,#24040c)', page: 'repeating-linear-gradient(135deg,#fff3ea 0 8px,#fffaf5 8px 16px)', bulbs: ['#f43f5e', '#fef3c7', '#fbbf24', '#fb7185'], chip: 'linear-gradient(120deg,#e11d48,#f59e0b)' },
}

function MiniPreview({ scene, lights }: { scene: FestiveScene; lights: boolean }) {
  const p = PREVIEW[scene]
  return (
    <div className="relative h-[92px] w-full overflow-hidden rounded-xl border border-slate-200" style={{ background: p.page }}>
      <div className="absolute inset-y-0 left-0 w-[26%]" style={{ background: p.rail }}>
        <svg viewBox="0 0 60 30" className="absolute bottom-0 left-0 w-full" preserveAspectRatio="none">
          <path d="M0 22 L6 10 L12 22Z M10 24 L18 6 L26 24Z M24 23 L31 12 L38 23Z M36 24 L45 4 L54 24Z" fill="rgba(0,0,0,.35)" />
          <path d="M0 26 Q30 20 60 26 V30 H0Z" fill="rgba(255,255,255,.9)" />
        </svg>
        <span className="absolute left-2 top-2 h-1.5 w-8 rounded-full bg-white/30" />
        <span className="absolute left-2 top-5 h-1.5 w-6 rounded-full bg-white/15" />
        <span className="absolute left-2 top-8 h-1.5 w-7 rounded-full bg-white/15" />
      </div>
      <div className="absolute left-[26%] right-0 top-0 h-[22px] border-b border-slate-200 bg-white/85">
        <span className="absolute right-2 top-[5px] h-3 w-10 rounded-full" style={{ background: p.chip }} />
        {lights && (
          <div className="absolute left-0 right-0 top-full flex justify-around px-1">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className="mt-[3px] h-[5px] w-[4px] rounded-full" style={{ background: p.bulbs[i % 4], boxShadow: `0 0 5px ${p.bulbs[i % 4]}` }} />
            ))}
          </div>
        )}
      </div>
      <div className="absolute bottom-2 left-[30%] right-2 top-[34px] grid grid-cols-3 gap-1.5">
        <span className="rounded-md bg-white shadow-sm" /><span className="rounded-md bg-white shadow-sm" /><span className="rounded-md bg-white shadow-sm" />
      </div>
      {[12, 40, 63, 78, 90, 52, 33].map((x, i) => (
        <Snowflake key={i} className="absolute h-2 w-2 text-sky-300" style={{ left: `${x}%`, top: `${10 + ((i * 37) % 70)}%` }} />
      ))}
    </div>
  )
}

function Toggle({ on, label, blurb, icon, disabled, onClick }: {
  on: boolean; label: string; blurb: string; icon: React.ReactNode; disabled?: boolean; onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-3 text-left transition-colors hover:bg-slate-50 disabled:opacity-60"
    >
      <span className="mt-0.5 text-slate-400">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-slate-900">{label}</span>
        <span className="block text-[11.5px] leading-snug text-slate-500">{blurb}</span>
      </span>
      <span className={`relative mt-0.5 inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[18px]' : 'translate-x-[3px]'}`} />
      </span>
    </button>
  )
}

export default function FestiveThemeCard({ settings, saving, onSave }: Props) {
  const t = parseFestiveTheme(settings[FESTIVE_THEME_KEY])
  const busy = saving === FESTIVE_THEME_KEY
  const inSeason = isFestiveSeason()
  const live = festiveLook(t)
  const today = resolveScene(t.scene)

  async function save(patch: Partial<FestiveTheme>) {
    const next = { ...t, ...patch }
    await onSave(FESTIVE_THEME_KEY, serialiseFestiveTheme(next))
    // This tab changes at once; other screens pick it up within ~5 minutes or on reload.
    window.dispatchEvent(new CustomEvent(FESTIVE_UPDATE_EVENT, { detail: next }))
  }

  return (
    <Card>
      <CardHeader
        action={
          <button
            type="button"
            role="switch"
            aria-checked={t.enabled}
            aria-label="Festive theme"
            disabled={busy}
            onClick={() => void save({ enabled: !t.enabled })}
            className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${t.enabled ? 'bg-rose-600' : 'bg-slate-300'}`}
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${t.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        }
      >
        <div className="flex items-center gap-2">
          <XmasTreeIcon className="h-5 w-5 text-emerald-700" />
          <h3 className="font-semibold text-slate-900">Festive Theme — Christmas and New Year</h3>
        </div>
        <p className="mt-0.5 text-xs text-slate-500">
          Snow, fairy lights, a winter sidebar and Santa&rsquo;s sleigh on every OPS screen. Decoration only — it never
          covers a booking, a number or a button. Default <b>off</b>.
        </p>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className={`flex items-center gap-2 rounded-xl px-3 py-2 text-[12px] ${live ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-50 text-slate-600'}`}>
          <Gift className="h-4 w-4 flex-shrink-0" />
          {live === 'newyear'
            ? <>On for everyone now — the New Year look, until 31 January. Staff can still hide it for themselves from the header chip.</>
            : live
            ? <>On for everyone now — today&rsquo;s scene: <b>{FESTIVE_SCENES.find(s => s.id === today)?.label}</b>. Staff can still hide it for themselves from the header chip.</>
            : t.enabled && !inSeason
              ? <>Switched on, but waiting for the season (1 Dec – 6 Jan). Turn off &ldquo;Only in season&rdquo; to show it now.</>
              : <>Off — the OPS screens look as usual.</>}
          {t.updatedBy && <span className="ml-auto whitespace-nowrap text-[11px] opacity-70">by {t.updatedBy}</span>}
        </div>

        <div>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Scene</p>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {([...FESTIVE_SCENES.map(s => s.id), 'rotate'] as FestiveSceneChoice[]).map(id => {
              const meta = FESTIVE_SCENES.find(s => s.id === id)
              const picked = t.scene === id
              return (
                <button
                  key={id}
                  type="button"
                  disabled={busy}
                  onClick={() => void save({ scene: id })}
                  className={`rounded-2xl border p-2 text-left transition-all disabled:opacity-60 ${picked ? 'border-rose-400 ring-2 ring-rose-200' : 'border-slate-200 hover:border-slate-300'}`}
                >
                  <MiniPreview scene={id === 'rotate' ? today : (id as FestiveScene)} lights={t.lights} />
                  <p className="mt-2 text-[13px] font-semibold text-slate-900">{meta?.label ?? 'Rotate daily'}</p>
                  <p className="text-[11px] leading-snug text-slate-500">
                    {meta?.blurb ?? `A different scene each day, the same on every screen (today: ${FESTIVE_SCENES.find(s => s.id === today)?.label})`}
                  </p>
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Snow</p>
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
            {SNOWS.map(s => (
              <button
                key={s.id}
                type="button"
                disabled={busy}
                onClick={() => void save({ snow: s.id })}
                className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors ${t.snow === s.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">Falls behind the cards and in the sidebar — never over text.</p>
        </div>

        <div className="grid gap-2 md:grid-cols-2">
          <Toggle on={t.lights} disabled={busy} onClick={() => void save({ lights: !t.lights })}
            icon={<Lightbulb className="h-4 w-4" />} label="Fairy lights" blurb="A twinkling string along the bottom of every page header" />
          <Toggle on={t.santa} disabled={busy} onClick={() => void save({ santa: !t.santa })}
            icon={<Sparkles className="h-4 w-4" />} label="Santa fly-by" blurb="Every 4–7 minutes the sleigh flies a new route across the screen: loops, dives, the moon, falling gifts" />
          <Toggle on={t.santaSound} disabled={busy || !t.santa} onClick={() => void save({ santaSound: !t.santaSound })}
            icon={<Volume2 className="h-4 w-4" />} label="Santa sound (stereo)" blurb="Sleigh bells, wind, Jingle Bells and “Ho ho ho” that move left ↔ right with the sleigh. Anyone can mute it for themselves from the header chip" />
          <Toggle on={t.countdown} disabled={busy} onClick={() => void save({ countdown: !t.countdown })}
            icon={<Gift className="h-4 w-4" />} label="Countdown chip" blurb="“12 days to Christmas” in the header; opens Let it snow / Call Santa / Hide for me" />
          <Toggle on={t.seasonOnly} disabled={busy} onClick={() => void save({ seasonOnly: !t.seasonOnly })}
            icon={<CalendarRange className="h-4 w-4" />} label="Only in season" blurb="Shows 1 Dec – 6 Jan, then switches itself off — nobody has to remember" />
          <Toggle on={t.newYear} disabled={busy} onClick={() => void save({ newYear: !t.newYear })}
            icon={<PartyPopper className="h-4 w-4" />} label="New Year takes over by itself" blurb="At 6 PM on 31 Dec Christmas makes way for a live countdown, fireworks at midnight, then the New Year look until 31 Jan" />
          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap rounded-xl border border-slate-200 p-3 text-[11.5px] text-slate-500">
            <span className="font-semibold text-slate-900">Rehearse it, only on your screen:</span>
            {[['evening', '6 PM switch'], ['midnight', 'Midnight'], ['january', 'January']].map(([id, label]) => (
              <a key={id} href={`/dashboard?newyear=${id}`} target="_blank" rel="noreferrer" className="font-semibold text-indigo-700 underline-offset-2 hover:underline">{label}</a>
            ))}
          </div>
        </div>
      </CardBody>
    </Card>
  )
}
