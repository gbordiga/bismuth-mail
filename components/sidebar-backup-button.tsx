"use client"

import { useCallback, useEffect, useState } from "react"
import { FolderOpen, Loader2 } from "lucide-react"
import { saveBackupToFolder } from "@/lib/backup-export"
import { desktopBridge } from "@/lib/desktop"
import { type FolderBackupSettings } from "@/lib/folder-backup"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

function folderName(folder: string) {
  const parts = folder.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] || folder
}

export function SidebarBackupButton({ className }: { className?: string }) {
  const [saving, setSaving] = useState(false)
  const [settings, setSettings] = useState<FolderBackupSettings | null>(null)

  useEffect(() => {
    let bridge
    try {
      bridge = desktopBridge()
    } catch {
      return
    }
    void bridge
      .invoke("backup:settings")
      .then((next) => setSettings(next as FolderBackupSettings))
      .catch(() => setSettings(null))
  }, [])

  const saveNow = useCallback(async () => {
    if (saving) return
    setSaving(true)
    try {
      const result = await saveBackupToFolder()
      if (result.skipped) {
        toast.message("Backup kept", {
          description: "This computer has no data, so the existing snapshot was left alone.",
        })
        return
      }
      toast.success("Backup saved", {
        description: result.folder ? folderName(result.folder) : undefined,
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the backup")
    } finally {
      setSaving(false)
    }
  }, [saving])

  const reveal = useCallback(async () => {
    try {
      await desktopBridge().invoke("backup:reveal")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open the backup folder")
    }
  }, [])

  const hint = !settings
    ? "Loading…"
    : settings.autosave
      ? `Automatic · ${settings.custom ? folderName(settings.folder) : "app data"}`
      : `Manual · ${settings.custom ? folderName(settings.folder) : "app data"}`

  return (
    <div className={cn("flex items-stretch", className)}>
      <button
        type="button"
        disabled={saving}
        title={settings ? settings.folder : "Backup folder"}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-3 text-left outline-none transition-colors",
          "hover:bg-sidebar-accent",
          "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring/60",
          "disabled:pointer-events-none disabled:opacity-60",
        )}
        onClick={() => void saveNow()}
      >
        {saving ? (
          <Loader2 className="size-4 shrink-0 animate-spin text-sidebar-foreground/80" aria-hidden />
        ) : (
          <FolderOpen className="size-4 shrink-0 text-sidebar-foreground/80" aria-hidden />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium tracking-[-0.01em] text-sidebar-foreground">
            {saving ? "Saving…" : "Backup"}
          </span>
          <span className="block truncate text-[11px] leading-snug text-muted-foreground">{hint}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => void reveal()}
        aria-label="Show backup folder"
        title="Show backup folder"
        className="grid w-9 shrink-0 place-items-center text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring/60"
      >
        <FolderOpen className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}
