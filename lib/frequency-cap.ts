/**
 * Frequency cap. A local-first app has no bounce feedback on the HTTP channel, so the only
 * deliverability protection it can offer is to notice that the same address is about to be
 * mailed again and again. Everything here is derived from `sendLogs` — the same rows `/reports`
 * reads — so there is no new table, no new column, and no state to keep in step.
 */
import type { Contact, SendLog } from "@/lib/db"
import { normalizeEmail } from "@/lib/email"

/** The short window the warning is about. */
export const FREQUENCY_CAP_DAYS = 7
/** The long window, reported alongside so a slow drip is still visible. */
export const FREQUENCY_CAP_DAYS_LONG = 30
/** Two messages in a week is where the warning starts. */
export const FREQUENCY_CAP_THRESHOLD = 2

const DAY_MS = 86_400_000

export interface FrequencyCapRow {
  email: string
  /** Messages delivered to this address in the last 7 days. */
  last7Days: number
  /** Messages delivered to this address in the last 30 days. */
  last30Days: number
  /** The address already reached the threshold inside the short window. */
  overCap: boolean
}

export interface FrequencyCapSummary {
  /** Only addresses in the audience are reported, so the dialog talks about this send. */
  rows: FrequencyCapRow[]
  /** Addresses at or above the threshold, in the audience's own order. */
  overCapEmails: string[]
  overCapCount: number
  /** Highest 7-day count in the audience, for the copy. */
  maxLast7Days: number
}

export interface FrequencyCapOptions {
  now?: Date
  threshold?: number
}

function sentAtTime(log: SendLog): number | null {
  if (log.status !== "sent" || !log.sentAt) return null
  const date = log.sentAt instanceof Date ? log.sentAt : new Date(log.sentAt)
  const time = date.getTime()
  return Number.isNaN(time) ? null : time
}

/**
 * Per-address delivery history for the audience about to be mailed. A campaign reopened and
 * sent twice counts twice: it is two messages in the mailbox, which is exactly what the cap is
 * about. Undated rows are ignored rather than treated as today.
 */
export function summarizeFrequencyCap(
  logs: readonly SendLog[],
  audienceEmails: Iterable<string>,
  options: FrequencyCapOptions = {},
): FrequencyCapSummary {
  const now = options.now ?? new Date()
  const threshold = options.threshold ?? FREQUENCY_CAP_THRESHOLD
  const nowTime = now.getTime()
  const shortStart = nowTime - FREQUENCY_CAP_DAYS * DAY_MS
  const longStart = nowTime - FREQUENCY_CAP_DAYS_LONG * DAY_MS

  const audience = new Set(Array.from(audienceEmails, (email) => normalizeEmail(email)).filter(Boolean))
  const counts = new Map<string, { last7Days: number; last30Days: number }>()

  for (const log of logs) {
    const time = sentAtTime(log)
    if (time == null || time > nowTime || time < longStart) continue
    const email = normalizeEmail(log.contactEmail)
    if (!audience.has(email)) continue
    const row = counts.get(email) ?? { last7Days: 0, last30Days: 0 }
    row.last30Days += 1
    if (time >= shortStart) row.last7Days += 1
    counts.set(email, row)
  }

  // The audience's own order is kept so the dialog can name the same people the send will.
  const rows: FrequencyCapRow[] = []
  const overCapEmails: string[] = []
  let maxLast7Days = 0
  for (const email of audience) {
    const row = counts.get(email)
    if (!row) continue
    maxLast7Days = Math.max(maxLast7Days, row.last7Days)
    const overCap = row.last7Days >= threshold
    rows.push({ email, last7Days: row.last7Days, last30Days: row.last30Days, overCap })
    if (overCap) overCapEmails.push(email)
  }

  return { rows, overCapEmails, overCapCount: overCapEmails.length, maxLast7Days }
}

/**
 * The warning line the confirm dialog shows, or null when nobody in the audience is close to
 * the cap. Worded as a fact about messages already delivered, not as a prediction.
 */
export function frequencyCapMessage(summary: FrequencyCapSummary, threshold = FREQUENCY_CAP_THRESHOLD): string | null {
  if (summary.overCapCount === 0) return null
  const people = summary.overCapCount === 1 ? "recipient received" : "recipients received"
  return `${summary.overCapCount} ${people} ${threshold}+ messages in the last ${FREQUENCY_CAP_DAYS} days.`
}

/** Addresses the operator chose to hold back. Empty unless they asked for it. */
export function excludeOverCap(contacts: readonly Contact[], summary: FrequencyCapSummary): Contact[] {
  if (summary.overCapEmails.length === 0) return [...contacts]
  const held = new Set(summary.overCapEmails)
  return contacts.filter((contact) => !held.has(normalizeEmail(contact.email)))
}
