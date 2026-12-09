"use client"

import { useEffect, useState, useRef } from "react"
import { collectBackup, downloadBackupFile, saveBackupToFolder } from "@/lib/backup-export"
import { normalizeBackup, prepareRestorePayload, type BackupData } from "@/lib/backup"
import { restoreBackup } from "@/lib/backup-restore"
import { desktopBridge } from "@/lib/desktop"
import { LATEST_BACKUP_NAME, type FolderBackupSettings } from "@/lib/folder-backup"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Download, Upload, AlertTriangle, Loader2 } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Page, PageHeader } from "@/components/page-layout"
import { SettingsNav } from "@/components/settings-nav"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { toast } from "sonner"

export function BackupSection() {
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [importSummary, setImportSummary] = useState<BackupData | null>(null)
  const [folderSettings, setFolderSettings] = useState<FolderBackupSettings | null>(null)
  const [folderBusy, setFolderBusy] = useState<"pick" | "write" | "read" | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let bridge
    try {
      bridge = desktopBridge()
    } catch {
      return
    }
    void bridge
      .invoke("backup:settings")
      .then((settings) => setFolderSettings(settings as FolderBackupSettings))
      .catch(() => setFolderSettings(null))
  }, [])

  async function handleRevealFolder() {
    try {
      await desktopBridge().invoke("backup:reveal")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open the backup folder")
    }
  }

  async function handlePickFolder() {
    setFolderBusy("pick")
    try {
      const settings = (await desktopBridge().invoke("backup:pick")) as FolderBackupSettings
      setFolderSettings(settings)
      if (settings.custom) toast.success("Backup folder saved")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not choose a folder")
    } finally {
      setFolderBusy(null)
    }
  }

  async function handleClearFolder() {
    const settings = (await desktopBridge().invoke("backup:clear")) as FolderBackupSettings
    setFolderSettings(settings)
    toast.success("Backups use the app folder again")
  }

  async function handleFolderAutosave(enabled: boolean) {
    const settings = (await desktopBridge().invoke("backup:autosave", { enabled })) as FolderBackupSettings
    setFolderSettings(settings)
  }

  async function handleWriteFolder() {
    setFolderBusy("write")
    try {
      const result = await saveBackupToFolder()
      if (result.skipped) {
        toast.message("Backup kept", {
          description: "This computer has no data, so the existing snapshot was left alone.",
        })
        return
      }
      toast.success(`Saved ${LATEST_BACKUP_NAME}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not write the backup")
    } finally {
      setFolderBusy(null)
    }
  }

  async function handleReadFolder() {
    setFolderBusy("read")
    try {
      const result = (await desktopBridge().invoke("backup:read")) as { json: string | null }
      if (!result.json) {
        toast.error("Nothing saved in that folder yet")
        return
      }
      const data = normalizeBackup(JSON.parse(result.json))
      if (!data) {
        toast.error("That file is not valid")
        return
      }
      setImportSummary({ ...data, payload: prepareRestorePayload(data.payload) })
      setConfirmOpen(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read the folder")
    } finally {
      setFolderBusy(null)
    }
  }

  async function handleExport() {
    setExporting(true)
    try {
      downloadBackupFile(await collectBackup())
      toast.success("File exported")
    } catch (err) {
      toast.error("Export failed: " + String(err))
    } finally {
      setExporting(false)
    }
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.name.endsWith(".json")) {
      toast.error("Please select a valid JSON file")
      return
    }

    const reader = new FileReader()
    reader.onload = (ev) => {
      try {
        const raw = JSON.parse(ev.target?.result as string) as unknown
        const data = normalizeBackup(raw)
        if (!data) {
          toast.error("Invalid file format")
          return
        }
        setImportSummary({
          ...data,
          payload: prepareRestorePayload(data.payload),
        })
        setConfirmOpen(true)
      } catch {
        toast.error("Failed to parse the file")
      }
    }
    reader.readAsText(file)
    e.target.value = ""
  }

  async function handleImport() {
    if (!importSummary) return
    setConfirmOpen(false)
    setImporting(true)

    try {
      await restoreBackup(importSummary)
      toast.success("Data imported. Reloading…")
      window.location.reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setImporting(false)
    }
  }

  return (
    <Page>
      <PageHeader title="Settings" tabs={<SettingsNav />} />

      <section className="compact-card divide-y">
        <h2 className="px-4 py-3 text-sm font-medium">On this computer</h2>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <Label htmlFor="folder-autosave" className="text-sm font-normal">
              Save a backup automatically
            </Label>
            <p className="text-sm text-muted-foreground">
              {folderSettings?.autosave === false
                ? "Only when you choose Save a copy now."
                : "A few seconds after a change, and again when the window closes."}
            </p>
          </div>
          <Switch
            id="folder-autosave"
            checked={folderSettings?.autosave ?? true}
            onCheckedChange={(enabled) => void handleFolderAutosave(enabled)}
          />
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm">Backup folder</p>
            <p className="truncate text-sm text-muted-foreground" title={folderSettings?.folder}>
              {folderSettings?.folder ?? "Loading…"}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" size="sm" onClick={() => void handleRevealFolder()}>
              Show
            </Button>
            {folderSettings?.custom ? (
              <Button variant="outline" size="sm" onClick={() => void handleClearFolder()}>
                Use app folder
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => void handlePickFolder()} disabled={folderBusy === "pick"}>
              {folderBusy === "pick" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Choose
            </Button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm">Latest copy</p>
            <p className="text-sm text-muted-foreground">
              Saved as {LATEST_BACKUP_NAME}. Restoring replaces everything on this computer.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" size="sm" onClick={() => void handleWriteFolder()} disabled={folderBusy === "write"}>
              {folderBusy === "write" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Save a copy now
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleReadFolder()} disabled={folderBusy === "read"}>
              {folderBusy === "read" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Restore
            </Button>
          </div>
        </div>
      </section>

      <section className="compact-card divide-y">
        <h2 className="px-4 py-3 text-sm font-medium">Move to another computer</h2>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div>
            <p className="text-sm">Export a file</p>
            <p className="text-sm text-muted-foreground">A JSON file with everything stored here.</p>
          </div>
          <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting}>
            {exporting ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            Export
          </Button>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div>
            <p className="text-sm">Import a file</p>
            <p className="text-sm text-muted-foreground">Replaces everything currently stored on this computer.</p>
          </div>
          <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleFileSelect} />
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={importing}>
            {importing ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
            Choose file
          </Button>
        </div>
      </section>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-warning-foreground" />
              Confirm Import
            </DialogTitle>
            <DialogDescription>
              This will <strong>replace all existing data</strong> with the file contents. This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>

          {importSummary && (
            <div className="rounded-lg border bg-muted/30 p-4">
              <p className="mb-2 text-sm font-medium text-foreground">File contents:</p>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Servers</span>
                  <Badge variant="secondary">{importSummary.payload.smtpConfigs.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Senders</span>
                  <Badge variant="secondary">{importSummary.payload.senders.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Lists</span>
                  <Badge variant="secondary">{importSummary.payload.emailLists.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Contacts</span>
                  <Badge variant="secondary">{importSummary.payload.contacts.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Messages</span>
                  <Badge variant="secondary">{importSummary.payload.newsletters.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Deliveries</span>
                  <Badge variant="secondary">{importSummary.payload.sendLogs.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Suppressed</span>
                  <Badge variant="secondary">{importSummary.payload.suppressedEmails.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Tags</span>
                  <Badge variant="secondary">{importSummary.payload.contactTags.length}</Badge>
                </div>
                <div className="flex items-center justify-between rounded bg-card px-3 py-1.5">
                  <span className="text-muted-foreground">Templates</span>
                  <Badge variant="secondary">{importSummary.payload.templates.length}</Badge>
                </div>
              </div>
              <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                <p>Exported: {new Date(importSummary.exportedAt).toLocaleString()}</p>
                <p>
                  Format v{importSummary.version} · App {importSummary.appVersion} · DB schema{" "}
                  {importSummary.dbSchemaVersion}
                </p>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleImport}>
              <Upload className="size-4" />
              Replace All Data
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
