import { isValidEmail, normalizeEmail } from "@/lib/email"
import { mergeTagLists, parseTagsCell } from "@/lib/tags"

export function parseUnsubscribedFlag(value: string | undefined): boolean {
  const normalized = (value ?? "").trim().toLowerCase()
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "y" || normalized === "unsubscribed"
}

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
  tagsByEmail: ContactTagAssignment[]
  invalid: number
  duplicatesInFile: number
  alreadyInList: number
  suppressedSkipped: number
}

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
  existingEmails: Iterable<string>
  suppressedEmails: Iterable<string>
}): ContactImportPlan {
  const existing = new Set(Array.from(args.existingEmails, (email) => normalizeEmail(email)))
  const suppressed = new Set(Array.from(args.suppressedEmails, (email) => normalizeEmail(email)))
  const seenInFile = new Set<string>()
  const tagsByEmail = new Map<string, string[]>()
  const pending: Omit<ContactImportRow, "tags">[] = []
  let invalid = 0
  let duplicatesInFile = 0
  let alreadyInList = 0
  let suppressedSkipped = 0

  for (const row of args.dataRows) {
    const email = normalizeEmail(row[args.mapping.email] ?? "")
    if (!isValidEmail(email)) {
      invalid++
      continue
    }

    if (args.mapping.tags !== undefined) {
      const rowTags = parseTagsCell(row[args.mapping.tags] ?? "")
      if (rowTags.length > 0) {
        tagsByEmail.set(email, mergeTagLists(tagsByEmail.get(email) ?? [], rowTags))
      }
    }

    if (seenInFile.has(email)) {
      duplicatesInFile++
      continue
    }
    seenInFile.add(email)
    if (existing.has(email)) {
      alreadyInList++
      continue
    }
    if (suppressed.has(email)) {
      suppressedSkipped++
      continue
    }

    const customData: Record<string, string> = {}
    for (const [name, index] of Object.entries(args.mapping.custom)) {
      const value = row[index]?.trim()
      if (value) customData[name] = value
    }

    pending.push({
      email,
      firstName: args.mapping.firstName !== undefined ? (row[args.mapping.firstName]?.trim() ?? "") : "",
      lastName: args.mapping.lastName !== undefined ? (row[args.mapping.lastName]?.trim() ?? "") : "",
      customData,
      unsubscribed: parseUnsubscribedFlag(
        args.mapping.unsubscribed !== undefined ? row[args.mapping.unsubscribed] : undefined,
      ),
    })
  }

  const toAdd = pending.map((row) => ({
    ...row,
    tags: tagsByEmail.get(row.email) ?? [],
  }))

  return {
    toAdd,
    tagsByEmail: [...tagsByEmail.entries()].map(([email, tags]) => ({ email, tags })),
    invalid,
    duplicatesInFile,
    alreadyInList,
    suppressedSkipped,
  }
}
