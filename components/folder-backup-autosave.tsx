import { useEffect } from "react"
import { setDataChangedListener } from "@/lib/backup-state"
import { collectBackup } from "@/lib/backup-export"
import { desktopBridge } from "@/lib/desktop"

const DEBOUNCE_MS = 45_000

export function FolderBackupAutosave() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    setDataChangedListener(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void (async () => {
          try {
            const settings = (await desktopBridge().invoke("backup:settings")) as { folder: string | null; autosave: boolean }
            if (!settings.folder || !settings.autosave) return
            const json = JSON.stringify(await collectBackup())
            await desktopBridge().invoke("backup:write", { json })
          } catch (error) {
            console.warn("[bismuth] Folder backup failed:", error)
          }
        })()
      }, DEBOUNCE_MS)
    })
    return () => {
      if (timer) clearTimeout(timer)
      setDataChangedListener(null)
    }
  }, [])
  return null
}
