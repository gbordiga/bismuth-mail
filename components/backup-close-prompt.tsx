"use client"

import { useEffect } from "react"
import { shouldWarnBackupOnClose } from "@/lib/backup-state"

/**
 * Optional browser leave warning when backup is stale. Disabled unless the user
 * turns it on in Settings → Backup.
 */
export function BackupClosePrompt() {
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (!shouldWarnBackupOnClose()) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [])

  return null
}