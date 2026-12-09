import { isValidEmail, normalizeEmail } from "@/lib/email"
import {
  planContactImport,
  type ContactImportPlan,
  type ExistingContactSnapshot,
  type ImportUpsertMode,
} from "@/lib/import-contacts"
import { parseContactStatus, type ContactStatus } from "@/lib/contact-status"

/**
 * Mailchimp export support. The header names below are what Mailchimp writes from an audience
 * export; a generic CSV is anything else. Mapping happens on header text only, so the operator
 * does not have to line up a dozen dropdowns for a file the app already recognises.
 */
export const MAILCHIMP_HEADERS = {
  email: "Email Address",
  firstName: "First Name",
  lastName: "Last Name",
  rating: "Member Rating",
  tags: "Tags",
  status: "Status",
  optInAt: "Timestamp of Opt-in",
  notes: "Notes",
} as const

export type ImportSource = "generic" | "mailchimp"

function headerIndex(headers: readonly string[], name: string): number | undefined {
  const wanted = name.trim().toLowerCase()
  const index = headers.findIndex((header) => header.trim().toLowerCase() === wanted)
  return index === -1 ? undefined : index
}

export interface MailchimpMapping {
  email: number
  firstName?: number
  lastName?: number
  rating?: number
  tags?: number
  status?: number
  optInAt?: number
  notes?: number
}

/** Returns null when the header row is not a Mailchimp export. */
export function detectMailchimpMapping(headers: readonly string[]): MailchimpMapping | null {
  const email = headerIndex(headers, MAILCHIMP_HEADERS.email)
  if (email === undefined) return null
  return {
    email,
    firstName: headerIndex(headers, MAILCHIMP_HEADERS.firstName),
    lastName: headerIndex(headers, MAILCHIMP_HEADERS.lastName),
    rating: headerIndex(headers, MAILCHIMP_HEADERS.rating),
    tags: headerIndex(headers, MAILCHIMP_HEADERS.tags),
    status: headerIndex(headers, MAILCHIMP_HEADERS.status),
    optInAt: headerIndex(headers, MAILCHIMP_HEADERS.optInAt),
    notes: headerIndex(headers, MAILCHIMP_HEADERS.notes),
  }
}

export function isMailchimpExport(headers: readonly string[]): boolean {
  return detectMailchimpMapping(headers) !== null
}

/** Mailchimp writes "subscribed", "unsubscribed", "pending", "cleaned" and "archived". */
export function mailchimpStatusToContactStatus(value: string | undefined): ContactStatus {
  return parseContactStatus(value) ?? "subscribed"
}

export function parseOptInTimestamp(value: string | undefined): Date | null {
  const trimmed = (value ?? "").trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export interface MailchimpImportPlan extends ContactImportPlan {
  /** Addresses whose Mailchimp status is not `subscribed`, with the status to write. */
  statusByEmail: Array<{ email: string; status: ContactStatus }>
  consentByEmail: Array<{ email: string; at: Date }>
}

/**
 * A Mailchimp row is imported through the same planner as any other CSV, so dedupe, invalid
 * rows, the upsert mode and suppressions behave identically. The extra Mailchimp columns are
 * applied on top.
 */
export function planMailchimpImport(args: {
  dataRows: string[][]
  mapping: MailchimpMapping
  existingEmails: Iterable<string>
  existingContacts?: readonly ExistingContactSnapshot[]
  suppressedEmails: Iterable<string>
  upsert?: ImportUpsertMode
}): MailchimpImportPlan {
  const custom: Record<string, number> = {}
  // Member rating is a useful segment input, so it is kept as a custom field rather than dropped.
  if (args.mapping.rating !== undefined) custom["Member Rating"] = args.mapping.rating
  if (args.mapping.notes !== undefined) custom["Notes"] = args.mapping.notes

  // Mailchimp separates tags with commas inside a quoted cell; the shared planner splits on
  // semicolons, so the cell is normalized rather than teaching it a second dialect.
  const tagsIndex = args.mapping.tags
  const dataRows =
    tagsIndex === undefined
      ? args.dataRows
      : args.dataRows.map((row) => {
          const next = [...row]
          next[tagsIndex] = (row[tagsIndex] ?? "").replace(/,/g, ";")
          return next
        })

  const plan = planContactImport({
    dataRows,
    mapping: {
      email: args.mapping.email,
      firstName: args.mapping.firstName,
      lastName: args.mapping.lastName,
      tags: tagsIndex,
      custom,
    },
    existingEmails: args.existingEmails,
    existingContacts: args.existingContacts,
    suppressedEmails: args.suppressedEmails,
    upsert: args.upsert,
  })

  const statusByEmail: Array<{ email: string; status: ContactStatus }> = []
  const consentByEmail: Array<{ email: string; at: Date }> = []
  const seen = new Set<string>()

  for (const row of args.dataRows) {
    const email = normalizeEmail(row[args.mapping.email] ?? "")
    if (!isValidEmail(email) || seen.has(email)) continue
    seen.add(email)

    const status = mailchimpStatusToContactStatus(
      args.mapping.status !== undefined ? row[args.mapping.status] : undefined,
    )
    if (status !== "subscribed") statusByEmail.push({ email, status })

    const at = args.mapping.optInAt !== undefined ? parseOptInTimestamp(row[args.mapping.optInAt]) : null
    if (at) consentByEmail.push({ email, at })
  }

  return { ...plan, statusByEmail, consentByEmail }
}
