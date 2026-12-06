import { useEffect } from "react"
import { toast } from "sonner"
import { desktopBridge } from "@/lib/desktop"

export function AppUpdates() {
  useEffect(() => {
    let bridge: ReturnType<typeof desktopBridge>
    try {
      bridge = desktopBridge()
    } catch {
      return
    }
    const offAvailable = bridge.on("update:available", (payload) => {
      const version = (payload as { version?: string } | undefined)?.version
      toast("Update available", {
        description: version ? `Version ${version} is ready to download.` : "A new version is ready to download.",
        action: {
          label: "Download",
          onClick: () => {
            void bridge.invoke("update:download")
          },
        },
      })
    })
    const offDownloaded = bridge.on("update:downloaded", () => {
      toast("Update downloaded", {
        description: "Restart Bismuth Mail to finish installing.",
        action: {
          label: "Restart",
          onClick: () => {
            void bridge.invoke("update:install")
          },
        },
      })
    })
    const offError = bridge.on("update:error", (payload) => {
      const message = (payload as { message?: string } | undefined)?.message
      if (message) console.warn("[bismuth] updater:", message)
    })
    return () => {
      offAvailable()
      offDownloaded()
      offError()
    }
  }, [])
  return null
}
