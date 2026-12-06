"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { Link } from "@/components/router-compat"
import { liveQuery } from "dexie"
import { db } from "@/lib/db"
import { Check, Mail, PenLine, Send, Server, Users, X, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

const STORAGE_KEY = "bismuth-onboarding-dismissed"
const VISIBILITY_EVENT = "bismuth-onboarding-visibility"

export function reopenOnboarding() {
  window.localStorage.removeItem(STORAGE_KEY)
  window.dispatchEvent(new Event(VISIBILITY_EVENT))
}

function subscribeVisibility(onChange: () => void) {
  window.addEventListener(VISIBILITY_EVENT, onChange)
  return () => window.removeEventListener(VISIBILITY_EVENT, onChange)
}

function getDismissed() {
  return window.localStorage.getItem(STORAGE_KEY) === "1"
}

interface SetupProgress {
  smtp: boolean
  sender: boolean
  list: boolean
  campaign: boolean
  send: boolean
}

async function loadSetupProgress(): Promise<SetupProgress> {
  const [smtpCount, senderCount, listCount, contactCount, campaignCount, sentCount] = await Promise.all([
    db.smtpConfigs.count(),
    db.senders.count(),
    db.emailLists.count(),
    db.contacts.count(),
    db.newsletters.count(),
    db.newsletters.where("status").anyOf("sent", "sent_with_errors").count(),
  ])
  return {
    smtp: smtpCount > 0,
    sender: senderCount > 0,
    list: listCount > 0 && contactCount > 0,
    campaign: campaignCount > 0,
    send: sentCount > 0,
  }
}

export function OnboardingGuide({ onNavigate }: { onNavigate?: () => void }) {
  const dismissed = useSyncExternalStore(subscribeVisibility, getDismissed, () => true)
  const [progress, setProgress] = useState<SetupProgress | null>(null)
  const [forced, setForced] = useState(false)

  useEffect(() => {
    const subscription = liveQuery(loadSetupProgress).subscribe({
      next: setProgress,
    })
    const onVisibility = () => {
      setForced(!getDismissed())
    }
    window.addEventListener(VISIBILITY_EVENT, onVisibility)
    return () => {
      subscription.unsubscribe()
      window.removeEventListener(VISIBILITY_EVENT, onVisibility)
    }
  }, [])

  if (dismissed || !progress) return null

  const steps: Array<{
    key: string
    done: boolean
    href: string
    label: string
    icon: LucideIcon
  }> = [
    { key: "smtp", done: progress.smtp, href: "/smtp", label: "Add an SMTP server", icon: Server },
    { key: "sender", done: progress.sender, href: "/senders", label: "Create a sender profile", icon: Mail },
    { key: "list", done: progress.list, href: "/lists", label: "Add a list with contacts", icon: Users },
    { key: "campaign", done: progress.campaign, href: "/campaigns/new", label: "Write a message", icon: PenLine },
    { key: "send", done: progress.send, href: "/campaigns", label: "Send your first message", icon: Send },
  ]

  const doneCount = steps.filter((step) => step.done).length
  const allDone = doneCount === steps.length
  if (allDone && !forced) return null
  const currentIndex = steps.findIndex((step) => !step.done)

  function dismiss() {
    window.localStorage.setItem(STORAGE_KEY, "1")
    window.dispatchEvent(new Event(VISIBILITY_EVENT))
  }

  return (
    <section className="border-t px-3 py-3" aria-label={allDone ? "Setup complete" : "Get started"}>
      <div className="mb-1 flex items-center gap-2 px-2">
        <p className="text-xs font-medium">{allDone ? "Setup complete" : "Get started"}</p>
        <p className="text-[11px] text-muted-foreground">
          {doneCount}/{steps.length}
        </p>
        <button
          type="button"
          aria-label="Dismiss setup guide"
          onClick={dismiss}
          className="ml-auto text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <ol className="flex flex-col">
        {steps.map((step, index) => {
          const current = index === currentIndex
          const Icon = step.icon
          return (
            <li key={step.key}>
              <Link
                href={step.href}
                aria-current={current ? "step" : undefined}
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-2 border-l-2 px-2 py-1.5 text-[13px]",
                  current
                    ? "border-film-rose font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {step.done ? <Check className="size-3.5 shrink-0" /> : <Icon className="size-3.5 shrink-0" />}
                <span className="truncate">{step.label}</span>
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
