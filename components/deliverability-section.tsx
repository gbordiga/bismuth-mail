"use client"

import { useCallback, useState } from "react"
import { AlertTriangle, Ban, Globe2, MailX, ShieldAlert, UserMinus } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Page, PageEmpty, PageHeader, PageList, PageListHeader, PageRow } from "@/components/page-layout"
import { useDbQuery } from "@/hooks/use-db-table"
import { db, type SendLog, type SuppressedEmail } from "@/lib/db"
import { normalizeSuppressionReason, type SuppressionReason } from "@/lib/suppression"
import { markContactsCleaned } from "@/lib/repositories/contact-repository"
import { suppressEmail } from "@/lib/repositories/suppression-repository"
import {
  MIN_ATTEMPTS_FOR_RATE,
  chronicFailures,
  failureRateByDomain,
  formatPercent,
  summarizeSuppressions,
} from "@/lib/reports"

const REASON_ICON: Record<SuppressionReason, typeof Ban> = {
  unsubscribed: UserMinus,
  manual: Ban,
  bounced: MailX,
}

function describeWhen(value: Date | null): string {
  if (!value) return "Not recorded"
  return value.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" })
}

/**
 * Deliverability. Three questions, all answered from `sendLogs` and the suppression list:
 * which recipient domain is refusing us, which addresses keep failing, and what the send
 * pipeline has already suppressed on its own. There are no opens or clicks to show, so nothing
 * here is a rate of anything but delivery.
 */
export function DeliverabilitySection() {
  const load = useCallback(async () => {
    const [sendLogs, suppressed] = await Promise.all([db.sendLogs.toArray(), db.suppressedEmails.toArray()])
    return { sendLogs, suppressed }
  }, [])

  const { data, reload } = useDbQuery(load, { sendLogs: [] as SendLog[], suppressed: [] as SuppressedEmail[] })
  const [actingOn, setActingOn] = useState<string | null>(null)

  const { sendLogs, suppressed } = data
  const domains = failureRateByDomain(sendLogs)
  const chronic = chronicFailures(sendLogs)
  const suppressions = summarizeSuppressions(suppressed)

  /**
   * Cleaning the address is a fact about the address, not about one list: every copy of it is
   * marked cleaned, which also removes it from the audience. The suppression is recorded as a
   * manual block because that is what happened — an operator decided, not a mailbox.
   */
  async function handleCleanAndBlock(email: string) {
    setActingOn(email)
    try {
      await markContactsCleaned(email)
      await suppressEmail(email, "manual")
      toast.success(`${email} cleaned and blocked. It will not be mailed again.`)
      await reload()
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Could not clean this address")
    } finally {
      setActingOn(null)
    }
  }

  if (sendLogs.length === 0 && suppressed.length === 0) {
    return (
      <Page>
        <PageHeader
          title="Deliverability"
          description="Bismuth records delivery only — no opens, no clicks, nothing that leaves this computer."
        />
        <PageEmpty
          title="No delivery history yet"
          description="Once a campaign is sent, the domains that refuse mail and the addresses that keep failing appear here."
        />
      </Page>
    )
  }

  return (
    <Page>
      <PageHeader
        title="Deliverability"
        description="Delivery only — Bismuth does not track opens or clicks, so nothing here is engagement."
      />

      <section className="grid gap-3">
        <SectionHeading
          icon={Globe2}
          title="Domains"
          description={`A provider blocking you shows up as one domain failing more than the rest. A rate appears after ${MIN_ATTEMPTS_FOR_RATE} attempts; before that, only the counts.`}
        />
        {domains.length === 0 ? (
          <p className="inline-hint">No delivery has reached a verdict yet.</p>
        ) : (
          <PageList>
            <PageListHeader>
              <span className="min-w-0 flex-1">Domain</span>
              <span className="w-16 shrink-0 text-right">Tried</span>
              <span className="w-16 shrink-0 text-right">Failed</span>
              <span className="w-24 shrink-0 text-right">Failure rate</span>
            </PageListHeader>
            {domains.map((row) => (
              <PageRow key={row.domain}>
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  {row.rateIsMeaningful && row.failureRate >= 0.1 ? (
                    <AlertTriangle className="size-3.5 shrink-0 text-destructive" aria-hidden />
                  ) : (
                    <Globe2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="truncate font-mono text-sm">{row.domain}</span>
                </span>
                <span className="w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {row.attempted}
                </span>
                <span className="w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {row.failed}
                </span>
                <span className="w-24 shrink-0 text-right text-xs tabular-nums">
                  {row.failed === 0 ? (
                    <span className="text-muted-foreground">—</span>
                  ) : row.rateIsMeaningful ? (
                    <Badge variant={row.failureRate >= 0.1 ? "destructive" : "secondary"} className="text-xs">
                      {formatPercent(row.failureRate)}
                    </Badge>
                  ) : (
                    // Not a rate: "1 of 1" would read as a 100% failure and be a lie about the
                    // data. The counts are the whole truth available at this volume.
                    <span
                      className="text-muted-foreground"
                      title={`Too few attempts for a rate (${MIN_ATTEMPTS_FOR_RATE} needed)`}
                    >
                      {row.failed} of {row.attempted}
                    </span>
                  )}
                </span>
              </PageRow>
            ))}
          </PageList>
        )}
      </section>

      <section className="grid gap-3">
        <SectionHeading
          icon={MailX}
          title="Addresses that keep failing"
          description="Failed more than once with no delivery in between. Clean & block marks every copy and stops further mail."
        />
        {chronic.length === 0 ? (
          <p className="inline-hint">No address is failing repeatedly.</p>
        ) : (
          <PageList>
            <PageListHeader>
              <span className="min-w-0 flex-1">Email</span>
              <span className="w-16 shrink-0 text-right">Streak</span>
              <span className="hidden w-24 shrink-0 text-right sm:block">Last try</span>
              <span className="w-24 shrink-0" />
            </PageListHeader>
            {chronic.map((row) => (
              <PageRow key={row.email}>
                <span className="flex min-w-0 flex-1 items-start gap-2">
                  <MailX className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
                  <span className="min-w-0">
                  <span className="block truncate font-mono text-sm">{row.email}</span>
                  {row.lastError ? (
                    <span className="block truncate text-xs text-muted-foreground">{row.lastError}</span>
                  ) : null}
                  </span>
                </span>
                <span className="w-16 shrink-0 text-right text-xs tabular-nums text-destructive">
                  {row.consecutiveFailures}×
                </span>
                <span className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground sm:block">
                  {describeWhen(row.lastAt)}
                </span>
                <span className="flex w-24 shrink-0 justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={actingOn === row.email}
                    onClick={() => void handleCleanAndBlock(row.email)}
                  >
                    <Ban className="size-3.5" />
                    {actingOn === row.email ? "Cleaning…" : "Clean & block"}
                  </Button>
                </span>
              </PageRow>
            ))}
          </PageList>
        )}
      </section>

      <section className="grid gap-3">
        <SectionHeading
          icon={ShieldAlert}
          title="Stopped addresses"
          description="Unsubscribes, hard bounces, and addresses blocked by hand. One entry covers every list."
        />
        {suppressions.total === 0 ? (
          <p className="inline-hint">Nothing has been stopped yet.</p>
        ) : (
          <PageList>
            {suppressions.breakdown.map((row) => {
              const Icon = REASON_ICON[row.reason]
              return (
                <PageRow key={row.reason}>
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {row.label}
                  </span>
                  <span className="text-sm tabular-nums text-muted-foreground">{row.count}</span>
                </PageRow>
              )
            })}
            {suppressions.recent.map((row) => {
              const Icon = REASON_ICON[normalizeSuppressionReason(row.reason)]
              return (
                <PageRow key={row.email}>
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate font-mono text-sm">{row.email}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{describeWhen(new Date(row.createdAt))}</span>
                </PageRow>
              )
            })}
          </PageList>
        )}
      </section>
    </Page>
  )
}

function SectionHeading({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Globe2
  title: string
  description: string
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-white">
        <Icon className="size-4" aria-hidden />
      </span>
      <div>
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  )
}
