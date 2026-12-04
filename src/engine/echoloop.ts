/**
 * What every echo of the app shares to stay under control:
 *  · filters inside a feedback loop never lift any frequency (Web Audio gives its low / high-pass a
 *    +1 dB Q unless told otherwise: a bump at the corner, enough to make a loop grow by itself);
 *  · a soft ceiling on the way back: quiet repeats pass at unity gain and loud ones round off, so past
 *    unity feedback the echo sings at a steady level instead of growing;
 *  · a part of the graph that is thrown away takes its delay lines, loops and tails with it.
 */

/** Q of a low / high-pass with no bump at its corner (Web Audio takes it in dB: -3 dB is Butterworth). */
export const FLAT_Q = -3.01

/** The most an echo that can run away keeps repeating while no deck plays: its tail rings out. */
export const PAUSED_FEEDBACK = 0.85

/** The feedback to apply now: the knob's value, held under unity while nothing is playing. */
export const ringOut = (feedback: number, playing: boolean): number => (playing ? feedback : Math.min(feedback, PAUSED_FEEDBACK))

/** How many bars an echo may still be heard once its button is let go: it always ends. */
export const DECAY_BARS = [1, 2, 4] as const
export type DecayBars = (typeof DECAY_BARS)[number]
/** What was saved or sent, as one of the choices; 2 bars when it is none of them. */
export const decayBars = (v: unknown): DecayBars => DECAY_BARS.find((n) => n === v) ?? 2

/** DECAY in seconds, at `beat` seconds per beat (120 BPM when the tempo is unknown). */
export const decaySeconds = (bars: DecayBars, beat: number | null): number => bars * 4 * (beat && beat > 0.05 ? beat : 0.5)

/**
 * The feedback of an echo that has been let go: repeats `delay` seconds apart fall 60 dB in `seconds`.
 * Never more than it already had.
 */
export const letGoFeedback = (feedback: number, delay: number, seconds: number): number => Math.min(feedback, Math.pow(10, (-3 * delay) / seconds))

/**
 * The band an echo that has been running away closes down to: a singing middle. Two flat filters take a
 * little off even there; `makeup` gives it back, so the loop keeps singing as the knob says.
 */
export function narrowBand(highpass: number, lowpass: number): { highpass: number; lowpass: number; makeup: number } {
  const top = Math.min(lowpass, 1800)
  const bottom = Math.max(highpass, Math.min(450, top / 4))
  return { highpass: bottom, lowpass: top, makeup: 1 + (bottom / top) ** 2 }
}

export function flatFilter(ctx: BaseAudioContext, type: 'lowpass' | 'highpass', frequency: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = frequency
  f.Q.value = FLAT_Q
  return f
}

/**
 * The ceiling that goes in the way back of a loop (after the feedback gain): ceiling × tanh(x / ceiling).
 * Slope 1 for quiet signals, and nothing comes out louder than `ceiling`, whatever the feedback is.
 */
export function loopCeiling(ctx: BaseAudioContext, ceiling: number): WaveShaperNode {
  const n = 2049 // odd: silence lands exactly on the middle point
  const curve = new Float32Array(new ArrayBuffer(n * 4))
  for (let i = 0; i < n; i++) curve[i] = ceiling * Math.tanh(((i / (n - 1)) * 2 - 1) / ceiling)
  const shaper = ctx.createWaveShaper()
  shaper.curve = curve
  return shaper
}

/**
 * Throws a piece of the graph away: its outputs fade in a few ms (no click), then everything in it is
 * unplugged, so whatever was ringing inside is gone for good.
 */
export function discard(ctx: BaseAudioContext, outputs: GainNode[], nodes: AudioNode[], sources: AudioScheduledSourceNode[] = []): void {
  const now = ctx.currentTime
  for (const out of outputs) {
    out.gain.cancelScheduledValues(now)
    out.gain.setValueAtTime(out.gain.value, now)
    out.gain.linearRampToValueAtTime(0, now + 0.012)
  }
  window.setTimeout(() => {
    for (const s of sources) s.stop()
    for (const n of [...nodes, ...outputs]) n.disconnect()
  }, 40)
}
