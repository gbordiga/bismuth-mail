import { useEffect } from "react"
import { saveBackupToFolder } from "@/lib/backup-export"
import { setDataChangedListener } from "@/lib/backup-state"
import { desktopBridge, type BismuthBridge } from "@/lib/desktop"

const DEBOUNCE_MS = 4_000

/**
 * Writes the latest snapshot into the backup folder shortly after data changes, and again
 * when the window asks for a final save before it closes. Both honor the autosave switch.
 */
export function FolderBackupAutosave() {
  useEffect(() => {
    let bridge: BismuthBridge
    try {
      bridge = desktopBridge()
    } catch {
      return
    }

    let timer: ReturnType<typeof setTimeout> | null = null
    let cancelled = false

    async function autosaveEnabled() {
      try {
        const settings = (await bridge.invoke("backup:settings")) as { autosave?: boolean }
        return settings.autosave !== false
      } catch {
        return false
      }
    }

    async function save() {
      if (cancelled) return
      try {
        await saveBackupToFolder()
      } catch (error) {
        console.warn("[bismuth] Backup failed:", error)
      }
    }
    async function saveSoon() {
      if (cancelled) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void (async () => {
          if (!(await autosaveEnabled())) return
          await save()
        })()
      }, DEBOUNCE_MS)
    }

    setDataChangedListener(saveSoon)

    const offFlush = bridge.on("backup:flush", () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      void (async () => {
        if (await autosaveEnabled()) await save()
      })().finally(() => {
        void bridge.invoke("backup:flush-done").catch(() => undefined)
      })
    })

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      setDataChangedListener(null)
      offFlush()
    }
  }, [])

  return null
}
