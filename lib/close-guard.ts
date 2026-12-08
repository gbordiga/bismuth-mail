/**
 * Things that must make the window ask before it closes (a running send), plus last-chance
 * work that has to run first (saving a draft). Owners register and unregister themselves.
 */
export type CloseBlocker = () => string | null

/** Work that has to finish before the session state is written and the window goes away. */
export type CloseFlush = () => void | Promise<void>

const blockers = new Set<CloseBlocker>()
const flushes = new Set<CloseFlush>()

/** Registers a blocker and returns the function that removes it again. */
export function registerCloseBlocker(blocker: CloseBlocker): () => void {
  blockers.add(blocker)
  return () => {
    blockers.delete(blocker)
  }
}

/** Registers last-chance work for closing, and returns the function that removes it again. */
export function registerCloseFlush(flush: CloseFlush): () => void {
  flushes.add(flush)
  return () => {
    flushes.delete(flush)
  }
}

/**
 * Runs the last-chance work, then reports the first reason closing should be confirmed.
 * A flush that throws must not block the close, so its failure is only logged.
 */
export async function closeReason(): Promise<string | null> {
  await Promise.all(
    [...flushes].map(async (flush) => {
      try {
        await flush()
      } catch (error) {
        console.warn("[bismuth] Close flush failed:", error)
      }
    }),
  )
  for (const blocker of blockers) {
    const reason = blocker()
    if (reason) return reason
  }
  return null
}
