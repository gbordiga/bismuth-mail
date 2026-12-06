"use client"

import { useEffect } from "react"
import { setDataChangedListener } from "@/lib/backup-state"
import { isGoogleDriveExperimentalEnabled } from "@/lib/google-auth"
import { scheduleGoogleDriveAutosave } from "@/lib/google-drive-autosave"

/** Wires IndexedDB dirty marks to debounced Google Drive autosave (dev experimental only). */
export function GoogleDriveAutosave() {
  useEffect(() => {
    if (!isGoogleDriveExperimentalEnabled()) return
    setDataChangedListener(() => scheduleGoogleDriveAutosave())
    return () => setDataChangedListener(null)
  }, [])

  return null
}
