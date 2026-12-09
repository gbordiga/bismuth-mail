"use client"

import { useEffect, useState } from "react"
import { Link, usePathname } from "@/components/router-compat"
import { cn } from "@/lib/utils"
import { Users, Mail, Menu, X, Settings, Loader2, LifeBuoy, RefreshCw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { toast } from "sonner"
import { useChangelog } from "@/hooks/use-changelog"
import { desktopBridge } from "@/lib/desktop"
import { useSending } from "@/lib/sending-context"
import { ChangelogModal } from "@/components/changelog-modal"
import { AppUpdates } from "@/components/app-updates"
import { BackupRestorePrompt } from "@/components/backup-restore-prompt"
import { CloseGuardBridge } from "@/components/close-guard-bridge"
import { FolderBackupAutosave } from "@/components/folder-backup-autosave"
import { BismuthMark } from "@/components/bismuth-mark"
import { WindowTitleBar } from "@/components/window-titlebar"
import { OnboardingGuide, reopenOnboarding } from "@/components/onboarding-guide"
const navItems = [
  { id: "campaigns", label: "Mail", href: "/campaigns", icon: Mail },
  { id: "lists", label: "Lists", href: "/lists", icon: Users },
  { id: "deliverability", label: "Deliverability", href: "/deliverability", icon: ShieldCheck },
  { id: "settings", label: "Settings", href: "/smtp", icon: Settings },
] as const

const settingsHrefs = ["/smtp", "/senders", "/backup"]

export type NavSection = (typeof navItems)[number]["id"]

function getActiveSection(pathname: string): NavSection {
  if (settingsHrefs.some((href) => pathname === href || pathname.startsWith(`${href}/`))) return "settings"
  const item = navItems.find((entry) => pathname === entry.href || pathname.startsWith(`${entry.href}/`))
  return item?.id ?? "campaigns"
}

interface AppShellProps {
  children: React.ReactNode
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname()
  const activeSection = getActiveSection(pathname)
  const composing = pathname === "/campaigns/new" || /^\/campaigns\/[^/]+\/compose$/.test(pathname)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [changelogOpen, setChangelogOpen] = useState(false)
  const { sending, phase, sendProgress, activeNewsletterId } = useSending()
  const { versions, latestVersion, error: changelogError, hasFetched, reload } = useChangelog()

  useEffect(() => {
    if (changelogOpen) void reload()
  }, [changelogOpen, reload])

  const progressPct = sendProgress.total > 0
    ? ((sendProgress.sent + sendProgress.failed) / sendProgress.total) * 100
    : 0

  return (
    <div className="app-frame bg-background">
      <WindowTitleBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div className="fixed inset-x-0 bottom-0 top-(--window-titlebar-height) z-40 bg-foreground/20 lg:hidden" onClick={() => setMobileOpen(false)} />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "cabinet fixed top-(--window-titlebar-height) bottom-0 left-0 z-50 flex w-56 flex-col border-r transition-transform duration-200 lg:static lg:inset-auto lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center gap-3 border-b px-4 py-4">
          <BismuthMark className="text-sidebar-foreground" />
          <span className="font-display text-[1.35rem] leading-none tracking-[-0.03em]">Bismuth</span>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="ml-auto lg:hidden"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close sidebar"
                >
                  <X className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Close sidebar</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <nav className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3">
          <ul className="flex flex-col gap-0.5">
            {navItems.map((item) => {
              const Icon = item.icon
              const isActive = activeSection === item.id
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      "flex w-full items-center gap-2.5 border-l-2 px-3 py-1.5 text-sm transition-colors",
                      isActive
                        ? "border-film-rose font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    {item.label}
                    {item.id === "campaigns" && sending && (
                      <span className="ml-auto size-1.5 shrink-0 animate-pulse rounded-full bg-foreground" />
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>

          {sending && (
            <Link
              href={activeNewsletterId != null ? `/campaigns/${activeNewsletterId}/compose` : "/campaigns"}
              onClick={() => setMobileOpen(false)}
              className="mt-3 block w-full border p-3 text-left hover:bg-muted/50"
            >
              <div className="flex items-center gap-2 text-xs mb-1.5">
                <Loader2 className="size-3 animate-spin text-primary" />
                <span className="font-medium text-foreground">
                  {phase === "preparing" && "Preparing..."}
                  {phase === "checking-delivery" && "Checking the connection..."}
                  {phase === "sending" && "Sending..."}
                  {phase === "finishing" && "Finishing..."}
                </span>
              </div>
              {(phase === "sending" || phase === "finishing") && (
                <>
                  <Progress value={progressPct} className="h-1.5 mb-1" />
                  <p className="mb-1 text-[11px] text-muted-foreground">Keep Bismuth open</p>
                  <div className="text-[11px] text-muted-foreground">
                    {sendProgress.sent} / {sendProgress.total} sent
                    {sendProgress.failed > 0 && (
                      <span className="text-destructive"> · {sendProgress.failed} failed</span>
                    )}
                  </div>
                </>
              )}
              {phase === "checking-delivery" && (
                <div className="text-[11px] text-muted-foreground">
                  Verifying the connection...
                </div>
              )}
            </Link>
          )}
        </nav>
        <OnboardingGuide onNavigate={() => setMobileOpen(false)} />
        <div className="mt-auto border-t border-sidebar-border">
          <div className="flex items-center gap-0.5 px-2 py-1.5">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setChangelogOpen(true)}
                    className="mr-auto rounded-sm px-2 py-1 text-xs tabular-nums text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/60"
                  >
                    v{latestVersion}
                  </button>
                </TooltipTrigger>
                <TooltipContent>Release notes</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => {
                      void desktopBridge()
                        .invoke("update:check")
                        .then((result) => {
                          const info = result as { supported?: boolean } | null
                          if (!info?.supported) toast.message("Update checks run from an installed build")
                        })
                        .catch((error: unknown) => {
                          toast.error(error instanceof Error ? error.message : "Update check failed")
                        })
                    }}
                    aria-label="Check for updates"
                    className="inline-flex size-8 items-center justify-center rounded-sm text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/60"
                  >
                    <RefreshCw className="size-3.5" aria-hidden />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Check for updates</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => reopenOnboarding()}
                    aria-label="Show setup guide"
                    className="inline-flex size-8 items-center justify-center rounded-sm text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/60"
                  >
                    <LifeBuoy className="size-3.5" aria-hidden />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Setup guide</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col overflow-hidden">
        <header className="cabinet flex h-14 items-center gap-3 border-b px-4 lg:hidden">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(true)}
            aria-label="Open sidebar"
          >
            <Menu className="size-5" />
          </Button>
          <h1 className="font-display text-lg leading-none tracking-[-0.03em]">
            {navItems.find((n) => n.id === activeSection)?.label}
          </h1>
        </header>
        <main
          className={cn(
            "min-h-0 flex-1 px-4 lg:px-8",
            composing
              ? "flex flex-col overflow-hidden py-4 lg:py-5"
              : "overflow-x-hidden overflow-y-auto py-6 lg:py-8",
          )}
        >
          <div className={cn("mx-auto w-full max-w-4xl", composing && "flex min-h-0 flex-1 flex-col")}>{children}</div>
        </main>
      </div>
      </div>

      <FolderBackupAutosave />
      <BackupRestorePrompt />
      <CloseGuardBridge />
      <AppUpdates />
      <ChangelogModal
        open={changelogOpen}
        onOpenChange={setChangelogOpen}
        versions={versions}
        error={changelogError}
        hasFetched={hasFetched}
      />
    </div>
  )
}
