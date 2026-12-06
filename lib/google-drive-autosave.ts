import {
  isGoogleDriveAutosaveEnabled,
  isGoogleDriveExperimentalEnabled,
  readGoogleSession,
} from "@/lib/google-auth"
import { uploadBackupToDrive } from "@/lib/google-drive-backup"

const DEBOUNCE_MS = 45_000

let timer: ReturnType<typeof setTimeout> | null = null
let inflight: Promise<void> | null = null
let pending = false

async function runAutosave() {
  if (!isGoogleDriveExperimentalEnabled()) return
  if (!isGoogleDriveAutosaveEnabled() || !readGoogleSession()) return
  if (inflight) {
    pending = true
    return
  }
  inflight = (async () => {
    try {
      await uploadBackupToDrive()
    } catch (err) {
      console.warn("[bismuth] Google Drive autosave failed:", err)
    } finally {
      inflight = null
      if (pending) {
        pending = false
        scheduleGoogleDriveAutosave()
      }
    }
  })()
  await inflight
}

/** Debounced autosave after local data changes. Safe to call often. */
export function scheduleGoogleDriveAutosave() {
  if (typeof window === "undefined") return
  if (!isGoogleDriveExperimentalEnabled()) return
  if (!isGoogleDriveAutosaveEnabled() || !readGoogleSession()) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void runAutosave()
  }, DEBOUNCE_MS)
}

export async function flushGoogleDriveAutosave() {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  await runAutosave()
}
