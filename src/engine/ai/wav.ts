/** A 16-bit stereo WAV file from interleaved float32 (as wav16 in electron/main.cjs). */
export function wav16(pcm: Float32Array, rate: number): ArrayBuffer {
  const n = pcm.length
  const file = new ArrayBuffer(44 + n * 2)
  header(new DataView(file), rate, 2, 16, 1, n * 2)
  const out = new Int16Array(file, 44)
  for (let i = 0; i < n; i++) out[i] = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767)
  return file
}

/** The 44 bytes before the samples. `format`: 1 = whole numbers, 3 = float. */
export function header(v: DataView, rate: number, channels: number, bits: number, format: 1 | 3, bytes: number): void {
  const text = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  const frame = (channels * bits) / 8
  text(0, 'RIFF')
  v.setUint32(4, 36 + bytes, true)
  text(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, format, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * frame, true)
  v.setUint16(32, frame, true)
  v.setUint16(34, bits, true)
  text(36, 'data')
  v.setUint32(40, bytes, true)
}
