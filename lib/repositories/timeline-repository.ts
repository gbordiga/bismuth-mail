import { db } from "@/lib/db"
import { normalizeEmail } from "@/lib/email"
import { lastContactAt } from "@/lib/reports"

export interface ContactTimelineEntry {
  logId: number
  newsletterId: number
  campaignName: string
  campaignSubject: string
  run: number
  status: "sent" | "failed" | "pending"
  error: string
  errorDetail: string
  sentAt: Date | null
}

export interface ContactTimeline {
  entries: ContactTimelineEntry[]
  /**
   * The newest moment this address was contacted, derived from the same log rows. Never stored:
   * a column would go stale the first time a send wrote a log without updating it, and this
   * cannot.
   */
  lastContactAt: Date | null
  deliveredCount: number
  failedCount: number
}

/**
 * Every send this address has received, across campaigns and runs. It answers the question a
 * single campaign's Delivery screen cannot: "what did we ever send this person?"
 *
 * `contactEmail` has no index of its own at v13 — only the compound
 * `[newsletterId+run+contactEmail]` — so this filters rather than querying on it. A timeline is
 * one address against a local database, and a scan is cheaper than the index that would only
 * exist for this screen.
 */
export async function loadContactTimeline(email: string): Promise<ContactTimeline> {
  const normalized = normalizeEmail(email)
  const logs = await db.sendLogs.filter((log) => normalizeEmail(log.contactEmail) === normalized).toArray()
  if (logs.length === 0) return { entries: [], lastContactAt: null, deliveredCount: 0, failedCount: 0 }

  const campaignIds = [...new Set(logs.map((log) => log.newsletterId))]
  const campaigns = await db.newsletters.bulkGet(campaignIds)
  const namesById = new Map<number, { name: string; subject: string }>()
  for (const campaign of campaigns) {
    if (campaign?.id == null) continue
    namesById.set(campaign.id, {
      name: campaign.name || campaign.subject || "Untitled",
      subject: campaign.subject,
    })
  }

  const entries = logs
    .map((log) => {
      const campaign = namesById.get(log.newsletterId)
      return {
        logId: log.id ?? 0,
        newsletterId: log.newsletterId,
        campaignName: campaign?.name ?? "Deleted campaign",
        campaignSubject: campaign?.subject ?? "",
        run: log.run ?? 0,
        status: log.status,
        error: log.error ?? "",
        errorDetail: log.errorDetail ?? "",
        sentAt: log.sentAt ?? null,
      }
    })
    .sort((a, b) => {
      // Newest first; rows from an interrupted run have no timestamp, so they sink.
      const at = a.sentAt ? a.sentAt.getTime() : 0
      const bt = b.sentAt ? b.sentAt.getTime() : 0
      if (bt !== at) return bt - at
      return b.logId - a.logId
    })

  return {
    entries,
    lastContactAt: lastContactAt(logs),
    deliveredCount: logs.filter((log) => log.status === "sent").length,
    failedCount: logs.filter((log) => log.status === "failed").length,
  }
}

/**
 * Last contact per address for a whole list page, in one query. Derived from `sendLogs` rather
 * than stored on the contact: the list meta is where an operator asks "has this person heard
 * from us?", and a stored answer would be wrong as soon as a send forgot to update it.
 *
 * An address with no log rows is absent from the map rather than mapped to null, so a caller
 * cannot mistake "never contacted" for a missing key it should look up again.
 */
export async function loadLastContactByEmail(emails: readonly string[]): Promise<Map<string, Date>> {
  const normalized = [...new Set(emails.map((email) => normalizeEmail(email)).filter(Boolean))]
  if (normalized.length === 0) return new Map()

  const wanted = new Set(normalized)
  const logs = await db.sendLogs.filter((log) => wanted.has(normalizeEmail(log.contactEmail))).toArray()
  const grouped = new Map<string, typeof logs>()
  for (const log of logs) {
    const email = normalizeEmail(log.contactEmail)
    const bucket = grouped.get(email) ?? []
    bucket.push(log)
    grouped.set(email, bucket)
  }

  const result = new Map<string, Date>()
  for (const [email, bucket] of grouped) {
    const at = lastContactAt(bucket)
    if (at) result.set(email, at)
  }
  return result
}
