import { fitHeard, fitSong, voiceCurve, type Heard, type Placed, type Sung } from './lyricfit'

/** The fitting, away from the interface: up to a quarter of a second for each version of the lyrics. */
export interface FitJob {
  /** The vocal stem, one channel. */
  pcm: Float32Array
  rate: number
  versions: Sung[][]
  heard?: Heard[]
}

self.onmessage = (e: MessageEvent<FitJob>) => {
  const { pcm, rate, versions, heard } = e.data
  const voice = voiceCurve(pcm, rate)
  const placed: (Placed | null)[] = versions.map((lines) => (heard ? fitHeard(voice, lines, heard) : fitSong(voice, lines)))
  self.postMessage(placed)
}
