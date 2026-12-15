/**
 * SANTA'S SOUND — a stereo soundtrack for the sleigh fly-by, synthesised live
 * with Web Audio (no audio files to load).
 *
 *   • Sleigh bells jingle in a trotting rhythm the whole way, faster when the
 *     sleigh is faster. Wind rushes in proportion to its real on-screen speed.
 *   • Everything follows the sleigh through a stereo panner: left edge = left
 *     speaker, right edge = right speaker, so a left→right pass is heard
 *     travelling left→right.
 *   • Distance: a small/far sleigh is quieter and muffled (low-pass), a big/near
 *     one is loud and bright. Doppler: pitch rises as it comes at you and drops
 *     as it flies away (the zoom pass goes "neee-yowww").
 *   • Each route has its own signature: Jingle Bells on a music box (skyline,
 *     rainbow), a slide-whistle "wheee" and harp run round the loop, a jet roar
 *     on the zoom, a dreamy moon chord with twinkles, a whistle and a thump for
 *     every falling present, and a formant-synthesised "Ho ho ho!".
 *
 * Browsers only allow sound after the person has clicked or pressed a key, so
 * the AudioContext is built on the first gesture (armSantaSound). Until then the
 * sleigh simply flies silently. A compressor on the master keeps it gentle.
 */

export type SoundRoute = 'skyline' | 'swoop' | 'loop' | 'dive' | 'rainbow' | 'moon' | 'gifts' | 'zoom'

let ctx: AudioContext | null = null
let master: GainNode | null = null
let verb: GainNode | null = null
let noise: AudioBuffer | null = null
let armed = false

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]

function build(): AudioContext | null {
  if (ctx) return ctx
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try { ctx = new Ctor() } catch { return null }
  const c = ctx
  if (typeof c.createStereoPanner !== 'function') { ctx = null; return null }

  const comp = c.createDynamicsCompressor()
  comp.threshold.value = -18
  comp.knee.value = 12
  comp.ratio.value = 5
  comp.attack.value = 0.004
  comp.release.value = 0.25
  master = c.createGain()
  master.gain.value = 0.7
  master.connect(comp)
  comp.connect(c.destination)

  // A small snowy hall: stereo impulse of decaying noise, a different tail per ear.
  const conv = c.createConvolver()
  const len = Math.floor(c.sampleRate * 2.6)
  const ir = c.createBuffer(2, len, c.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2)
  }
  conv.buffer = ir
  verb = c.createGain()
  verb.gain.value = 0.8
  verb.connect(conv)
  conv.connect(master)

  noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
  const nd = noise.getChannelData(0)
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1
  return c
}

/** Build/resume the audio on the first click or key press (browser autoplay rule). */
export function armSantaSound() {
  if (armed || typeof window === 'undefined') return
  armed = true
  const wake = () => {
    if (ctx && ctx.state === 'running') return
    const c = build()
    if (c && c.state !== 'running') void c.resume().catch(() => {})
  }
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, wake, { capture: true, passive: true })
}

const ready = () => (ctx && ctx.state === 'running' && master && verb && noise ? ctx : null)

// ── Little instruments ──────────────────────────────────────────────────────

function env(g: GainNode, t: number, peak: number, a: number, d: number) {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a)
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d)
}

function ping(c: AudioContext, out: AudioNode, t: number, freq: number, peak: number, decay: number, type: OscillatorType = 'sine') {
  const o = c.createOscillator()
  o.type = type
  o.frequency.value = freq
  const g = c.createGain()
  env(g, t, peak, 0.003, decay)
  o.connect(g)
  g.connect(out)
  o.start(t)
  o.stop(t + decay + 0.05)
}

function hiss(c: AudioContext, out: AudioNode, t: number, dur: number, peak: number, type: BiquadFilterType, freq: number, q = 1) {
  const s = c.createBufferSource()
  s.buffer = noise
  s.loop = true
  const f = c.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const g = c.createGain()
  env(g, t, peak, 0.004, dur)
  s.connect(f)
  f.connect(g)
  g.connect(out)
  s.start(t, Math.random() * 1.5)
  s.stop(t + dur + 0.05)
}

const BELLS = [2349, 2637, 2960, 3136, 3520, 3951, 4186]

/** One shake of the harness: a handful of crotal bells + the metal "shk". */
function jingle(c: AudioContext, out: AudioNode, t: number, accent: number, pitch: number) {
  const n = 3 + Math.floor(Math.random() * 3)
  for (let i = 0; i < n; i++) {
    const tt = t + Math.random() * 0.028
    const f = pick(BELLS) * pitch * (0.98 + Math.random() * 0.04)
    const pk = (0.045 + Math.random() * 0.05) * accent
    const dec = 0.1 + Math.random() * 0.22
    ping(c, out, tt, f, pk, dec)
    ping(c, out, tt, f * 2.76, pk * 0.3, dec * 0.45)
  }
  hiss(c, out, t, 0.05, 0.06 * accent, 'highpass', 7000)
}

/** Music-box / celesta note. */
function chime(c: AudioContext, out: AudioNode, t: number, f: number, pk: number, dec: number) {
  ping(c, out, t, f, pk, dec)
  ping(c, out, t, f * 2, pk * 0.28, dec * 0.6)
  ping(c, out, t, f * 4.07, pk * 0.08, dec * 0.3)
}

const PENTA = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093]

/** "Jingle bells, jingle bells, jingle all the way" (public-domain tune, 1857). */
function jingleBellsTune(c: AudioContext, out: AudioNode, t: number, beat = 0.18) {
  const E = 659.25, G = 783.99, C = 523.25, D = 587.33
  const tune: [number, number][] = [[E, 1], [E, 1], [E, 2], [E, 1], [E, 1], [E, 2], [E, 1], [G, 1], [C, 1.5], [D, 0.5], [E, 4]]
  let at = t
  for (const [f, b] of tune) {
    chime(c, out, at, f, 0.11, b * beat + 0.55)
    at += b * beat
  }
  // Soft plucked bass under it.
  const bass: [number, number][] = [[130.81, 0], [196, 4], [130.81, 8], [196, 10], [130.81, 12]]
  for (const [f, b] of bass) ping(c, out, t + b * beat, f, 0.12, 0.6, 'triangle')
}

/** The jolly bit: three "Ho"s from a formant voice (aspirated h + an 'o' vowel). */
function hohoho(c: AudioContext, out: AudioNode, t: number) {
  const voice = c.createGain()
  voice.gain.value = 1
  const formants: [number, number, number][] = [[430, 5, 1], [800, 7, 0.55], [2550, 10, 0.07]]
  const sum = c.createGain()
  sum.gain.value = 1.3
  for (const [f, q, g] of formants) {
    const bp = c.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = f
    bp.Q.value = q
    const gg = c.createGain()
    gg.gain.value = g
    voice.connect(bp)
    bp.connect(gg)
    gg.connect(sum)
  }
  // A little chest warmth under the vowel.
  const chest = c.createBiquadFilter()
  chest.type = 'lowpass'
  chest.frequency.value = 260
  const cg = c.createGain()
  cg.gain.value = 0.25
  voice.connect(chest)
  chest.connect(cg)
  cg.connect(sum)
  sum.connect(out)

  const syl: [number, number, number][] = [[0, 132, 112], [0.31, 124, 104], [0.63, 118, 90]]
  for (const [dt, fa, fb] of syl) {
    const s = t + dt
    hiss(c, sum, s, 0.07, 0.05, 'bandpass', 1300, 0.8)
    const o = c.createOscillator()
    o.type = 'sawtooth'
    o.frequency.setValueAtTime(fa, s + 0.05)
    o.frequency.exponentialRampToValueAtTime(fb, s + 0.3)
    const lfo = c.createOscillator()
    lfo.frequency.value = 6
    const lg = c.createGain()
    lg.gain.value = 4
    lfo.connect(lg)
    lg.connect(o.frequency)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, s + 0.05)
    g.gain.exponentialRampToValueAtTime(0.5, s + 0.08)
    g.gain.setValueAtTime(0.5, s + 0.2)
    g.gain.exponentialRampToValueAtTime(0.0001, s + 0.34)
    o.connect(g)
    g.connect(voice)
    o.start(s + 0.04)
    lfo.start(s + 0.04)
    o.stop(s + 0.36)
    lfo.stop(s + 0.36)
  }
}

// ── The voice that rides with the sleigh ────────────────────────────────────

export interface SantaVoice {
  /** Every animation frame: where the sleigh is (px), its scale and opacity. */
  move: (x: number, y: number, s: number, o: number, t: number) => void
  hoho: () => void
  /** A present dropped at x0 that lands (off the bottom) at x1 after `ms`. */
  gift: (x0: number, x1: number, ms: number) => void
  end: () => void
}

export function santaVoice(
  route: SoundRoute, W: number, H: number, dir: 1 | -1,
  opts: { dur: number; moonX?: number },
): SantaVoice | null {
  const c = ready()
  if (!c || !master || !verb) return null
  const out0 = master
  const t0 = c.currentTime
  const dur = opts.dur / 1000
  const far = route === 'moon'
  const panOf = (x: number) => clamp((x - W / 2) / (W / 2), -1, 1)

  // src → tone (distance low-pass) → pan → bus (level) → master (+ reverb send)
  const src = c.createGain()
  const tone = c.createBiquadFilter()
  tone.type = 'lowpass'
  tone.frequency.value = far ? 6000 : 9000
  tone.Q.value = 0.4
  const pan = c.createStereoPanner()
  pan.pan.value = -dir
  const bus = c.createGain()
  bus.gain.setValueAtTime(0.0001, t0)
  const send = c.createGain()
  send.gain.value = far ? 0.4 : 0.2
  src.connect(tone)
  tone.connect(pan)
  pan.connect(bus)
  bus.connect(out0)
  bus.connect(send)
  send.connect(verb)
  const nodes: AudioNode[] = [src, tone, pan, bus, send]
  const sources: AudioScheduledSourceNode[] = []

  // Wind: looped noise through a band-pass that follows the speed.
  const wind = c.createBufferSource()
  wind.buffer = noise
  wind.loop = true
  const windF = c.createBiquadFilter()
  windF.type = 'bandpass'
  windF.frequency.value = 600
  windF.Q.value = 0.9
  const windG = c.createGain()
  windG.gain.value = 0.0001
  wind.connect(windF)
  windF.connect(windG)
  windG.connect(src)
  wind.start(t0)
  sources.push(wind)
  nodes.push(windF, windG)

  // Zoom: a low jet rumble under the wind.
  let rumbleG: GainNode | null = null
  if (route === 'zoom') {
    const r = c.createBufferSource()
    r.buffer = noise
    r.loop = true
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 180
    rumbleG = c.createGain()
    rumbleG.gain.value = 0.0001
    r.connect(lp)
    lp.connect(rumbleG)
    rumbleG.connect(src)
    r.start(t0)
    sources.push(r)
    nodes.push(lp, rumbleG)
  }

  // Arrival sparkle from the side it enters on.
  PENTA.slice(5).reverse().forEach((f, i) => chime(c, src, t0 + 0.05 + i * 0.06, f, 0.05, 0.5))

  // Route signatures.
  if (route === 'skyline') jingleBellsTune(c, src, t0 + 0.7)
  if (route === 'rainbow') jingleBellsTune(c, src, t0 + dur * 0.22)
  if (route === 'swoop') hiss(c, src, t0 + dur * 0.42, dur * 0.2, 0.22, 'bandpass', 900, 0.7)
  if (route === 'loop') {
    // Harp run up and back down round the loop, with a slide-whistle "wheee".
    const a = t0 + dur * 0.39
    const half = (dur * 0.22) / 2
    const up = PENTA.slice(0, 10)
    up.forEach((f, i) => chime(c, src, a + (i / up.length) * half, f, 0.05, 0.45))
    up.slice().reverse().forEach((f, i) => chime(c, src, a + half + (i / up.length) * half, f, 0.04, 0.45))
    const o = c.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(650, a)
    o.frequency.exponentialRampToValueAtTime(2100, a + half)
    o.frequency.exponentialRampToValueAtTime(600, a + half * 2)
    const vib = c.createOscillator()
    vib.frequency.value = 7
    const vg = c.createGain()
    vg.gain.value = 22
    vib.connect(vg)
    vg.connect(o.frequency)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, a)
    g.gain.exponentialRampToValueAtTime(0.06, a + 0.12)
    g.gain.setValueAtTime(0.06, a + half * 2 - 0.15)
    g.gain.exponentialRampToValueAtTime(0.0001, a + half * 2)
    o.connect(g)
    g.connect(src)
    o.start(a)
    vib.start(a)
    o.stop(a + half * 2 + 0.05)
    vib.stop(a + half * 2 + 0.05)
  }

  // Moon: a dreamy chord at the moon's place in the stereo field, with twinkles.
  let padOut: GainNode | null = null
  if (route === 'moon' && opts.moonX != null) {
    const pp = c.createStereoPanner()
    pp.pan.value = panOf(opts.moonX)
    padOut = c.createGain()
    padOut.gain.setValueAtTime(0.0001, t0)
    padOut.gain.exponentialRampToValueAtTime(1, t0 + 2)
    const ps = c.createGain()
    ps.gain.value = 0.9
    padOut.connect(pp)
    pp.connect(out0)
    pp.connect(ps)
    ps.connect(verb)
    nodes.push(pp, padOut, ps)
    for (const f of [392, 493.88, 587.33, 739.99]) {
      for (const det of [-4, 4]) {
        const o = c.createOscillator()
        o.type = 'sine'
        o.frequency.value = f
        o.detune.value = det
        const g = c.createGain()
        g.gain.value = 0.0022
        o.connect(g)
        g.connect(padOut)
        o.start(t0)
        o.stop(t0 + dur + 3)
        sources.push(o)
      }
    }
    for (let k = 0.6; k < dur; k += 0.35 + Math.random() * 0.3) chime(c, padOut, t0 + k, pick(PENTA.slice(5)), 0.01, 0.9)
  }

  let px = 0, py = 0, pt = 0, prevD = 0
  let speed = 0.35
  let dop = 1
  let nextShake = t0 + 0.05
  let beat = 0
  let done = false

  return {
    move(x, y, s, o, t) {
      if (done) return
      const ct = c.currentTime
      pan.pan.setTargetAtTime(panOf(x), ct, 0.03)

      // Off-screen = still approaching / already gone: quieter.
      const ox = x < 0 ? -x : x > W ? x - W : 0
      const oy = y < 0 ? -y : y > H ? y - H : 0
      const edge = clamp(1 - (ox + oy) / 420, 0.12, 1)
      const near = clamp(s, 0.4, 1.7)
      const level = (0.3 + 0.5 * near) * edge * o * (far ? 0.8 : 1)
      bus.gain.setTargetAtTime(level, ct, ct - t0 < 0.3 ? 0.12 : 0.06)
      if (!far) tone.frequency.setTargetAtTime(1800 + 9000 * clamp((near - 0.4) / 1.0, 0, 1), ct, 0.1)

      // Doppler against a listener in front of the middle of the screen.
      const d = Math.hypot(x - W / 2, y - H * 0.55, 650 / near)
      if (pt) {
        const dt = t - pt
        if (dt > 0 && dt < 200) {
          const vr = (d - prevD) / dt
          dop += (clamp(1 / (1 + vr / 1.6), 0.8, 1.25) - dop) * 0.2
          speed += (Math.hypot(x - px, y - py) / dt - speed) * 0.15
        }
      }
      px = x; py = y; pt = t; prevD = d

      const sp = clamp(speed / 0.8, 0, 1.4)
      windF.frequency.setTargetAtTime((350 + 1500 * sp) * dop, ct, 0.06)
      windG.gain.setTargetAtTime((0.03 + 0.2 * sp) * (route === 'zoom' ? 1.7 : 1), ct, 0.08)
      if (rumbleG) rumbleG.gain.setTargetAtTime(0.25 * sp * near, ct, 0.1)

      // Bells, scheduled a little ahead so the rhythm never stutters.
      const gap = far ? 0.26 : clamp(0.2 - speed * 0.09, 0.1, 0.2)
      if (nextShake < ct) nextShake = ct
      while (nextShake < ct + 0.12) {
        const accent = [1, 0.45, 0.72, 0.45][beat % 4] * (0.8 + Math.random() * 0.3) * (far ? 0.6 : 1)
        jingle(c, src, nextShake, accent, dop)
        nextShake += gap * (0.92 + Math.random() * 0.16)
        beat++
      }
      // Stardust tinkles.
      if (Math.random() < 0.05) ping(c, src, ct, 5000 + Math.random() * 3000, 0.018, 0.15)
    },

    hoho() {
      if (!done) hohoho(c, src, c.currentTime + 0.02)
    },

    gift(x0, x1, ms) {
      if (done || !master || !verb) return
      const t = c.currentTime
      const T = ms / 1000
      const gp = c.createStereoPanner()
      gp.pan.setValueAtTime(panOf(x0), t)
      gp.pan.linearRampToValueAtTime(panOf(x1), t + T)
      const out = c.createGain()
      out.gain.value = 1
      const gs = c.createGain()
      gs.gain.value = 0.25
      out.connect(gp)
      gp.connect(master)
      gp.connect(gs)
      gs.connect(verb)
      // Falling whistle.
      const o = c.createOscillator()
      o.type = 'sine'
      o.frequency.setValueAtTime(2300, t)
      o.frequency.exponentialRampToValueAtTime(420, t + T)
      const vib = c.createOscillator()
      vib.frequency.value = 7
      const vg = c.createGain()
      vg.gain.value = 25
      vib.connect(vg)
      vg.connect(o.frequency)
      const g = c.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.1)
      g.gain.setValueAtTime(0.05, t + T * 0.85)
      g.gain.exponentialRampToValueAtTime(0.0001, t + T)
      o.connect(g)
      g.connect(out)
      o.start(t)
      vib.start(t)
      o.stop(t + T + 0.05)
      vib.stop(t + T + 0.05)
      // Landing: a soft thump in the snow and a sparkle.
      const L = t + T
      const th = c.createOscillator()
      th.frequency.setValueAtTime(160, L)
      th.frequency.exponentialRampToValueAtTime(45, L + 0.2)
      const tg = c.createGain()
      env(tg, L, 0.3, 0.005, 0.3)
      th.connect(tg)
      tg.connect(out)
      th.start(L)
      th.stop(L + 0.4)
      hiss(c, out, L, 0.14, 0.12, 'lowpass', 500)
      ;[2093, 2637, 3136].forEach((f, i) => chime(c, out, L + 0.06 + i * 0.07, f, 0.04, 0.5))
      window.setTimeout(() => { try { out.disconnect(); gp.disconnect(); gs.disconnect() } catch { /* gone */ } }, ms + 4000)
    },

    end() {
      if (done) return
      done = true
      const ct = c.currentTime
      bus.gain.cancelScheduledValues(ct)
      bus.gain.setTargetAtTime(0.0001, ct, 0.18)
      if (padOut) {
        padOut.gain.cancelScheduledValues(ct)
        padOut.gain.setTargetAtTime(0.0001, ct, 0.5)
      }
      for (const s of sources) { try { s.stop(ct + 2.5) } catch { /* already stopped */ } }
      window.setTimeout(() => { for (const n of nodes) { try { n.disconnect() } catch { /* gone */ } } }, 4500)
    },
  }
}

/**
 * The "sound on" check from the header chip: a quick jingle that runs from the
 * left speaker to the right one. Called from the click itself, so it may start
 * the audio.
 */
export function santaSoundCheck() {
  armSantaSound()
  const c = build()
  if (!c) return
  const play = () => {
    if (!master || !verb) return
    const t = c.currentTime + 0.03
    const p = c.createStereoPanner()
    p.pan.setValueAtTime(-1, t)
    p.pan.linearRampToValueAtTime(1, t + 1.3)
    const g = c.createGain()
    g.gain.value = 0.9
    g.connect(p)
    p.connect(master)
    for (let i = 0; i < 9; i++) jingle(c, g, t + i * 0.15, i % 4 === 0 ? 1 : 0.6, 1)
    chime(c, g, t + 1.35, 1567.98, 0.07, 0.8)
    window.setTimeout(() => { try { g.disconnect(); p.disconnect() } catch { /* gone */ } }, 4000)
  }
  if (c.state === 'running') play()
  else void c.resume().then(play).catch(() => {})
}
