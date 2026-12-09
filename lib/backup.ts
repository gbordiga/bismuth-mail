import { inferDeliveryKind } from "@/lib/delivery-channel"
import { normalizeEmail } from "@/lib/email"
import { isStoredContent } from "@/lib/email-document"
import { normalizeSuppressionReason, preferredSuppressionReason } from "@/lib/suppression"

export interface BackupPayload {
  smtpConfigs: unknown[]
  senders: unknown[]
  emailLists: unknown[]
  contacts: unknown[]
  newsletters: unknown[]
  sendLogs: unknown[]
  suppressedEmails: unknown[]
  contactTags: unknown[]
  segments: unknown[]
  templates: unknown[]
}

export interface BackupDataV2 {
  version: 2
  exportedAt: string
  appVersion: string
  dbSchemaVersion: number
  payload: BackupPayload
}

export type BackupData = BackupDataV2

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function hasCoreTables(payload: Partial<BackupPayload>): payload is BackupPayload {
  return (
    Array.isArray(payload.smtpConfigs) &&
    Array.isArray(payload.senders) &&
    Array.isArray(payload.emailLists) &&
    Array.isArray(payload.contacts) &&
    Array.isArray(payload.newsletters) &&
    Array.isArray(payload.sendLogs)
  )
}

export function normalizeBackup(input: unknown): BackupData | null {
  if (!isRecord(input) || typeof input.version !== "number" || typeof input.exportedAt !== "string") {
    return null
  }

  if (input.version === 2 && isRecord(input.payload)) {
    const payload = input.payload as Partial<BackupPayload> & { segments?: unknown }
    if (hasCoreTables(payload)) {
      return {
        version: 2,
        exportedAt: input.exportedAt,
        appVersion: typeof input.appVersion === "string" ? input.appVersion : "unknown",
        dbSchemaVersion: typeof input.dbSchemaVersion === "number" ? input.dbSchemaVersion : 0,
        payload: {
          smtpConfigs: payload.smtpConfigs,
          senders: payload.senders,
          emailLists: payload.emailLists,
          contacts: payload.contacts,
          newsletters: payload.newsletters,
          sendLogs: payload.sendLogs,
          suppressedEmails: optionalRows(payload.suppressedEmails),
          contactTags: optionalRows(payload.contactTags),
          // A v8-era backup may still carry the old bespoke filter table. It has no reader in
          // this schema, so it is dropped rather than restored into a table nothing queries.
          segments: normalizeSegments(payload.segments),
          templates: optionalRows(payload.templates),
        },
      }
    }
  }

  if (input.version === 1) {
    const exportedAt = typeof input.exportedAt === "string" ? input.exportedAt : new Date(0).toISOString()
    if (hasCoreTables(input)) {
      return {
        version: 2,
        exportedAt,
        appVersion: "legacy-v1",
        dbSchemaVersion: 0,
        payload: {
          smtpConfigs: input.smtpConfigs,
          senders: input.senders,
          emailLists: input.emailLists,
          contacts: input.contacts,
          newsletters: input.newsletters,
          sendLogs: input.sendLogs,
          suppressedEmails: [],
          contactTags: [],
          segments: [],
          templates: [],
        },
      }
    }
  }

  return null
}

function optionalRows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function asRecords(value: unknown): Record<string, unknown>[] {
  return optionalRows(value).filter(
    (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
  )
}

function preferSentLog(current: Record<string, unknown>, previous: Record<string, unknown>): Record<string, unknown> {
  if (current.status === "sent" && previous.status !== "sent") return current
  const currentId = typeof current.id === "number" ? current.id : 0
  const previousId = typeof previous.id === "number" ? previous.id : 0
  return currentId >= previousId ? current : previous
}

function reviveDates(records: Record<string, unknown>[], fields: string[]): Record<string, unknown>[] {
  return records.map((record) => {
    const next = { ...record }
    for (const field of fields) {
      const value = next[field]
      if (typeof value === "string" && value) {
        const parsed = new Date(value)
        if (!Number.isNaN(parsed.getTime())) next[field] = parsed
      }
    }
    return next
  })
}

/**
 * A restored row carries `contentJson` only when it parses as a document envelope. Anything
 * else (a pre-v14 block array, a truncated file) becomes `null` rather than being written back
 * as if it were readable content. The mode coerces the same way: "blocks" was renamed and has
 * no reader, so an unknown mode is a document.
 */
function storedContentJson(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null
  try {
    const parsed: unknown = JSON.parse(value)
    return isStoredContent(parsed) ? value : null
  } catch {
    return null
  }
}

function withNewsletterDefaults(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    preheader: typeof row.preheader === "string" ? row.preheader : "",
    utmEnabled: typeof row.utmEnabled === "boolean" ? row.utmEnabled : false,
    run: typeof row.run === "number" ? row.run : 0,
    templateMode: row.templateMode === "html" ? "html" : "document",
    contentJson: storedContentJson(row.contentJson),
    segmentId: typeof row.segmentId === "number" ? row.segmentId : null,
  }
}

/**
 * A contact restored from a pre-v12 backup has no status, and one restored from a newer backup
 * may disagree with its own `unsubscribed` flag. The boolean wins only when the status is
 * missing, because a status is the more specific record of what actually happened. A global
 * suppression outranks a sendable status: an address on the do-not-send list must not be mailed.
 */
function withContactDefaults(row: Record<string, unknown>, suppressed: boolean): Record<string, unknown> {
  const rawStatus = typeof row.status === "string" ? row.status : ""
  const declared =
    rawStatus === "subscribed" || rawStatus === "pending" || rawStatus === "unsubscribed" ||
    rawStatus === "cleaned" || rawStatus === "archived"
      ? rawStatus
      : suppressed || Boolean(row.unsubscribed)
        ? "unsubscribed"
        : "subscribed"

  const status = suppressed && (declared === "subscribed" || declared === "pending") ? "unsubscribed" : declared

  const next: Record<string, unknown> = {
    ...row,
    status,
    unsubscribed: status === "unsubscribed",
  }

  const consent = row.consent
  if (typeof consent === "object" && consent !== null) {
    const record = consent as Record<string, unknown>
    const source = typeof record.source === "string" ? record.source : ""
    const at = record.at
    if (source && at != null) {
      next.consent = {
        source,
        at,
        ...(typeof record.note === "string" && record.note ? { note: record.note } : {}),
      }
    } else {
      delete next.consent
    }
  } else {
    delete next.consent
  }

  return next
}

function withSenderDefaults(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    postalAddress: typeof row.postalAddress === "string" ? row.postalAddress : "",
  }
}

/** Connections restored from an older backup have no `kind`; infer it from the legacy host. */
function withConfigDefaults(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    kind: inferDeliveryKind(row),
    password: typeof row.password === "string" ? row.password : "",
  }
}

/**
 * Removes credentials from a connection row before it is written to a backup file. A backup
 * is meant to be saved to a folder the operator may point at Drive, iCloud, or Dropbox, so it
 * must not carry SMTP passwords or API keys.
 */
export function redactConfigSecrets<T extends { password?: unknown }>(row: T): T {
  return { ...row, password: "" }
}

function normalizeContactTags(rows: unknown): Record<string, unknown>[] {
  const byKey = new Map<string, Record<string, unknown>>()
  for (const row of asRecords(rows)) {
    const email = normalizeEmail(String(row.email ?? ""))
    const tag = typeof row.tag === "string" ? row.tag.trim() : ""
    if (!email || !tag) continue
    const key = `${email}\u0000${tag}`
    if (!byKey.has(key)) byKey.set(key, { ...row, email, tag })
  }
  return reviveDates([...byKey.values()], ["createdAt"])
}

/**
 * Segments returned in v12 as a small serializable predicate DSL: a name plus a definition
 * string. A backup from the v8 era carries the old bespoke filter table, whose rows have no
 * `definition`, so those are dropped instead of being restored into a table nothing reads.
 */
function normalizeSegments(rows: unknown): Record<string, unknown>[] {
  const segments: Record<string, unknown>[] = []
  const seen = new Set<string>()
  for (const row of asRecords(rows)) {
    const name = typeof row.name === "string" ? row.name.trim() : ""
    const definition = typeof row.definition === "string" ? row.definition : ""
    if (!name || !definition) continue
    const key = `${name}\u0000${definition}`
    if (seen.has(key)) continue
    seen.add(key)
    segments.push({ ...row, name, definition })
  }
  return reviveDates(segments, ["createdAt"])
}

function normalizeTemplates(rows: unknown): Record<string, unknown>[] {
  const templates = asRecords(rows).map((row) => ({
    ...row,
    name: typeof row.name === "string" ? row.name : "",
    subject: typeof row.subject === "string" ? row.subject : "",
    preheader: typeof row.preheader === "string" ? row.preheader : "",
    htmlContent: typeof row.htmlContent === "string" ? row.htmlContent : "",
    contentJson: storedContentJson(row.contentJson),
  }))
  return reviveDates(templates, ["createdAt"])
}

export function prepareRestorePayload(payload: BackupPayload): BackupPayload {
  const suppressedByEmail = new Map<string, Record<string, unknown>>()
  for (const row of asRecords(payload.suppressedEmails)) {
    const email = normalizeEmail(String(row.email ?? ""))
    if (!email) continue
    // Backups written before the rename carry `invalid` for a hard bounce, and a snapshot may
    // list the same address twice with different reasons, so the strongest reason wins.
    const reason = normalizeSuppressionReason(row.reason)
    const existing = suppressedByEmail.get(email)
    if (!existing) {
      suppressedByEmail.set(email, { ...row, email, reason })
      continue
    }
    const merged = preferredSuppressionReason(normalizeSuppressionReason(existing.reason), reason)
    if (merged !== existing.reason) suppressedByEmail.set(email, { ...existing, reason: merged })
  }

  const contacts = asRecords(payload.contacts).map((contact) => {
    const email = normalizeEmail(String(contact.email ?? ""))
    // A suppression outranks a contact row in any state: the address is not to be mailed.
    const suppressed = suppressedByEmail.has(email)
    const normalized = withContactDefaults(contact, suppressed)
    if (normalized.unsubscribed && email) {
      const existing = suppressedByEmail.get(email)
      if (!existing) {
        suppressedByEmail.set(email, {
          email,
          reason: "unsubscribed",
          createdAt: new Date().toISOString(),
        })
      } else if (normalizeSuppressionReason(existing.reason) !== "unsubscribed") {
        // An unsubscribe outranks a bounce or a manual block, so restoring must not leave the
        // weaker reason in place.
        suppressedByEmail.set(email, { ...existing, reason: "unsubscribed" })
      }
    }
    return { ...normalized, email }
  })

  const logsByKey = new Map<string, Record<string, unknown>>()
  for (const log of asRecords(payload.sendLogs)) {
    const email = normalizeEmail(String(log.contactEmail ?? ""))
    const newsletterId = log.newsletterId
    if (!email || newsletterId == null) continue
    // Runs are separate delivery histories, so the dedupe key has to keep them apart.
    const run = typeof log.run === "number" ? log.run : 0
    const key = `${String(newsletterId)}::${run}::${email}`
    const normalized = { ...log, contactEmail: email, run }
    const prev = logsByKey.get(key)
    logsByKey.set(key, prev ? preferSentLog(normalized, prev) : normalized)
  }

  return {
    ...payload,
    smtpConfigs: reviveDates(asRecords(payload.smtpConfigs).map(withConfigDefaults), ["createdAt"]),
    senders: reviveDates(asRecords(payload.senders).map(withSenderDefaults), ["createdAt"]),
    emailLists: reviveDates(asRecords(payload.emailLists), ["createdAt"]),
    contacts: reviveConsentDates(reviveDates(contacts, ["subscribedAt"])),
    newsletters: reviveDates(asRecords(payload.newsletters).map(withNewsletterDefaults), ["createdAt", "sentAt"]),
    sendLogs: reviveDates([...logsByKey.values()], ["sentAt"]),
    suppressedEmails: reviveDates([...suppressedByEmail.values()], ["createdAt"]),
    contactTags: normalizeContactTags(payload.contactTags),
    segments: normalizeSegments(payload.segments),
    templates: normalizeTemplates(payload.templates),
  }
}

function reviveConsentDates(contacts: Record<string, unknown>[]): Record<string, unknown>[] {
  return contacts.map((contact) => {
    const consent = contact.consent
    if (typeof consent !== "object" || consent === null) return contact
    const record = consent as Record<string, unknown>
    const at = record.at
    if (typeof at !== "string" || !at) return contact
    const parsed = new Date(at)
    if (Number.isNaN(parsed.getTime())) return contact
    return { ...contact, consent: { ...record, at: parsed } }
  })
}
