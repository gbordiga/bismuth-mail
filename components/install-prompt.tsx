"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { ArrowDownToLine, Share, X } from "lucide-react"
import { BismuthMark } from "@/components/bismuth-mark"
import { Button } from "@/components/ui/button"
import {
  dismissInstallPrompt,
  isIosSafari,
  isStandaloneDisplay,
  wasInstallDismissedRecently,
  type BeforeInstallPromptEvent,
} from "@/lib/pwa"
import { cn } from "@/lib/utils"

type InstallPromptProps = {
  /** Compact control for the sidebar when an install is available */
  variant?: "banner" | "nav"
  className?: string
}

function useIsClient() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
}

function useIsStandalone() {
  return useSyncExternalStore(
    (onStoreChange) => {
      const media = window.matchMedia("(display-mode: standalone)")
      media.addEventListener("change", onStoreChange)
      window.addEventListener("appinstalled", onStoreChange)
      return () => {
        media.removeEventListener("change", onStoreChange)
        window.removeEventListener("appinstalled", onStoreChange)
      }
    },
    () => isStandaloneDisplay(),
    () => false,
  )
}

function useInstallAvailability() {
  const ready = useIsClient()
  const standalone = useIsStandalone()
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [iosHint, setIosHint] = useState(false)
  const [bannerOpen, setBannerOpen] = useState(false)
  const [justInstalled, setJustInstalled] = useState(false)
  const installed = standalone || justInstalled

  useEffect(() => {
    if (standalone) return

    const onBeforeInstall = (event: Event) => {
      event.preventDefault()
      setDeferred(event as BeforeInstallPromptEvent)
      if (!wasInstallDismissedRecently()) setBannerOpen(true)
    }

    const onInstalled = () => {
      setJustInstalled(true)
      setBannerOpen(false)
      setDeferred(null)
    }

    const onShowInstall = () => {
      if (isIosSafari()) setIosHint(true)
      setBannerOpen(true)
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstall)
    window.addEventListener("appinstalled", onInstalled)
    window.addEventListener("bismuth-show-install", onShowInstall)

    if (isIosSafari() && !wasInstallDismissedRecently()) {
      const timer = window.setTimeout(() => {
        setIosHint(true)
        setBannerOpen(true)
      }, 2500)
      return () => {
        window.clearTimeout(timer)
        window.removeEventListener("beforeinstallprompt", onBeforeInstall)
        window.removeEventListener("appinstalled", onInstalled)
        window.removeEventListener("bismuth-show-install", onShowInstall)
      }
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall)
      window.removeEventListener("appinstalled", onInstalled)
      window.removeEventListener("bismuth-show-install", onShowInstall)
    }
  }, [standalone])

  const dismiss = useCallback(() => {
    dismissInstallPrompt()
    setBannerOpen(false)
  }, [])

  const install = useCallback(async () => {
    if (!deferred) return
    await deferred.prompt()
    const choice = await deferred.userChoice
    setDeferred(null)
    if (choice.outcome === "accepted") {
      setBannerOpen(false)
      setJustInstalled(true)
    } else {
      dismiss()
    }
  }, [deferred, dismiss])

  return { deferred, iosHint, bannerOpen, installed, ready, dismiss, install, setIosHint }
}

export function InstallPrompt({ variant = "banner", className }: InstallPromptProps) {
  const { deferred, iosHint, bannerOpen, installed, ready, dismiss, install, setIosHint } = useInstallAvailability()

  if (installed) return null

  if (variant === "nav") {
    const ios = ready && isIosSafari()
    if (!deferred && !ios) return null

    return (
      <button
        type="button"
        className={cn(
          "group flex w-full items-center gap-3 rounded-sm border border-sidebar-border bg-sidebar-accent/40 px-3 py-2.5 text-left outline-none transition-[background-color,border-color,transform] duration-200",
          "hover:border-sidebar-primary/45 hover:bg-sidebar-accent",
          "focus-visible:ring-2 focus-visible:ring-sidebar-ring/60",
          "active:scale-[0.99]",
          className,
        )}
        onClick={() => {
          if (deferred) {
            void install()
            return
          }
          setIosHint(true)
          window.dispatchEvent(new Event("bismuth-show-install"))
        }}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-[#1a1218] text-sidebar-foreground ring-1 ring-sidebar-border">
          <BismuthMark className="size-5" decorative />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium tracking-[-0.01em] text-sidebar-foreground">Install app</span>
          <span className="block text-[11px] leading-snug text-sidebar-foreground/55">
            {ios ? "Add to Home Screen" : "Open like a native app"}
          </span>
        </span>
        <ArrowDownToLine
          className="size-4 shrink-0 text-sidebar-primary opacity-80 transition-opacity group-hover:opacity-100"
          aria-hidden
        />
      </button>
    )
  }

  if (!bannerOpen) return null

  return (
    <div
      role="dialog"
      aria-label="Install Bismuth Mail"
      className={cn(
        "fixed inset-x-4 bottom-4 z-50 mx-auto max-w-sm overflow-hidden rounded-sm border bg-card text-card-foreground shadow-[0_18px_50px_-24px_rgba(36,24,32,0.55)] sm:inset-x-auto sm:right-6 sm:left-auto",
        "animate-in fade-in-0 slide-in-from-bottom-3 duration-300",
        className,
      )}
    >
      <div className="flex items-stretch">
        <div className="flex w-16 shrink-0 items-center justify-center bg-[#241820] text-[#EDE6E0]">
          <BismuthMark className="size-8" decorative />
        </div>
        <div className="min-w-0 flex-1 p-3.5 pr-2">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-display text-[1.05rem] leading-tight tracking-[-0.02em]">Install Bismuth</p>
              {iosHint ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Tap <Share className="mx-0.5 inline size-3 align-text-bottom" aria-hidden /> Share, then{" "}
                  <span className="text-foreground">Add to Home Screen</span>.
                </p>
              ) : (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  A proper app window — mail stays in this browser.
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 text-muted-foreground"
              onClick={dismiss}
              aria-label="Dismiss"
            >
              <X className="size-3.5" />
            </Button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            {deferred ? (
              <Button type="button" size="sm" className="h-8 flex-1" onClick={() => void install()}>
                <ArrowDownToLine className="size-3.5" />
                Install
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant={deferred ? "ghost" : "outline"}
              className={cn("h-8", deferred ? undefined : "flex-1")}
              onClick={dismiss}
            >
              {deferred ? "Not now" : "Got it"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
