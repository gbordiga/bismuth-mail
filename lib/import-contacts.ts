import { isValidEmail, normalizeEmail } from "@/lib/email"
import { mergeTagLists, parseTagsCell } from "@/lib/tags"
import {
  contactStatusFromUnsubscribed,
  effectiveContactStatus,
  type ContactStatus,
  type ContactStatusInput,
} from "@/lib/contact-status"
import type { Contact } from "@/lib/db"
import type { SuppressionReason } from "@/lib/suppression"

export function parseUnsubscribedFlag(value: string | undefined): boolean {
  const normalized = (value ?? "").trim().toLowerCase()
  return (
    normalized === "1" ||
    normalized === "true" ||
    normalized === "yes" ||
    normalized === "y" ||
    normalized === "unsubscribed"
  )
}

export interface ImportedRowState {
  status: ContactStatus
  /** The global suppression the row implies, or null when it is only a local state. */
  suppression: SuppressionReason | null
}

/**
 * What a row that is not sendable means for the address itself. A row is imported into one
 * list, but an unsubscribe or a hard bounce is a fact about the address: writing only the
 * contact status leaves the person reachable through every other list they are on.
 */
export function importedRowState(row: ContactStatusInput): ImportedRowState {
  const status = effectiveContactStatus(row)
  if (status === "unsubscribed") return { status, suppression: "unsubscribed" }
  if (status === "cleaned") return { status, suppression: "bounced" }
  // `pending` and `archived` are local states a later send may legitimately revisit.
  return { status, suppression: null }
}

/** Every suppression an import has to write, deduped by address, strongest reason first. */
export function importSuppressions(
  rows: ReadonlyArray<{ email: string } & ContactStatusInput>,
): Array<{ email: string; reason: SuppressionReason }> {
  const byEmail = new Map<string, SuppressionReason>()
  for (const row of rows) {
    const { suppression } = importedRowState(row)
    if (!suppression) continue
    const email = normalizeEmail(row.email)
    if (!email) continue
    // Both import paths funnel through here, so an address that is both bounced and
    // unsubscribed records the reason that outranks the other.
    byEmail.set(email, byEmail.get(email) === "unsubscribed" ? "unsubscribed" : suppression)
  }
  return [...byEmail.entries()].map(([email, reason]) => ({ email, reason }))
}

export interface ImportOutcomeRow {
  email: string
  firstName: string
  lastName: string
  customData: Record<string, string>
  /** The row's own verdict, when the file said something more specific than "subscribed". */
  status?: ContactStatus
  /** Consent date from the file; the import time is only a fallback for a format that has none. */
  at?: Date
}

export interface ImportOutcome {
  contacts: Omit<Contact, "id">[]
  /** The global suppressions the same rows imply, so both import paths write the same pair. */
  suppressions: Array<{ email: string; reason: SuppressionReason }>
}

/**
 * The single place that turns an import plan into rows. A row that is not sendable is a fact
 * about the address, so the contact status and the global suppression are always produced
 * together: writing only the status would leave the person reachable through every other list.
 */
export function buildImportOutcome(args: {
  listId: number
  /** The rows that become new contact rows. */
  rows: readonly ImportOutcomeRow[]
  /**
   * Rows whose suppression still has to be written even though no contact row is created for
   * them — an address already on the list whose export says it unsubscribed, for instance.
   * Defaults to `rows`.
   */
  suppressionRows?: ReadonlyArray<{ email: string } & ContactStatusInput>
  consentSource: string
  importedAt: Date
}): ImportOutcome {
  const contacts: Omit<Contact, "id">[] = []
  const suppressionInput: Array<{ email: string } & ContactStatusInput> = [...(args.suppressionRows ?? [])]

  for (const row of args.rows) {
    const { status } = importedRowState({ status: row.status ?? contactStatusFromUnsubscribed(false) })
    const at = row.at ?? args.importedAt
    contacts.push({
      listId: args.listId,
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      customData: row.customData,
      // A file that carries the opt-in date is the real consent date; falling back to now would
      // claim a consent the operator cannot prove, but for a format without one it is all there is.
      subscribedAt: at,
      unsubscribed: status === "unsubscribed",
      status,
      consent: { source: args.consentSource, at },
    })
    if (!args.suppressionRows) suppressionInput.push({ email: row.email, status })
  }

  return { contacts, suppressions: importSuppressions(suppressionInput) }
}

// --- What to do with a contact the list already has ---

/**
 * An import that meets an existing contact has to pick one behaviour, and pick it for
 * custom data *and* tags together. The old planner had none: the row was counted as
 * "already in list" and skipped, then its tags were written anyway — so a row could be reported
 * as skipped and still mutate the contact, which is exactly the kind of half-answer an operator
 * cannot audit.
 */
export type ImportUpsertMode = "skip" | "fillEmpty" | "overwrite"

export const IMPORT_UPSERT_MODES: readonly ImportUpsertMode[] = ["skip", "fillEmpty", "overwrite"]

/**
 * The safe default. A re-import is usually a refresh of a file the operator already has, so it
 * must not silently replace a value someone typed into the app after the export was taken.
 */
export const DEFAULT_IMPORT_UPSERT_MODE: ImportUpsertMode = "fillEmpty"

export const IMPORT_UPSERT_MODE_LABELS: Record<ImportUpsertMode, string> = {
  skip: "Skip existing contacts",
  fillEmpty: "Update empty fields only",
  overwrite: "Overwrite existing values",
}

export const IMPORT_UPSERT_MODE_HINTS: Record<ImportUpsertMode, string> = {
  skip: "An address already on this list is left exactly as it is, tags included.",
  fillEmpty: "Fills in fields this contact has never had a value for. A value already set is never replaced.",
  overwrite: "Replaces the fields the file carries with the file's value, tags included.",
}

/** What the planner knows about a contact that is already on the list. */
export interface ExistingContactSnapshot {
  email: string
  firstName?: string
  lastName?: string
  customData?: Record<string, string>
}

/** One existing contact the import is allowed to change. */
export interface ContactImportUpdate {
  email: string
  /** Only the keys this mode is willing to write; an empty record means nothing to change. */
  customData: Record<string, string>
  /** Tags to add. Tags are a set, so an update never removes one. */
  tags: string[]
  firstName?: string
  lastName?: string
}

// --- Rejections ---

export type ImportRejectionReason = "invalid-email" | "duplicate-in-file" | "already-in-list" | "suppressed"

export const IMPORT_REJECTION_REASON_LABELS: Record<ImportRejectionReason, string> = {
  "invalid-email": "Not a valid address",
  "duplicate-in-file": "Repeated in the file",
  "already-in-list": "Already on this list",
  suppressed: "On the suppression list",
}

/**
 * How many rejections the plan carries. A malformed export can be every row, and holding a
 * hundred thousand objects to show eight of them is not worth the memory; past this point the
 * count keeps growing and the list stops, and the dialog says so.
 */
export const IMPORT_REJECTION_LIMIT = 2000

export interface ImportRejection {
  /** Line in the file, counting the header as line 1. Blank lines are not represented in the parsed rows. */
  line: number
  email: string
  reason: ImportRejectionReason
}

export const IMPORT_REJECTION_HEADERS = ["line", "email", "reason"] as const

/** One row of the rejection CSV, with the reason already spelled the way a person reads it. */
export interface ImportRejectionCsvRow {
  line: number
  email: string
  reason: string
}

export function rejectionCsvRows(rejections: readonly ImportRejection[]): ImportRejectionCsvRow[] {
  return rejections.map((row) => ({
    line: row.line,
    email: row.email,
    reason: IMPORT_REJECTION_REASON_LABELS[row.reason],
  }))
}

export function rejectionRowsForCsv(rejections: readonly ImportRejectionCsvRow[]): string[][] {
  return [Array.from(IMPORT_REJECTION_HEADERS), ...rejections.map((row) => [String(row.line), row.email, row.reason])]
}

// --- The plan ---

export interface ContactImportRow {
  email: string
  firstName: string
  lastName: string
  customData: Record<string, string>
  unsubscribed: boolean
  tags: string[]
}

export interface ContactTagAssignment {
  email: string
  tags: string[]
}

export interface ContactImportPlan {
  toAdd: ContactImportRow[]
  /**
   * Contacts already on the list that this mode is willing to change. Empty in `skip` mode,
   * which is what makes "skipped" and "never touched" the same statement.
   */
  updates: ContactImportUpdate[]
  /**
   * Every tag write the import will perform, for new contacts and for the existing ones the mode
   * allows. This is the list to hand to `applyImportOutcome`: a rejected row contributes no tags,
   * which is the fix for a row being reported as skipped and mutated anyway.
   */
  tagsByEmail: ContactTagAssignment[]
  /** Tags for the rows that become new contact rows. */
  tagsToAdd: ContactTagAssignment[]
  invalid: number
  duplicatesInFile: number
  alreadyInList: number
  suppressedSkipped: number
  /** The first `IMPORT_REJECTION_LIMIT` rejections, in file order. */
  rejected: ImportRejection[]
  /** How many rows were rejected in total, which may exceed `rejected.length`. */
  rejectedTotal: number
  upsert: ImportUpsertMode
}

function isEmptyValue(value: string | undefined): boolean {
  return (value ?? "").trim().length === 0
}

/**
 * What an existing contact should receive from a row, under the chosen mode. `snapshot` is
 * absent when the caller only supplied addresses; then "is this field empty?" has no answer, and
 * `fillEmpty` writes nothing rather than guessing and overwriting.
 */
function updateForExisting(args: {
  row: {
    email: string
    firstName: string
    lastName: string
    customData: Record<string, string>
  }
  tags: readonly string[]
  snapshot: ExistingContactSnapshot | undefined
  mode: Exclude<ImportUpsertMode, "skip">
}): ContactImportUpdate | null {
  const { row, tags, snapshot, mode } = args
  const customData: Record<string, string> = {}

  for (const [name, value] of Object.entries(row.customData)) {
    if (!value) continue
    if (mode === "overwrite") {
      customData[name] = value
      continue
    }
    // `fillEmpty`: the contact's own value wins, because the operator may have set it here after
    // the export was taken. An unknown snapshot means unknown emptiness, so nothing is written.
    if (snapshot && isEmptyValue(snapshot.customData?.[name])) customData[name] = value
  }

  // Tags are additive in both modes that touch the contact: there is no "the file says this
  // contact has no tags" statement in a CSV, so removing one is never something an import can say.
  const existingTags = mergeTagLists([], tags)

  let firstName: string | undefined
  let lastName: string | undefined
  if (row.firstName && (mode === "overwrite" || (snapshot && isEmptyValue(snapshot.firstName)))) {
    firstName = row.firstName
  }
  if (row.lastName && (mode === "overwrite" || (snapshot && isEmptyValue(snapshot.lastName)))) {
    lastName = row.lastName
  }

  const changed = Object.keys(customData).length > 0 || existingTags.length > 0 || firstName || lastName
  if (!changed) return null
  return { email: row.email, customData, tags: existingTags, firstName, lastName }
}

/**
 * Turns parsed rows into everything an import writes. Dedupe, invalid rows, existing contacts and
 * suppressions are decided here and nowhere else; the two file formats both call this and only
 * differ in how a row's extra columns are read.
 */
export function planContactImport(args: {
  dataRows: string[][]
  mapping: {
    email: number
    firstName?: number
    lastName?: number
    unsubscribed?: number
    tags?: number
    custom: Record<string, number>
  }
  /** Addresses already on the list. Membership only; see `existingContacts` for their values. */
  existingEmails: Iterable<string>
  /**
   * The existing rows themselves, when the caller has them. Required for `fillEmpty` to know
   * which fields are empty; without it that mode writes no custom data at all.
   */
  existingContacts?: readonly ExistingContactSnapshot[]
  suppressedEmails: Iterable<string>
  upsert?: ImportUpsertMode
}): ContactImportPlan {
  const mode = args.upsert ?? DEFAULT_IMPORT_UPSERT_MODE
  const existing = new Set(Array.from(args.existingEmails, (email) => normalizeEmail(email)))
  const snapshots = new Map<string, ExistingContactSnapshot>()
  for (const row of args.existingContacts ?? []) {
    snapshots.set(normalizeEmail(row.email), row)
  }
  const suppressed = new Set(Array.from(args.suppressedEmails, (email) => normalizeEmail(email)))

  const seenInFile = new Set<string>()
  const tagsByEmail = new Map<string, string[]>()
  const pending: Omit<ContactImportRow, "tags">[] = []
  const updates: ContactImportUpdate[] = []
  const rejected: ImportRejection[] = []
  const counters = { invalid: 0, duplicatesInFile: 0, alreadyInList: 0, suppressedSkipped: 0, rejectedTotal: 0 }

  function reject(line: number, email: string, reason: ImportRejectionReason): void {
    counters.rejectedTotal += 1
    if (rejected.length < IMPORT_REJECTION_LIMIT) rejected.push({ line, email, reason })
  }

  args.dataRows.forEach((row, index) => {
    // The header is line 1, so the first data row is line 2. `parseCSV` drops wholly blank rows,
    // which means this is the line the row would occupy in a file without them.
    const line = index + 2
    const email = normalizeEmail(row[args.mapping.email] ?? "")
    if (!isValidEmail(email)) {
      counters.invalid += 1
      reject(line, email || (row[args.mapping.email] ?? "").trim(), "invalid-email")
      return
    }

    // Tags are collected before the row is judged, because they belong to the address: a
    // duplicate in the file still contributes its tags to the one row that is imported, and an
    // existing contact only keeps them if the mode allows the update.
    if (args.mapping.tags !== undefined) {
      const rowTags = parseTagsCell(row[args.mapping.tags] ?? "")
      if (rowTags.length > 0) {
        tagsByEmail.set(email, mergeTagLists(tagsByEmail.get(email) ?? [], rowTags))
      }
    }

    if (seenInFile.has(email)) {
      counters.duplicatesInFile += 1
      reject(line, email, "duplicate-in-file")
      return
    }
    seenInFile.add(email)

    const customData: Record<string, string> = {}
    for (const [name, index] of Object.entries(args.mapping.custom)) {
      const value = row[index]?.trim()
      if (value) customData[name] = value
    }
    const candidate = {
      email,
      firstName: args.mapping.firstName !== undefined ? (row[args.mapping.firstName]?.trim() ?? "") : "",
      lastName: args.mapping.lastName !== undefined ? (row[args.mapping.lastName]?.trim() ?? "") : "",
      customData,
    }

    if (existing.has(email)) {
      counters.alreadyInList += 1
      if (mode === "skip") {
        // Skipped means skipped: no tags, no custom data, nothing written for this address.
        reject(line, email, "already-in-list")
        return
      }
      const update = updateForExisting({
        row: candidate,
        tags: tagsByEmail.get(email) ?? [],
        snapshot: snapshots.get(email),
        mode,
      })
      if (update) updates.push(update)
      return
    }

    if (suppressed.has(email)) {
      counters.suppressedSkipped += 1
      reject(line, email, "suppressed")
      return
    }

    pending.push({
      ...candidate,
      unsubscribed: parseUnsubscribedFlag(
        args.mapping.unsubscribed !== undefined ? row[args.mapping.unsubscribed] : undefined,
      ),
    })
  })

  const toAdd = pending.map((row) => ({
    ...row,
    tags: tagsByEmail.get(row.email) ?? [],
  }))

  // Only the rows the import actually writes may carry tags. An address that was rejected as
  // duplicate, invalid, skipped or suppressed contributes nothing, which is what makes the
  // reported outcome and the mutation the same event.
  const writtenTags: ContactTagAssignment[] = [
    ...toAdd.filter((row) => row.tags.length > 0).map((row) => ({ email: row.email, tags: row.tags })),
    ...updates.filter((update) => update.tags.length > 0).map((update) => ({ email: update.email, tags: update.tags })),
  ]

  return {
    toAdd,
    updates,
    tagsByEmail: writtenTags,
    tagsToAdd: toAdd.filter((row) => row.tags.length > 0).map((row) => ({ email: row.email, tags: row.tags })),
    invalid: counters.invalid,
    duplicatesInFile: counters.duplicatesInFile,
    alreadyInList: counters.alreadyInList,
    suppressedSkipped: counters.suppressedSkipped,
    rejected,
    rejectedTotal: counters.rejectedTotal,
    upsert: mode,
  }
}
