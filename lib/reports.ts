/**
 * Deliverability. Everything here is derived from `sendLogs` and `suppressedEmails`, so it is
 * pure: the screen loads the rows once and these functions turn them into the three numbers that
 * describe whether mail is getting through.
 *
 * There are no opens and no clicks by design, so nothing here may be called engagement, and
 * nothing may suggest it: a rate on this screen always means "accepted or refused by a mail
 * server", never "read by a person".
 */
import type { SendLog, SuppressedEmail } from "@/lib/db"
import { normalizeEmail } from "@/lib/email"
import { SUPPRESSION_REASON_LABELS, normalizeSuppressionReason, type SuppressionReason } from "@/lib/suppression"

function asTime(value: Date | string | null | undefined): number {
  if (!value) return 0
  const date = value instanceof Date ? value : new Date(value)
  const time = date.getTime()
  return Number.isNaN(time) ? 0 : time
}

export function recipientDomain(email: string): string {
  const normalized = normalizeEmail(email)
  const at = normalized.lastIndexOf("@")
  if (at < 0 || at === normalized.length - 1) return "(unknown)"
  return normalized.slice(at + 1)
}

/**
 * How many attempts a domain needs before its failure rate is worth showing. One failure out of
 * one is not "100% failure" — it is one address that happened to be tried once, and printing a
 * percentage for it teaches an operator to distrust the screen. Under this volume the raw counts
 * are shown instead, which is honest about how little they prove.
 */
export const MIN_ATTEMPTS_FOR_RATE = 5

export interface DomainFailureRow {
  domain: string
  /** Log rows that reached a verdict, i.e. delivered plus failed. */
  attempted: number
  failed: number
  /** Failed / attempted. Always computed; only meaningful when `rateIsMeaningful`. */
  failureRate: number
  /** False under `MIN_ATTEMPTS_FOR_RATE`, where the screen shows counts rather than a rate. */
  rateIsMeaningful: boolean
}

/**
 * Failure rate per recipient domain. A mailbox provider throttling or blocking you shows up
 * here as one domain failing far more than the rest, which no per-campaign view reveals.
 *
 * Domains with enough volume come first, worst rate on top, so the signal that matters is never
 * pushed down the list by a domain that has been tried twice.
 */
export function failureRateByDomain(logs: SendLog[]): DomainFailureRow[] {
  const byDomain = new Map<string, { attempted: number; failed: number }>()
  for (const log of logs) {
    if (log.status !== "sent" && log.status !== "failed") continue
    const domain = recipientDomain(log.contactEmail)
    const row = byDomain.get(domain) ?? { attempted: 0, failed: 0 }
    row.attempted += 1
    if (log.status === "failed") row.failed += 1
    byDomain.set(domain, row)
  }

  return [...byDomain.entries()]
    .map(([domain, row]) => ({
      domain,
      attempted: row.attempted,
      failed: row.failed,
      failureRate: row.attempted > 0 ? row.failed / row.attempted : 0,
      rateIsMeaningful: row.attempted >= MIN_ATTEMPTS_FOR_RATE,
    }))
    .sort((a, b) => {
      if (a.rateIsMeaningful !== b.rateIsMeaningful) return a.rateIsMeaningful ? -1 : 1
      if (a.rateIsMeaningful && b.failureRate !== a.failureRate) return b.failureRate - a.failureRate
      if (b.failed !== a.failed) return b.failed - a.failed
      return b.attempted - a.attempted
    })
}

/** Two failures in a row is the point where a pattern is more likely than a coincidence. */
export const CHRONIC_FAILURE_THRESHOLD = 2

export interface ChronicFailureRow {
  email: string
  /** Failures since the last delivery, which is the streak that makes this address chronic. */
  consecutiveFailures: number
  /** Every failed attempt ever, for context. */
  totalFailures: number
  lastError: string
  lastAt: Date | null
}

/**
 * Addresses that keep failing with no delivery in between. A single failure can be a transient
 * greylisting; the same address failing twice in a row is an address that will keep costing
 * sending reputation until it is cleaned.
 *
 * "No success in between" is the part that matters: an address that failed, was delivered to,
 * then failed again is not chronic, it is unlucky. The log rows for one run are unique per
 * campaign and address, so the streak is computed per address across campaigns in time order.
 */
export function chronicFailures(logs: SendLog[], minimum = CHRONIC_FAILURE_THRESHOLD): ChronicFailureRow[] {
  const byEmail = new Map<string, SendLog[]>()
  for (const log of logs) {
    if (log.status !== "sent" && log.status !== "failed") continue
    const email = normalizeEmail(log.contactEmail)
    if (!email) continue
    const bucket = byEmail.get(email) ?? []
    bucket.push(log)
    byEmail.set(email, bucket)
  }

  const rows: ChronicFailureRow[] = []
  for (const [email, bucket] of byEmail) {
    // Rows without a timestamp cannot be ordered; they are treated as older than anything dated
    // so an interrupted run never manufactures a streak that ends today.
    const ordered = [...bucket].sort((a, b) => {
      if (asTime(a.sentAt) !== asTime(b.sentAt)) return asTime(a.sentAt) - asTime(b.sentAt)
      return (a.id ?? 0) - (b.id ?? 0)
    })

    let streak = 0
    let totalFailures = 0
    let lastFailed: SendLog | null = null
    for (const log of ordered) {
      if (log.status === "sent") {
        streak = 0
        continue
      }
      streak += 1
      totalFailures += 1
      lastFailed = log
    }

    if (streak < minimum || !lastFailed) continue
    rows.push({
      email,
      consecutiveFailures: streak,
      totalFailures,
      lastError: lastFailed.error || lastFailed.errorDetail || "",
      lastAt: lastFailed.sentAt ? new Date(lastFailed.sentAt) : null,
    })
  }

  return rows.sort((a, b) => {
    if (b.consecutiveFailures !== a.consecutiveFailures) return b.consecutiveFailures - a.consecutiveFailures
    return asTime(b.lastAt) - asTime(a.lastAt)
  })
}

export interface SuppressionBreakdownRow {
  reason: SuppressionReason
  label: string
  count: number
}

export interface SuppressionSummary {
  total: number
  breakdown: SuppressionBreakdownRow[]
  /** Newest first, bounded, because the screen only lists the latest few. */
  recent: SuppressedEmail[]
}

/**
 * What the send pipeline has suppressed on its own. This is the work an operator did not do:
 * an unsubscribe, a hard bounce recorded by a send, or an address blocked by hand. Showing it is
 * the point — a suppression list nobody can see is indistinguishable from one that does not work.
 */
export function summarizeSuppressions(rows: SuppressedEmail[], recentLimit = 5): SuppressionSummary {
  const counts = new Map<SuppressionReason, number>()
  for (const row of rows) {
    // A restored backup can carry the pre-v13 `invalid` spelling; it is the same reason as
    // `bounced`, and grouping it separately would split one count into two.
    const reason = normalizeSuppressionReason(row.reason)
    counts.set(reason, (counts.get(reason) ?? 0) + 1)
  }
  const breakdown = [...counts.entries()]
    .map(([reason, count]) => ({ reason, label: SUPPRESSION_REASON_LABELS[reason], count }))
    .sort((a, b) => b.count - a.count)

  const recent = [...rows].sort((a, b) => asTime(b.createdAt) - asTime(a.createdAt)).slice(0, Math.max(0, recentLimit))

  return { total: rows.length, breakdown, recent }
}

/**
 * The most recent moment this address was contacted, derived from its log rows. Never stored: a
 * stored "last active" would go stale the moment a send was written without it, and a derived
 * one cannot.
 */
export function lastContactAt(logs: SendLog[]): Date | null {
  let latest: Date | null = null
  for (const log of logs) {
    if (!log.sentAt) continue
    const at = log.sentAt instanceof Date ? log.sentAt : new Date(log.sentAt)
    if (Number.isNaN(at.getTime())) continue
    if (!latest || at.getTime() > latest.getTime()) latest = at
  }
  return latest
}

/**
 * How long ago an address was last contacted, in the words an operator would use. Null means no
 * log row has ever reached this address, which is different from "a long time ago".
 */
export function describeLastContact(at: Date | null, now: Date = new Date()): string {
  if (!at) return "never contacted"
  const days = Math.floor((now.getTime() - at.getTime()) / 86_400_000)
  // A clock skew or a hand-edited row can put a timestamp slightly in the future; reading that as
  // "in -1 days" would be worse than calling it today.
  if (days <= 0) return "last contacted today"
  if (days === 1) return "last contacted yesterday"
  if (days < 30) return `last contacted ${days} days ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `last contacted ${months} ${months === 1 ? "month" : "months"} ago`
  const years = Math.floor(days / 365)
  return `last contacted ${years} ${years === 1 ? "year" : "years"} ago`
}

/**
 * The same phrase for a list row, where a contact that has never been mailed should not carry a
 * line saying so: "never contacted" repeated down every row is noise, and its absence already
 * says it.
 */
export function lastContactMeta(at: Date | null): string | null {
  return at ? describeLastContact(at) : null
}

export function formatPercent(value: number | null): string {
  if (value == null) return "—"
  return `${(value * 100).toFixed(value >= 0.995 || value === 0 ? 0 : 1)}%`
}
