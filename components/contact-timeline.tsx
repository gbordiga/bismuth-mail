"use client"

import { useEffect, useState } from "react"
import { CheckCircle2, Clock, History, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { loadContactTimeline, type ContactTimeline } from "@/lib/repositories/timeline-repository"

function formatWhen(value: Date | null): string {
  if (!value) return "Not recorded"
  return value.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

/**
 * Every send this address has received. The lists row is where an operator asks "has this
 * person heard from us, and did it reach them?", so the answer is one click away.
 *
 * "Last contact" is derived from these same log rows, never stored on the contact: a stored
 * value would be wrong the moment a send wrote a log without updating it, and this cannot.
 */
export function ContactTimelineDialog({
  email,
  onOpenChange,
}: {
  email: string | null
  onOpenChange: (open: boolean) => void
}) {
  // Both the rows and the address they belong to live in one state, so a dialog reopened for a
  // different contact cannot show the previous person's history while the query is in flight.
  const [loaded, setLoaded] = useState<{ email: string; timeline: ContactTimeline } | null>(null)

  useEffect(() => {
    if (!email) return
    let cancelled = false
    void loadContactTimeline(email).then((timeline) => {
      if (!cancelled) setLoaded({ email, timeline })
    })
    return () => {
      cancelled = true
    }
  }, [email])

  const timeline = loaded?.email === email ? loaded.timeline : null

  return (
    <Dialog open={email != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Delivery timeline</DialogTitle>
          <DialogDescription>
            Every send addressed to <span className="font-mono">{email}</span>, newest first.
          </DialogDescription>
        </DialogHeader>

        {timeline == null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : timeline.entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has been sent to this address yet.</p>
        ) : (
          <>
            <p className="inline-hint">
              <History className="size-3.5" aria-hidden />
              Last contact {formatWhen(timeline.lastContactAt)} · {timeline.deliveredCount} delivered
              {timeline.failedCount > 0 ? ` · ${timeline.failedCount} failed` : ""}
            </p>
            <ul className="grid gap-2">
              {timeline.entries.map((entry) => (
                <li key={entry.logId} className="flex items-start gap-3 rounded-md border px-3 py-2">
                  <span className="mt-0.5 shrink-0">
                    {entry.status === "sent" ? (
                      <CheckCircle2 className="size-4 text-success" aria-hidden />
                    ) : entry.status === "failed" ? (
                      <XCircle className="size-4 text-destructive" aria-hidden />
                    ) : (
                      <Clock className="size-4 text-muted-foreground" aria-hidden />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{entry.campaignName}</p>
                    {entry.campaignSubject ? (
                      <p className="truncate text-sm text-muted-foreground">{entry.campaignSubject}</p>
                    ) : null}
                    {entry.status === "failed" && entry.error ? (
                      <p className="mt-1 text-xs text-destructive">{entry.error}</p>
                    ) : null}
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatWhen(entry.sentAt)} · send {entry.run + 1}
                    </p>
                  </div>
                  <Badge
                    variant={entry.status === "failed" ? "destructive" : "secondary"}
                    className="shrink-0 text-xs capitalize"
                  >
                    {entry.status}
                  </Badge>
                </li>
              ))}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
