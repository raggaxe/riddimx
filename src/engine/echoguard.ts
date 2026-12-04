/**
 * No echo of the app builds up much louder than the music it comes from. Each guarded one has a gain in
 * its way out, only ever turned down, and only while it is over: a limiter that follows the music instead
 * of a fixed ceiling.
 */
const TICK = 30 // ms
/** How slowly the music's level is forgotten (s), so a break or a THROW does not drop it at once. */
const MEMORY = 6
/** Over how long a level is averaged (s): the same for the music and for the echo, to compare them fairly. */
const AVERAGE = 0.3
/** What an echo may always reach (RMS, -26 dBFS), with music or without. */
const FLOOR = 0.05

/** How loud what comes out of `node` is: RMS over the last moments. */
function meter(ctx: BaseAudioContext, node: AudioNode): () => number {
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 2048
  node.connect(analyser)
  const data = new Float32Array(2048)
  let power = 0
  let at = ctx.currentTime
  return () => {
    analyser.getFloatTimeDomainData(data)
    let sum = 0
    for (const v of data) sum += v * v
    const t = ctx.currentTime
    power += (sum / data.length - power) * (1 - Math.exp(-(t - at) / AVERAGE))
    at = t
    return Math.sqrt(power)
  }
}

/** How loud the music in these nodes is: rises at once, and is forgotten over a few seconds. */
export function musicLevel(ctx: BaseAudioContext, ...sources: AudioNode[]): () => number {
  const bus = ctx.createGain()
  for (const s of sources) s.connect(bus)
  const now = meter(ctx, bus)
  let held = 0
  let at = ctx.currentTime
  return () => {
    const t = ctx.currentTime
    held = Math.max(now(), held * Math.exp(-(t - at) / MEMORY))
    at = t
    return held
  }
}

const guards: (() => void)[] = []

/**
 * Connects `from` to `to` through a guard, and returns its gain node.
 * `over`: how many dB above the music the echo may sit now (null: left alone).
 * `scale`: the gain still ahead of it to where `music` was measured.
 */
export function guardEcho(
  ctx: BaseAudioContext,
  from: AudioNode,
  to: AudioNode,
  { music, over, scale }: { music: () => number; over: () => number | null; scale?: () => number },
): GainNode {
  const gain = ctx.createGain()
  from.connect(gain)
  gain.connect(to)
  const echo = meter(ctx, from)
  let set = 1
  guards.push(() => {
    const reference = music()
    const allowed = over()
    let want = 1
    if (allowed !== null) {
      const level = echo() * (scale?.() ?? 1)
      const limit = Math.max(FLOOR, reference * Math.pow(10, allowed / 20))
      if (level > limit) want = limit / level
    }
    if (Math.abs(want - set) < 0.01) return
    // Down at once, back up gently.
    gain.gain.setTargetAtTime(want, ctx.currentTime, want < set ? 0.03 : 0.3)
    set = want
  })
  if (guards.length === 1) window.setInterval(() => guards.forEach((g) => g()), TICK)
  return gain
}

/** How far over the music an echo may sit, and where a runaway one goes once it has filtered itself. */
export const ECHO_OVER = 0
export const RUNAWAY_OVER = -4
