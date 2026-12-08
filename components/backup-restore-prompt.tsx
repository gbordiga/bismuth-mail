import { useEffect, useState } from "react"
import { DatabaseBackup, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { normalizeBackup, type BackupData } from "@/lib/backup"
import { backupRowCount, hasLocalData, restoreBackup } from "@/lib/backup-restore"
import { dismissRestore, isRestoreDismissed } from "@/lib/backup-state"
import { desktopBridge } from "@/lib/desktop"
import { LATEST_BACKUP_NAME } from "@/lib/folder-backup"
import { usePathname } from "@/components/router-compat"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

function plural(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`
}

/**
 * Offers the snapshot in the backup folder when this computer holds no data, which is what
 * a fresh install or a cleared profile looks like. Nothing is restored without a click.
 */
export function BackupRestorePrompt() {
  const pathname = usePathname()
  const [candidate, setCandidate] = useState<BackupData | null>(null)
  const [open, setOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        if (await hasLocalData()) return
        const result = (await desktopBridge().invoke("backup:read")) as { json: string | null }
        if (cancelled || !result?.json) return
        const data = normalizeBackup(JSON.parse(result.json))
        if (cancelled || !data || backupRowCount(data.payload) === 0) return
        if (isRestoreDismissed(data.exportedAt)) return
        setCandidate(data)
        setOpen(true)
      } catch (error) {
        console.warn("[bismuth] Could not read the backup folder:", error)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  function handleStartFresh() {
    if (candidate) dismissRestore(candidate.exportedAt)
    setOpen(false)
  }

  async function handleRestore() {
    if (!candidate) return
    setRestoring(true)
    try {
      await restoreBackup(candidate)
      setOpen(false)
      toast.success("Backup restored. Reloading…")
      window.location.reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore the backup")
      setRestoring(false)
    }
  }

  if (!candidate) return null

  const rows = backupRowCount(candidate.payload)

  return (
    <Dialog
      // Settings → Data shows the same snapshot with Restore, so the popup would only repeat it.
      open={open && pathname !== "/backup"}
      onOpenChange={(next) => (next ? setOpen(true) : handleStartFresh())}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <DatabaseBackup className="size-5 text-muted-foreground" aria-hidden />
            Restore your backup?
          </DialogTitle>
          <DialogDescription>
            This computer has no data, but a backup of {plural(rows, "record")} is waiting in the backup folder.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1 rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
          <p>
            <code className="text-xs">{LATEST_BACKUP_NAME}</code>
          </p>
          <p>Saved {new Date(candidate.exportedAt).toLocaleString()}</p>
          <p>
            {plural(candidate.payload.contacts.length, "contact")} ·{" "}
            {plural(candidate.payload.newsletters.length, "message")} ·{" "}
            {plural(candidate.payload.templates.length, "template")}
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleStartFresh} disabled={restoring}>
            Start fresh
          </Button>
          <Button onClick={() => void handleRestore()} disabled={restoring}>
            {restoring ? <Loader2 className="size-4 animate-spin" /> : <DatabaseBackup className="size-4" />}
            Restore
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
