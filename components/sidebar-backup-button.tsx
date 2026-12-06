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
  const [folder, setFolder] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let bridge
    try {
      bridge = desktopBridge()
    } catch {
      setFolder(null)
      setReady(true)
      return
    }
    void bridge
      .invoke("backup:settings")
      .then((settings) => setFolder((settings as FolderBackupSettings).folder))
      .catch(() => setFolder(null))
      .finally(() => setReady(true))
  }, [])

  const saveToFolder = useCallback(async () => {
    if (saving) return
    setSaving(true)
    try {
      let settings = (await desktopBridge().invoke("backup:settings")) as FolderBackupSettings
      if (!settings.folder) {
        settings = (await desktopBridge().invoke("backup:pick")) as FolderBackupSettings
        setFolder(settings.folder)
        if (!settings.folder) return
      }
      await saveBackupToFolder()
      setFolder(settings.folder)
      toast.success("Saved to folder")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save to the folder")
    } finally {
      setSaving(false)
    }
  }, [saving])

  const hint = !ready ? "Folder" : folder ? folderName(folder) : "Choose a folder"

  return (
    <button
      type="button"
      disabled={saving}
      title={folder ?? "Choose a folder, then save there"}
      className={cn(
        "flex w-full items-center gap-2.5 px-3 py-2.5 text-left outline-none transition-colors",
        "hover:bg-sidebar-accent",
        "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring/60",
        "disabled:pointer-events-none disabled:opacity-60",
        className,
      )}
      onClick={() => void saveToFolder()}
    >
      {saving ? (
        <Loader2 className="size-4 shrink-0 animate-spin text-sidebar-foreground/80" aria-hidden />
      ) : (
        <FolderOpen className="size-4 shrink-0 text-sidebar-foreground/80" aria-hidden />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium tracking-[-0.01em] text-sidebar-foreground">
          {saving ? "Saving…" : "Save backup"}
        </span>
        <span className="block truncate text-[11px] leading-snug text-muted-foreground">{hint}</span>
      </span>
    </button>
  )
}
