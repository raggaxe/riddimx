/**
 * JAM instrument voices, all built from native Web Audio nodes (no samples):
 *
 *   BASS   sine + a little triangle, low-pass with a short envelope: round sub for the riddim
 *   ORGAN  drawbar organ in one oscillator (a periodic wave on the 16' pitch), short attack and
 *          release so the "bubble" stays tight
 *   LEAD   two detuned saws through a low-pass that opens on every note
 *
 * Every oscillator's detune also takes the track's pitch bend and vibrato (`mod`), so the wheels of a
 * MIDI keyboard move the notes already sounding.
 */
export type SoundId = 'bass' | 'organ' | 'lead'

export interface Voice {
  /** Starts the release at `when` (AudioContext time); the voice ends by itself after it. */
  release(when: number): void
  /** Silent at once (PANIC, voice stolen). */
  kill(): void
  readonly started: number
  onended: (() => void) | null
}

interface Env {
  attack: number
  decay: number
  sustain: number
  release: number
}

const ENV: Record<SoundId, Env> = {
  bass: { attack: 0.006, decay: 0.35, sustain: 0.75, release: 0.07 },
  organ: { attack: 0.004, decay: 0.1, sustain: 1, release: 0.035 },
  lead: { attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.18 },
}

/** Drawbars 16' 8' 5⅓' 4' 2⅔' 2' as harmonics 1 2 3 4 6 8 of the 16' pitch: the reggae "888000000"-ish bubble. */
const DRAWBARS: [number, number][] = [
  [1, 0.8],
  [2, 1],
  [3, 0.55],
  [4, 0.35],
  [6, 0.18],
  [8, 0.12],
]
const organWaves = new WeakMap<BaseAudioContext, PeriodicWave>()
function organWave(ctx: BaseAudioContext): PeriodicWave {
  let w = organWaves.get(ctx)
  if (!w) {
    const real = new Float32Array(9)
    const imag = new Float32Array(9)
    for (const [h, a] of DRAWBARS) imag[h] = a
    w = ctx.createPeriodicWave(real, imag)
    organWaves.set(ctx, w)
  }
  return w
}

export const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12)

export interface VoiceInput {
  ctx: BaseAudioContext
  out: AudioNode
  /** Cents added to every oscillator (pitch bend + vibrato). */
  detune: AudioNode
  note: number
  velocity: number // 0..1
  when: number
}

export function playVoice(sound: SoundId, v: VoiceInput): Voice {
  const { ctx, when } = v
  const env = ENV[sound]
  const amp = ctx.createGain()
  const peak = (0.25 + 0.75 * v.velocity) * (sound === 'organ' ? 0.32 : sound === 'lead' ? 0.28 : 0.6)
  const g = amp.gain
  g.setValueAtTime(0, when)
  g.linearRampToValueAtTime(peak, when + env.attack)
  g.setTargetAtTime(peak * env.sustain, when + env.attack, env.decay / 3)
  amp.connect(v.out)
  const oscs: OscillatorNode[] = []
  const osc = (type: OscillatorType | PeriodicWave, freq: number, detune = 0) => {
    const o = ctx.createOscillator()
    if (type instanceof PeriodicWave) o.setPeriodicWave(type)
    else o.type = type
    o.frequency.value = freq
    o.detune.value = detune
    v.detune.connect(o.detune)
    o.start(when)
    oscs.push(o)
    return o
  }
  const f = hz(v.note)
  if (sound === 'bass') {
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 0.8
    lp.frequency.setValueAtTime(f * 6 + 300 * v.velocity, when)
    lp.frequency.setTargetAtTime(f * 3, when + 0.01, 0.08)
    lp.connect(amp)
    osc('sine', f).connect(lp)
    const tri = ctx.createGain()
    tri.gain.value = 0.25
    osc('triangle', f).connect(tri).connect(lp)
  } else if (sound === 'organ') {
    osc(organWave(ctx), f / 2).connect(amp)
  } else {
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 2
    lp.frequency.setValueAtTime(900, when)
    lp.frequency.linearRampToValueAtTime(900 + 3200 * v.velocity, when + 0.03)
    lp.frequency.setTargetAtTime(1400, when + 0.03, 0.15)
    lp.connect(amp)
    osc('sawtooth', f, -7).connect(lp)
    osc('sawtooth', f, 7).connect(lp)
  }
  let ended = false
  const voice: Voice = {
    started: when,
    onended: null,
    release(t: number) {
      if (ended) return
      const at = Math.max(t, when + 0.002)
      g.cancelAndHoldAtTime(at)
      g.setTargetAtTime(0, at, env.release / 3)
      for (const o of oscs) o.stop(at + env.release * 2.5)
    },
    kill() {
      if (ended) return
      const now = ctx.currentTime
      g.cancelScheduledValues(now)
      g.setValueAtTime(0, now)
      for (const o of oscs) {
        try {
          o.stop(now)
        } catch {
          /* already stopped */
        }
      }
    },
  }
  oscs[0].onended = () => {
    ended = true
    amp.disconnect()
    for (const o of oscs) {
      o.disconnect()
      try {
        v.detune.disconnect(o.detune) // the track's bend source would keep the oscillator alive
      } catch {
        /* not connected */
      }
    }
    voice.onended?.()
  }
  return voice
}
