"use client"

import { useEffect, useState, useRef } from "react"
import { db } from "@/lib/db"
import {
  collectBackup,
  downloadBackupFile,
  isBackupWarnOnCloseEnabled,
  needsBackupPrompt,
  setBackupWarnOnClose,
} from "@/lib/backup-export"
import { normalizeBackup, prepareRestorePayload, type BackupData } from "@/lib/backup"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Download, Upload, AlertTriangle, Info, Loader2 } from "lucide-react"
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
  const [warnOnClose, setWarnOnClose] = useState(false)
  const [backupStale, setBackupStale] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setWarnOnClose(isBackupWarnOnCloseEnabled())
    setBackupStale(needsBackupPrompt())
  }, [])

  function handleWarnOnCloseChange(enabled: boolean) {
    setBackupWarnOnClose(enabled)
    setWarnOnClose(enabled)
  }

  async function handleExport() {
    setExporting(true)
    try {
      downloadBackupFile(await collectBackup())
      setBackupStale(false)
      toast.success("Backup exported successfully")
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
      toast.error("Please select a valid JSON backup file")
      return
    }

    const reader = new FileReader()
    reader.onload = (ev) => {
      try {
        const raw = JSON.parse(ev.target?.result as string) as unknown
        const data = normalizeBackup(raw)
        if (!data) {
          toast.error("Invalid backup file format")
          return
        }
        setImportSummary({
          ...data,
          payload: prepareRestorePayload(data.payload),
        })
        setConfirmOpen(true)
      } catch {
        toast.error("Failed to parse backup file")
      }
    }
    reader.readAsText(file)
    e.target.value = ""
  }

  async function handleImport() {
    if (!importSummary) return
    setConfirmOpen(false)
    setImporting(true)

    const tables = [
      db.smtpConfigs,
      db.senders,
      db.emailLists,
      db.contacts,
      db.newsletters,
      db.sendLogs,
      db.suppressedEmails,
      db.contactTags,
      db.templates,
    ]
    const snapshot = {
      smtpConfigs: await db.smtpConfigs.toArray(),
      senders: await db.senders.toArray(),
      emailLists: await db.emailLists.toArray(),
      contacts: await db.contacts.toArray(),
      newsletters: await db.newsletters.toArray(),
      sendLogs: await db.sendLogs.toArray(),
      suppressedEmails: await db.suppressedEmails.toArray(),
      contactTags: await db.contactTags.toArray(),
      templates: await db.templates.toArray(),
    }
    const payload = prepareRestorePayload(importSummary.payload)

    try {
      await db.transaction("rw", tables, async () => {
        await Promise.all(tables.map((table) => table.clear()))
        await db.smtpConfigs.bulkAdd(payload.smtpConfigs as Parameters<typeof db.smtpConfigs.bulkAdd>[0])
        await db.senders.bulkAdd(payload.senders as Parameters<typeof db.senders.bulkAdd>[0])
        await db.emailLists.bulkAdd(payload.emailLists as Parameters<typeof db.emailLists.bulkAdd>[0])
        await db.contacts.bulkAdd(payload.contacts as Parameters<typeof db.contacts.bulkAdd>[0])
        await db.newsletters.bulkAdd(payload.newsletters as Parameters<typeof db.newsletters.bulkAdd>[0])
        await db.sendLogs.bulkAdd(payload.sendLogs as Parameters<typeof db.sendLogs.bulkAdd>[0])
        if (payload.suppressedEmails.length > 0) {
          await db.suppressedEmails.bulkAdd(
            payload.suppressedEmails as Parameters<typeof db.suppressedEmails.bulkAdd>[0],
          )
        }
        if (payload.contactTags.length > 0) {
          await db.contactTags.bulkAdd(payload.contactTags as Parameters<typeof db.contactTags.bulkAdd>[0])
        }
        if (payload.templates.length > 0) {
          await db.templates.bulkAdd(payload.templates as Parameters<typeof db.templates.bulkAdd>[0])
        }
      })

      toast.success("Backup imported successfully. Reloading…")
      window.location.reload()
    } catch (err) {
      try {
        await db.transaction("rw", tables, async () => {
          await Promise.all(tables.map((table) => table.clear()))
          await db.smtpConfigs.bulkAdd(snapshot.smtpConfigs)
          await db.senders.bulkAdd(snapshot.senders)
          await db.emailLists.bulkAdd(snapshot.emailLists)
          await db.contacts.bulkAdd(snapshot.contacts)
          await db.newsletters.bulkAdd(snapshot.newsletters)
          await db.sendLogs.bulkAdd(snapshot.sendLogs)
          if (snapshot.suppressedEmails.length > 0) {
            await db.suppressedEmails.bulkAdd(snapshot.suppressedEmails)
          }
          if (snapshot.contactTags.length > 0) {
            await db.contactTags.bulkAdd(snapshot.contactTags)
          }
          if (snapshot.templates.length > 0) {
            await db.templates.bulkAdd(snapshot.templates)
          }
        })
        toast.error("Import failed and the previous data was restored: " + String(err))
      } catch (restoreErr) {
        toast.error("Import failed and rollback also failed: " + String(restoreErr))
      }
    } finally {
      setImporting(false)
    }
  }

  return (
    <Page>
      <PageHeader title="Settings" tabs={<SettingsNav />} />

      <div className="grid gap-5 md:grid-cols-2">
        <Card className="compact-card shadow-none">
          <CardContent className="flex flex-col items-center gap-4 p-6">
            <div className="empty-state-icon">
              <Download className="size-7" />
            </div>
            <div className="text-center">
              <CardTitle className="mb-1 text-base">Export Backup</CardTitle>
              <CardDescription>
                Download a JSON file with all your data. This file can be used to restore your setup on any browser.
              </CardDescription>
            </div>
            <Button onClick={handleExport} disabled={exporting} className="w-full">
              {exporting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Exporting...
                </>
              ) : (
                <>
                  <Download className="size-4" />
                  Export All Data
                </>
              )}
            </Button>
          </CardContent>
        </Card>

        <Card className="compact-card shadow-none">
          <CardContent className="flex flex-col items-center gap-4 p-6">
            <div className="empty-state-icon bg-warning/10 text-warning-foreground">
              <Upload className="size-7" />
            </div>
            <div className="text-center">
              <CardTitle className="mb-1 text-base">Import Backup</CardTitle>
              <CardDescription>
                Restore all data from a previously exported JSON file. This will replace all current data.
              </CardDescription>
            </div>
            <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleFileSelect} />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importing} className="w-full">
              {importing ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <Upload className="size-4" />
                  Select Backup File
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card className="compact-card shadow-none">
        <CardContent className="settings-section">
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="backup-warn-close" className="settings-section-title">
                Warn when closing the tab
              </Label>
              <p className="text-sm text-muted-foreground">
                If enabled, the browser may ask you to stay when you have local changes and no export since those changes.
                Off by default.
              </p>
              {backupStale && (
                <p className="text-sm text-warning-foreground">
                  You have changes that are not covered by your last export — consider downloading a backup.
                </p>
              )}
            </div>
            <Switch
              id="backup-warn-close"
              checked={warnOnClose}
              onCheckedChange={handleWarnOnCloseChange}
              aria-label="Warn when closing the tab without a recent backup"
            />
          </div>
        </CardContent>
      </Card>

      <Alert className="bg-muted/20">
        <Info />
        <AlertTitle>About data storage</AlertTitle>
        <AlertDescription>
          <p>
            All your data is stored locally in your browser using IndexedDB. Data does not leave your device unless you
            explicitly send emails.
          </p>
          <p>Use the export feature to create backups before clearing browser data or switching devices.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge variant="outline">Servers</Badge>
            <Badge variant="outline">Senders</Badge>
            <Badge variant="outline">Lists</Badge>
            <Badge variant="outline">Contacts</Badge>
            <Badge variant="outline">Messages</Badge>
            <Badge variant="outline">Deliveries</Badge>
            <Badge variant="outline">Suppressed emails</Badge>
            <Badge variant="outline">Tags</Badge>
            <Badge variant="outline">Templates</Badge>
          </div>
        </AlertDescription>
      </Alert>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-warning-foreground" />
              Confirm Import
            </DialogTitle>
            <DialogDescription>
              This will <strong>replace all existing data</strong> with the backup contents. This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>

          {importSummary && (
            <div className="rounded-lg border bg-muted/30 p-4">
              <p className="mb-2 text-sm font-medium text-foreground">Backup contents:</p>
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
                  Backup format v{importSummary.version} · App {importSummary.appVersion} · DB schema{" "}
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
