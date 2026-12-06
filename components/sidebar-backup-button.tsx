"use client"

import { useCallback, useState } from "react"
import { HardDriveDownload, Loader2 } from "lucide-react"
import { collectBackup, downloadBackupFile } from "@/lib/backup-export"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

export function SidebarBackupButton({ className }: { className?: string }) {
  const [exporting, setExporting] = useState(false)

  const exportBackup = useCallback(async () => {
    if (exporting) return
    setExporting(true)
    try {
      downloadBackupFile(await collectBackup())
      toast.success("Backup saved")
    } catch (err) {
      toast.error("Export failed: " + String(err))
    } finally {
      setExporting(false)
    }
  }, [exporting])

  return (
    <button
      type="button"
      disabled={exporting}
      className={cn(
        "group flex w-full items-center gap-3 rounded-sm border border-sidebar-border bg-sidebar-accent/40 px-3 py-2.5 text-left outline-none transition-[background-color,border-color,transform] duration-200",
        "hover:border-sidebar-primary/45 hover:bg-sidebar-accent",
        "focus-visible:ring-2 focus-visible:ring-sidebar-ring/60",
        "active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60",
        className,
      )}
      onClick={() => void exportBackup()}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-[#1a1218] text-sidebar-foreground ring-1 ring-sidebar-border">
        {exporting ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <HardDriveDownload className="size-4" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium tracking-[-0.01em] text-sidebar-foreground">
          {exporting ? "Saving…" : "Save backup"}
        </span>
        <span className="block text-[11px] leading-snug text-sidebar-foreground/55">Download JSON file</span>
      </span>
    </button>
  )
}
