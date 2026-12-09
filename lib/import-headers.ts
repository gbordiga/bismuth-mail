/**
 * Guessing which CSV column is which. The old guess was `header.includes("mail")`, which mapped
 * "Mailing Address" to the email column and `includes("first")` mapped "First Purchase Date" to
 * the first name — a silent, wrong mapping is worse than no mapping, because the operator sees a
 * filled-in form and assumes the app understood the file.
 *
 * The guess here is token equality against a small explicit alias table first, and a contiguous
 * token run second. A one-word alias only matches a one-word header: "first" is trusted for a
 * column literally called "First", never for "First Purchase Date", which is the whole point.
 * Whatever is left over is reported as unmapped instead of disappearing.
 */

export type ImportColumnRole = "email" | "firstName" | "lastName" | "unsubscribed" | "tags"

export const IMPORT_COLUMN_ROLES: readonly ImportColumnRole[] = [
  "email",
  "firstName",
  "lastName",
  "unsubscribed",
  "tags",
]

export const IMPORT_COLUMN_ROLE_LABELS: Record<ImportColumnRole, string> = {
  email: "Email",
  firstName: "First name",
  lastName: "Last name",
  unsubscribed: "Unsubscribed",
  tags: "Tags",
}

/**
 * The words each role is actually called in the exports people have. Deliberately small: a
 * header that is not in here is surfaced as unmapped, which is honest, rather than guessed at.
 */
export const IMPORT_HEADER_ALIASES: Record<ImportColumnRole, readonly string[]> = {
  email: ["email", "email address", "emailaddress", "e mail", "mail", "primary email", "work email"],
  firstName: ["first name", "firstname", "first", "given name", "givenname", "fname", "nome"],
  lastName: ["last name", "lastname", "last", "surname", "family name", "cognome", "lname"],
  // "status" is a one-word alias, so it matches a column literally called "Status" and nothing
  // else. A generic export's status column is usually the subscribe state, and
  // `parseUnsubscribedFlag` only reads the words that actually say "unsubscribed".
  unsubscribed: ["unsubscribed", "unsub", "opt out", "opted out", "optout", "status"],
  tags: ["tag", "tags", "labels", "segment", "segments"],
}

/**
 * Lowercase, strip anything that is not a letter or digit, collapse whitespace. `E-Mail Address
 * (work)` and `email address work` become the same token list, which is the only normalisation
 * the matching needs.
 */
export function headerTokens(header: string): string[] {
  return header
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
}

const NORMALIZED_ALIASES: Record<ImportColumnRole, string[][]> = Object.fromEntries(
  IMPORT_COLUMN_ROLES.map((role) => [role, IMPORT_HEADER_ALIASES[role].map(headerTokens)]),
) as Record<ImportColumnRole, string[][]>

function containsRun(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  for (let start = 0; start <= haystack.length - needle.length; start++) {
    let matches = true
    for (let i = 0; i < needle.length; i++) {
      if (haystack[start + i] !== needle[i]) {
        matches = false
        break
      }
    }
    if (matches) return true
  }
  return false
}

/** 0 for no match, 1 for a contiguous run, 2 for the whole header being the alias. */
export function roleMatchScore(header: string, role: ImportColumnRole): number {
  const tokens = headerTokens(header)
  if (tokens.length === 0) return 0
  let score = 0
  for (const alias of NORMALIZED_ALIASES[role]) {
    if (alias.length === tokens.length && containsRun(tokens, alias)) {
      score = Math.max(score, 2)
      continue
    }
    // A single-word alias is only trusted on an exact header: "first" inside "First Purchase
    // Date" is a different column, and so is "mail" inside "Mailing Address" — though that one
    // the tokeniser already separates.
    if (alias.length === 1) continue
    if (containsRun(tokens, alias)) score = Math.max(score, 1)
  }
  return score
}

/**
 * The best role for one header, or null. Ties are broken by the declared role order, which puts
 * email first: a column called just "Tags" is a tag column, but a header that plausibly names two
 * roles is more likely the earlier, more structural one.
 */
export function matchImportRole(header: string): ImportColumnRole | null {
  let best: { role: ImportColumnRole; score: number } | null = null
  for (const role of IMPORT_COLUMN_ROLES) {
    const score = roleMatchScore(header, role)
    if (score === 0) continue
    if (!best || score > best.score) best = { role, score }
  }
  return best?.role ?? null
}

export type ImportColumnMapping = Partial<Record<ImportColumnRole, number>>

/**
 * A whole header row at once. Each column is assigned at most one role: a file that has both
 * "Email" and "Email Address" gets the exact-er one for email, and the other is left unmapped
 * rather than being silently overwritten.
 */
export function guessImportMapping(headers: readonly string[]): ImportColumnMapping {
  const bestPerColumn: Array<{ column: number; role: ImportColumnRole; score: number }> = []
  headers.forEach((header, column) => {
    let best: { role: ImportColumnRole; score: number } | null = null
    for (const role of IMPORT_COLUMN_ROLES) {
      const score = roleMatchScore(header, role)
      if (score === 0) continue
      if (!best || score > best.score) best = { role, score }
    }
    if (best) bestPerColumn.push({ column, ...best })
  })

  // Strongest evidence first, then declared role order, then the earlier column.
  bestPerColumn.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const order = IMPORT_COLUMN_ROLES.indexOf(a.role) - IMPORT_COLUMN_ROLES.indexOf(b.role)
    if (order !== 0) return order
    return a.column - b.column
  })

  const mapping: ImportColumnMapping = {}
  const usedColumns = new Set<number>()
  for (const candidate of bestPerColumn) {
    if (mapping[candidate.role] !== undefined) continue
    if (usedColumns.has(candidate.column)) continue
    mapping[candidate.role] = candidate.column
    usedColumns.add(candidate.column)
  }
  return mapping
}

/**
 * Columns the import will not read. Showing these is the other half of an honest guess: a column
 * the operator expected to import used to vanish without a word.
 */
export function unmappedImportColumns(headers: readonly string[], mappedColumns: Iterable<number>): number[] {
  const used = new Set(mappedColumns)
  return headers
    .map((header, index) => ({ header, index }))
    .filter((row) => !used.has(row.index) && row.header.trim().length > 0)
    .map((row) => row.index)
}

/** The column header as a custom-field name, which is what the operator sees in the editor. */
export function customFieldNameForColumn(header: string): string {
  return header.trim().replace(/\s+/g, " ")
}
