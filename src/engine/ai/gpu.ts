/**
 * The AI models share the graphics chip with the interface: one pass of one model at a time, whichever
 * worker it runs in (stems, LEAD / BACKING). Two at once made the picture stutter for as long as they ran.
 */
export function onGpu<T>(pass: () => Promise<T>): Promise<T> {
  return navigator.locks.request('vx-ai-gpu', pass) as Promise<T>
}
