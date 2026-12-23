/**
 * Big copies of sound (a track is some 80 MB of floats) done a little at a time, so the page's thread
 * keeps drawing and answering the controller in between.
 */

/** Samples copied in one go: well under a millisecond. */
const PIECE = 1 << 18
/** How long the page's thread may be held at a time (ms). */
const HOLD = 3

const channel = new MessageChannel()
const waiting: (() => void)[] = []
channel.port1.onmessage = () => waiting.shift()?.()

/** Lets the page's thread do what is waiting (a frame, a controller message) and carries on right after. */
export const breath = (): Promise<void> =>
  new Promise((go) => {
    waiting.push(go)
    channel.port2.postMessage(0)
  })

/** Runs `piece(from, to)` over 0…length, letting the page breathe whenever HOLD is up. */
export async function sliced(length: number, piece: (from: number, to: number) => void): Promise<void> {
  let since = performance.now()
  for (let from = 0; from < length; from += PIECE) {
    piece(from, Math.min(length, from + PIECE))
    if (performance.now() - since < HOLD) continue
    await breath()
    since = performance.now()
  }
}

/** Copies of the first two channels of a buffer (one, when it is mono): free to be handed to a worker. */
export async function copyChannels(buffer: AudioBuffer): Promise<Float32Array<ArrayBuffer>[]> {
  const out: Float32Array<ArrayBuffer>[] = []
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
    const from = buffer.getChannelData(c)
    const copy = new Float32Array(buffer.length)
    await sliced(buffer.length, (a, b) => copy.set(from.subarray(a, b), a))
    out.push(copy)
  }
  return out
}

/** An AudioBuffer made of these channels. */
export async function toBuffer(channels: Float32Array[], sampleRate: number): Promise<AudioBuffer> {
  const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate })
  for (let c = 0; c < channels.length; c++)
    await sliced(channels[c].length, (a, b) => buffer.copyToChannel(channels[c].subarray(a, b) as Float32Array<ArrayBuffer>, c, a))
  return buffer
}
