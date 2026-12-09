import Dexie, { type EntityTable } from "dexie"
import { markDataChanged } from "@/lib/backup-state"
import type { ContactStatus } from "@/lib/contact-status"
import { inferDeliveryKind, type DeliveryKind } from "@/lib/delivery-channel"
import type { SuppressionReason } from "@/lib/suppression"

// --- Types ---
export const DB_SCHEMA_VERSION = 14

/**
 * A delivery connection. `kind` decides which channel implementation runs; the SMTP fields
 * are only meaningful when `kind` is "smtp". Resend keeps its own token in the keychain, so
 * `password` stays empty for it.
 */
export interface SmtpConfig {
  id?: number
  kind: DeliveryKind
  name: string
  host: string
  port: number
  secure: boolean
  username: string
  password: string
  delayMs: number
  maxConnections: number
  createdAt: Date
}

export interface Sender {
  id?: number
  name: string
  email: string
  replyTo: string
  unsubscribeEmail: string // recipients send an email here to unsubscribe
  postalAddress: string
  smtpConfigId: number
  signature: string // HTML
  createdAt: Date
}

export interface CustomField {
  name: string
  type: "text" | "number" | "date"
}

export interface EmailList {
  id?: number
  name: string
  description: string
  customFields: CustomField[]
  createdAt: Date
}

export interface ContactConsent {
  /** Where the address came from: "manual", "csv-import", "mailchimp-import", "form". */
  source: string
  at: Date
  note?: string
}

export interface Contact {
  id?: number
  listId: number
  email: string
  firstName: string
  lastName: string
  customData: Record<string, string>
  subscribedAt: Date
  /** Kept in sync with `status === "unsubscribed"` so pre-v12 call sites keep working. */
  unsubscribed: boolean
  /** Absent on rows written before v12; read it through `effectiveContactStatus`. */
  status?: ContactStatus
  consent?: ContactConsent
}

export interface Newsletter {
  id?: number
  name: string
  subject: string
  preheader: string
  /** In `html` mode a full HTML document; empty in `document` mode. */
  htmlContent: string
  /** `JSON.stringify(StoredContent)`: the canonical authored content, `document` mode only. */
  contentJson?: string
  senderId: number | null
  listIds: number[]
  /** Narrows `listIds` with a stored segment; `null` sends to the lists unfiltered. */
  segmentId: number | null
  utmEnabled: boolean
  status: "draft" | "sending" | "sent" | "sent_with_errors"
  /** Increments when a sent campaign is reopened for editing; logs are kept per run. */
  run: number
  sentAt: Date | null
  createdAt: Date
  /** Which composer renders the content. Absent means `document`. */
  templateMode?: TemplateMode
}

export type TemplateMode = "document" | "html"

export interface Segment {
  id?: number
  name: string
  /** Serialized `SegmentDefinition` from `lib/segments.ts`. */
  definition: string
  createdAt: Date
}

export interface SendLog {
  id?: number
  newsletterId: number
  /** Which send of this campaign produced the row, so reopening a sent campaign keeps history. */
  run: number
  contactEmail: string
  contactName: string
  status: "pending" | "sent" | "failed"
  attempt: number
  error?: string
  errorDetail?: string
  /** Provider id for the delivered message, when the channel returns one. */
  providerMessageId?: string
  sentAt: Date | null
}

export interface SuppressedEmail {
  id?: number
  email: string
  /** See `lib/suppression.ts`: `unsubscribed` > `manual` > `bounced`. */
  reason: SuppressionReason
  createdAt: Date
}

export interface ContactTag {
  id?: number
  email: string
  tag: string
  createdAt: Date
}

export interface Template {
  id?: number
  name: string
  subject: string
  preheader: string
  /** Empty for a document template: the layout lives in `contentJson`. */
  htmlContent: string
  /** `JSON.stringify(StoredContent)` with an empty file list: a template carries layout, not files. */
  contentJson?: string
  createdAt: Date
}

// --- Database ---

const db = new Dexie("NewsletterApp") as Dexie & {
  smtpConfigs: EntityTable<SmtpConfig, "id">
  senders: EntityTable<Sender, "id">
  emailLists: EntityTable<EmailList, "id">
  contacts: EntityTable<Contact, "id">
  newsletters: EntityTable<Newsletter, "id">
  sendLogs: EntityTable<SendLog, "id">
  suppressedEmails: EntityTable<SuppressedEmail, "id">
  contactTags: EntityTable<ContactTag, "id">
  segments: EntityTable<Segment, "id">
  templates: EntityTable<Template, "id">
}

db.version(1).stores({
  smtpConfigs: "++id, name, createdAt",
  senders: "++id, name, email, smtpConfigId, createdAt",
  emailLists: "++id, name, createdAt",
  contacts: "++id, listId, email, subscribedAt, unsubscribed",
  newsletters: "++id, name, status, createdAt",
  sendLogs: "++id, newsletterId, contactEmail, status",
})

db.version(2)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, contactEmail, status",
  })
  .upgrade((tx) => {
    return tx
      .table("smtpConfigs")
      .toCollection()
      .modify((config) => {
        if (config.delayMs === undefined) config.delayMs = 200
        if (config.batchSize === undefined) config.batchSize = 10
      })
  })

db.version(3)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, contactEmail, status",
  })
  .upgrade((tx) => {
    return tx
      .table("smtpConfigs")
      .toCollection()
      .modify((config) => {
        if (config.maxConnections === undefined) config.maxConnections = 5
        if (config.batchSize !== undefined && config.batchSize <= 10) config.batchSize = 50
        if (config.delayMs !== undefined && config.delayMs >= 200) config.delayMs = 0
      })
  })

db.version(4)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, contactEmail, status",
  })
  .upgrade((tx) => {
    return tx
      .table("smtpConfigs")
      .toCollection()
      .modify((config) => {
        delete config.batchSize
      })
  })

db.version(5)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, contactEmail, status",
  })
  .upgrade(async (tx) => {
    await tx
      .table("contacts")
      .toCollection()
      .modify((contact) => {
        if (typeof contact.email === "string") {
          contact.email = contact.email.trim().toLowerCase()
        }
      })

    await tx
      .table("senders")
      .toCollection()
      .modify((sender) => {
        if (!sender.unsubscribeEmail && typeof sender.email === "string") {
          sender.unsubscribeEmail = sender.email
        }
      })
  })

db.version(6)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
  })
  .upgrade(async (tx) => {
    const logs = await tx.table("sendLogs").toArray()
    const keep = new Map<string, { id: number; status: string; sentAt: Date | null }>()
    const removeIds: number[] = []

    for (const log of logs) {
      const key = `${log.newsletterId}::${String(log.contactEmail).trim().toLowerCase()}`
      const prev = keep.get(key)
      if (!prev) {
        keep.set(key, { id: log.id, status: log.status, sentAt: log.sentAt ?? null })
        continue
      }

      const preferCurrent =
        (log.status === "sent" && prev.status !== "sent") || (log.status === prev.status && (log.id ?? 0) > prev.id)

      if (preferCurrent) {
        removeIds.push(prev.id)
        keep.set(key, { id: log.id, status: log.status, sentAt: log.sentAt ?? null })
      } else {
        removeIds.push(log.id)
      }
    }

    if (removeIds.length > 0) {
      await tx.table("sendLogs").bulkDelete(removeIds)
    }

    await tx
      .table("contacts")
      .toCollection()
      .modify((contact) => {
        if (typeof contact.email === "string") {
          contact.email = contact.email.trim().toLowerCase()
        }
      })

    const allContacts = await tx.table("contacts").toArray()
    const unsubscribed = allContacts.filter((contact) => Boolean(contact.unsubscribed))
    const seen = new Set<string>()
    for (const contact of unsubscribed) {
      const email = String(contact.email ?? "")
        .trim()
        .toLowerCase()
      if (!email || seen.has(email)) continue
      seen.add(email)
      await tx.table("suppressedEmails").add({
        email,
        reason: "unsubscribed",
        createdAt: new Date(),
      })
    }
  })

db.version(7)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
  })
  .upgrade(async (tx) => {
    const logs = await tx.table("sendLogs").toArray()
    const keep = new Map<string, { id: number; status: string }>()
    const removeIds: number[] = []

    for (const log of logs) {
      const email = String(log.contactEmail ?? "")
        .trim()
        .toLowerCase()
      const key = `${log.newsletterId}::${email}`
      const prev = keep.get(key)
      if (!prev) {
        keep.set(key, { id: log.id, status: log.status })
        continue
      }
      const preferCurrent =
        (log.status === "sent" && prev.status !== "sent") || (log.status === prev.status && (log.id ?? 0) > prev.id)
      if (preferCurrent) {
        removeIds.push(prev.id)
        keep.set(key, { id: log.id, status: log.status })
      } else {
        removeIds.push(log.id)
      }
    }

    if (removeIds.length > 0) {
      await tx.table("sendLogs").bulkDelete(removeIds)
    }

    const remaining = logs.filter((log) => !removeIds.includes(log.id))
    for (const log of remaining) {
      const email = String(log.contactEmail ?? "")
        .trim()
        .toLowerCase()
      if (email && email !== log.contactEmail) {
        await tx.table("sendLogs").update(log.id, { contactEmail: email })
      }
    }
  })

db.version(8)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
    contactTags: "++id, email, &[email+tag], createdAt",
    segments: "++id, name, createdAt",
    templates: "++id, name, createdAt",
  })
  .upgrade(async (tx) => {
    await tx
      .table("newsletters")
      .toCollection()
      .modify((newsletter) => {
        if (typeof newsletter.preheader !== "string") newsletter.preheader = ""
        if (typeof newsletter.segmentId !== "number") newsletter.segmentId = null
        if (typeof newsletter.utmEnabled !== "boolean") newsletter.utmEnabled = false
      })

    await tx
      .table("senders")
      .toCollection()
      .modify((sender) => {
        if (typeof sender.postalAddress !== "string") sender.postalAddress = ""
      })
  })

db.version(9)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
    contactTags: "++id, email, &[email+tag], createdAt",
    segments: null,
    templates: "++id, name, createdAt",
  })
  .upgrade(async (tx) => {
    await tx
      .table("newsletters")
      .toCollection()
      .modify((newsletter) => {
        delete newsletter.segmentId
      })
  })

db.version(10)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
    contactTags: "++id, email, &[email+tag], createdAt",
    templates: "++id, name, createdAt",
  })
  .upgrade(async (tx) => {
    // A connection's channel used to be inferred from a magic host. Record it explicitly so
    // behaviour no longer depends on a string sentinel, and drop the SMTP-only rate fields
    // from Resend rows, where they never meant anything.
    await tx
      .table("smtpConfigs")
      .toCollection()
      .modify((config) => {
        config.kind = inferDeliveryKind(config)
        if (config.kind === "resend") {
          // Rate fields never meant anything for a channel that is not SMTP, and a stale
          // non-zero value would only confuse the settings form.
          config.delayMs = 0
          config.maxConnections = 1
        }
      })
  })

db.version(11)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+run+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
    contactTags: "++id, email, &[email+tag], createdAt",
    templates: "++id, name, createdAt",
  })
  .upgrade(async (tx) => {
    // Reopening a sent campaign used to delete its delivery log. Logs are now kept per run, so
    // every existing row belongs to run 0 and new rows get a higher run instead of erasing them.
    await tx
      .table("newsletters")
      .toCollection()
      .modify((newsletter) => {
        if (typeof newsletter.run !== "number") newsletter.run = 0
      })

    const logs = await tx.table("sendLogs").toArray()
    const keep = new Map<string, { id: number; status: string }>()
    const removeIds: number[] = []

    for (const log of logs) {
      const email = String(log.contactEmail ?? "")
        .trim()
        .toLowerCase()
      const run = typeof log.run === "number" ? log.run : 0
      const key = `${String(log.newsletterId)}::${run}::${email}`
      const prev = keep.get(key)
      if (!prev) {
        keep.set(key, { id: log.id, status: log.status })
        continue
      }
      // Prefer a delivered row over a failed one, then the newer row.
      const preferCurrent =
        (log.status === "sent" && prev.status !== "sent") ||
        (log.status === prev.status && (log.id ?? 0) > prev.id)
      if (preferCurrent) {
        removeIds.push(prev.id)
        keep.set(key, { id: log.id, status: log.status })
      } else {
        removeIds.push(log.id)
      }
    }
    if (removeIds.length > 0) {
      await tx.table("sendLogs").bulkDelete(removeIds)
    }

    const removed = new Set(removeIds)
    for (const log of logs) {
      if (removed.has(log.id)) continue
      const email = String(log.contactEmail ?? "")
        .trim()
        .toLowerCase()
      if (typeof log.run !== "number" || email !== log.contactEmail) {
        await tx.table("sendLogs").update(log.id, { run: typeof log.run === "number" ? log.run : 0, contactEmail: email })
      }
    }
  })

db.version(12)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed, status",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+run+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
    contactTags: "++id, email, &[email+tag], createdAt",
    segments: "++id, name, createdAt",
    templates: "++id, name, createdAt",
  })
  .upgrade(async (tx) => {
    // `unsubscribed` stays the on-disk truth for pre-v12 rows, so the status is derived from it
    // once instead of both fields being able to disagree. Consent is left undefined: an address
    // imported before this version has no recorded source, and inventing one would be a lie.
    await tx
      .table("contacts")
      .toCollection()
      .modify((contact) => {
        if (typeof contact.status !== "string") {
          contact.status = contact.unsubscribed ? "unsubscribed" : "subscribed"
        }
        contact.unsubscribed = contact.status === "unsubscribed"
        if (contact.consent && typeof contact.consent === "object") {
          const at = contact.consent.at
          if (typeof at === "string" && at) {
            const parsed = new Date(at)
            if (!Number.isNaN(parsed.getTime())) contact.consent.at = parsed
          }
        } else {
          delete contact.consent
        }
      })

    // A campaign used to be list-only. Recording the mode and the empty segment explicitly
    // keeps the renderer and the recipient resolver from having to guess.
    await tx
      .table("newsletters")
      .toCollection()
      .modify((newsletter) => {
        if (newsletter.templateMode !== "html") newsletter.templateMode = "blocks"
        if (typeof newsletter.segmentId !== "number") newsletter.segmentId = null
      })
  })

db.version(13)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed, status",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+run+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
    contactTags: "++id, email, &[email+tag], createdAt",
    segments: "++id, name, createdAt",
    templates: "++id, name, createdAt",
  })
  .upgrade(async (tx) => {
    // `invalid` named a hard bounce, but it reads as "malformed address" — something the import
    // rejects before it ever reaches a send. The rows mean a bounce, so they are relabelled once
    // rather than carrying a misleading word forever.
    await tx
      .table("suppressedEmails")
      .toCollection()
      .modify((row) => {
        if (row.reason === "invalid") row.reason = "bounced"
      })
  })

db.version(14)
  .stores({
    smtpConfigs: "++id, name, createdAt",
    senders: "++id, name, email, smtpConfigId, createdAt",
    emailLists: "++id, name, createdAt",
    contacts: "++id, listId, email, subscribedAt, unsubscribed, status",
    newsletters: "++id, name, status, createdAt",
    sendLogs: "++id, newsletterId, [newsletterId+run+contactEmail], status",
    suppressedEmails: "++id, &email, createdAt",
    contactTags: "++id, email, &[email+tag], createdAt",
    segments: "++id, name, createdAt",
    templates: "++id, name, createdAt",
  })
  .upgrade(async (tx) => {
    // `contentJson` is an unindexed optional string, so Dexie only needs the version number to
    // record the shape change. The one conversion that runs is the mode rename: "blocks" would
    // be a lie now that the authored content is a document. Rows written before this version
    // keep no `contentJson`, which leaves them inert rather than silently converted — there is
    // no block-array converter in this build, by decision.
    await tx
      .table("newsletters")
      .toCollection()
      .modify((newsletter) => {
        if (newsletter.templateMode !== "html") newsletter.templateMode = "document"
      })
  })

if (typeof window !== "undefined") {
  db.use({
    stack: "dbcore",
    name: "markBackupDirty",
    create(downlevelDatabase) {
      return {
        ...downlevelDatabase,
        table(tableName) {
          const table = downlevelDatabase.table(tableName)
          return {
            ...table,
            mutate(req) {
              const result = table.mutate(req)
              if (req.type !== "add" && req.type !== "put" && req.type !== "delete") return result
              void result.then(() => markDataChanged())
              return result
            },
          }
        },
      }
    },
  })
}

export { db }
