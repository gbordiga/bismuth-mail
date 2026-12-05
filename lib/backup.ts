import { normalizeEmail } from "@/lib/email"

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
    const payload = input.payload as Partial<BackupPayload>
    if (hasCoreTables(payload)) {
      return {
        version: 2,
        exportedAt: input.exportedAt,
        appVersion: typeof input.appVersion === "string" ? input.appVersion : "unknown",
        dbSchemaVersion: typeof input.dbSchemaVersion === "number" ? input.dbSchemaVersion : 0,
        payload: {
          ...payload,
          suppressedEmails: optionalRows(payload.suppressedEmails),
          contactTags: optionalRows(payload.contactTags),
          segments: optionalRows(payload.segments),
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

function isSegmentFieldCondition(value: unknown): value is { name: string; op: "equals" | "contains"; value: string } {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    (value.op === "equals" || value.op === "contains") &&
    typeof value.value === "string"
  )
}

function withNewsletterDefaults(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    preheader: typeof row.preheader === "string" ? row.preheader : "",
    segmentId: typeof row.segmentId === "number" ? row.segmentId : null,
    utmEnabled: typeof row.utmEnabled === "boolean" ? row.utmEnabled : false,
  }
}

function withSenderDefaults(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    postalAddress: typeof row.postalAddress === "string" ? row.postalAddress : "",
  }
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

function normalizeSegments(rows: unknown): Record<string, unknown>[] {
  const segments = asRecords(rows).map((row) => {
    const next: Record<string, unknown> = {
      ...row,
      listIds: Array.isArray(row.listIds) ? row.listIds.filter((id) => typeof id === "number") : [],
      tags: Array.isArray(row.tags) ? row.tags.filter((tag) => typeof tag === "string") : [],
      tagMatch: row.tagMatch === "all" ? "all" : "any",
      subscription: row.subscription === "any" ? "any" : "subscribed",
    }
    if (isSegmentFieldCondition(row.fieldCondition)) {
      next.fieldCondition = {
        name: row.fieldCondition.name,
        op: row.fieldCondition.op,
        value: row.fieldCondition.value,
      }
    } else {
      delete next.fieldCondition
    }
    return next
  })
  return reviveDates(segments, ["createdAt"])
}

function normalizeTemplates(rows: unknown): Record<string, unknown>[] {
  const templates = asRecords(rows).map((row) => ({
    ...row,
    name: typeof row.name === "string" ? row.name : "",
    subject: typeof row.subject === "string" ? row.subject : "",
    preheader: typeof row.preheader === "string" ? row.preheader : "",
    htmlContent: typeof row.htmlContent === "string" ? row.htmlContent : "",
  }))
  return reviveDates(templates, ["createdAt"])
}

export function prepareRestorePayload(payload: BackupPayload): BackupPayload {
  const suppressedByEmail = new Map<string, Record<string, unknown>>()
  for (const row of asRecords(payload.suppressedEmails)) {
    const email = normalizeEmail(String(row.email ?? ""))
    if (!email) continue
    if (!suppressedByEmail.has(email)) {
      suppressedByEmail.set(email, { ...row, email })
    }
  }

  const contacts = asRecords(payload.contacts).map((contact) => {
    const email = normalizeEmail(String(contact.email ?? ""))
    const unsubscribed = Boolean(contact.unsubscribed) || suppressedByEmail.has(email)
    if (unsubscribed && email) {
      suppressedByEmail.set(
        email,
        suppressedByEmail.get(email) ?? {
          email,
          reason: "unsubscribed",
          createdAt: new Date().toISOString(),
        },
      )
    }
    return { ...contact, email, unsubscribed }
  })

  const logsByKey = new Map<string, Record<string, unknown>>()
  for (const log of asRecords(payload.sendLogs)) {
    const email = normalizeEmail(String(log.contactEmail ?? ""))
    const newsletterId = log.newsletterId
    if (!email || newsletterId == null) continue
    const key = `${String(newsletterId)}::${email}`
    const normalized = { ...log, contactEmail: email }
    const prev = logsByKey.get(key)
    logsByKey.set(key, prev ? preferSentLog(normalized, prev) : normalized)
  }

  return {
    ...payload,
    smtpConfigs: reviveDates(asRecords(payload.smtpConfigs), ["createdAt"]),
    senders: reviveDates(asRecords(payload.senders).map(withSenderDefaults), ["createdAt"]),
    emailLists: reviveDates(asRecords(payload.emailLists), ["createdAt"]),
    contacts: reviveDates(contacts, ["subscribedAt"]),
    newsletters: reviveDates(asRecords(payload.newsletters).map(withNewsletterDefaults), ["createdAt", "sentAt"]),
    sendLogs: reviveDates([...logsByKey.values()], ["sentAt"]),
    suppressedEmails: reviveDates([...suppressedByEmail.values()], ["createdAt"]),
    contactTags: normalizeContactTags(payload.contactTags),
    segments: normalizeSegments(payload.segments),
    templates: normalizeTemplates(payload.templates),
  }
}
