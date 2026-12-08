import { useEffect } from "react"
import { closeReason } from "@/lib/close-guard"
import { desktopBridge } from "@/lib/desktop"

/**
 * Answers the main process when it is about to close the window: it runs the last-chance
 * work (saving a draft) and reports back the first reason closing should be confirmed.
 */
export function CloseGuardBridge() {
  useEffect(() => {
    let bridge
    try {
      bridge = desktopBridge()
    } catch {
      return
    }
    return bridge.on("app:close-request", () => {
      void closeReason()
        .then((reason) => bridge.invoke("app:close-reason", { reason }))
        .catch(() => bridge.invoke("app:close-reason", { reason: null }).catch(() => undefined))
    })
  }, [])

  return null
}
