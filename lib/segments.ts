/**
 * Dynamic segments as a small serializable predicate DSL:
 *
 *   { match: "all" | "any", conditions: Array<{ field, op, value }> }
 *
 * Everything here is pure: the caller loads tags, the declared custom-field types and the
 * campaign's send log once and passes them in, so a segment can be evaluated and tested without
 * a database.
 *
 * A field's declared type decides both the operator list the composer offers and the comparison
 * performed here. A `number` field compares numerically, a `date` field compares as dates, and an
 * operator the type does not support never matches: `contains` on a date used to return a
 * plausible-looking answer because every value was compared as text.
 */
import { effectiveContactStatus, isContactStatus, type ContactStatusInput } from "@/lib/contact-status"

/** The declared type of a custom field. Matches `CustomField["type"]` structurally. */
export type SegmentValueType = "text" | "number" | "date"

export type SegmentOperator =
  | "is"
  | "isNot"
  | "in"
  | "contains"
  | "startsWith"
  | "endsWith"
  | "before"
  | "after"
  | "withinLastDays"
  | "greaterThan"
  | "lessThan"
  | "isEmpty"
  | "isNotEmpty"

export const SEGMENT_OPERATORS: readonly SegmentOperator[] = [
  "is",
  "isNot",
  "in",
  "contains",
  "startsWith",
  "endsWith",
  "before",
  "after",
  "withinLastDays",
  "greaterThan",
  "lessThan",
  "isEmpty",
  "isNotEmpty",
]

export type SegmentField =
  "status" | "tag" | "listId" | "subscribedAt" | `custom.${string}` | "campaignSent" | "campaignNotSent"

export interface SegmentCondition {
  field: string
  op: SegmentOperator
  value: string
}

export interface SegmentDefinition {
  match: "all" | "any"
  conditions: SegmentCondition[]
}

export interface SegmentSubject extends ContactStatusInput {
  email: string
  listId: number
  subscribedAt: Date | string | null
  customData?: Record<string, string>
}

export interface SegmentContext {
  /** Tags keyed by normalized email. */
  tags: Map<string, string[]>
  /** Emails this campaign already delivered to in the current run. */
  sentEmails: Set<string>
  /**
   * Declared type per custom field name. Absent means "text", which keeps a segment built before
   * the type existed readable and keeps this module usable without a database.
   */
  fieldTypes?: ReadonlyMap<string, SegmentValueType>
  /**
   * The clock `withinLastDays` is measured against. The caller reads it once per resolution so
   * the recipient count in the composer and the send itself agree on what "the last 30 days"
   * means; absent, the evaluator reads the wall clock itself.
   */
  now?: Date
}

export const EMPTY_SEGMENT: SegmentDefinition = { match: "all", conditions: [] }

export function isSegmentOperator(value: unknown): value is SegmentOperator {
  return typeof value === "string" && (SEGMENT_OPERATORS as readonly string[]).includes(value)
}

// --- Field kinds and the type-derived operator set ---

export type SegmentFieldKind = "status" | "tag" | "list" | "date" | "campaign" | "custom" | "unknown"

export function segmentFieldKind(field: string): SegmentFieldKind {
  const name = field.trim()
  if (name === "status") return "status"
  if (name === "tag") return "tag"
  if (name === "listId") return "list"
  if (name === "subscribedAt") return "date"
  if (name === "campaignSent" || name === "campaignNotSent") return "campaign"
  if (name.startsWith("custom.")) return "custom"
  return "unknown"
}

/**
 * The operators a field can honestly support. The composer renders exactly this list, and the
 * evaluator refuses anything outside it, so the two can never drift apart.
 *
 * `isEmpty` / `isNotEmpty` are offered for every field, because "has a phone number" and "was
 * never filled" were previously inexpressible. On the two enumerated fields (status, list) the
 * answer is a constant — a contact row always has both — which fails closed rather than open.
 */
export function operatorsForField(field: string, type: SegmentValueType = "text"): SegmentOperator[] {
  switch (segmentFieldKind(field)) {
    case "status":
      return ["is", "isNot", "in", "isEmpty", "isNotEmpty"]
    case "tag":
      return ["is", "isNot", "contains", "in", "isEmpty", "isNotEmpty"]
    case "list":
      return ["is", "isNot", "in", "isEmpty", "isNotEmpty"]
    case "date":
      return ["is", "before", "after", "withinLastDays", "isEmpty", "isNotEmpty"]
    case "campaign":
      // A campaign-log field is already a predicate; it has no value and no empty state.
      return ["is", "isNot"]
    case "custom":
      if (type === "number") return ["is", "isNot", "greaterThan", "lessThan", "isEmpty", "isNotEmpty"]
      if (type === "date") return ["is", "before", "after", "withinLastDays", "isEmpty", "isNotEmpty"]
      return ["is", "isNot", "contains", "startsWith", "endsWith", "isEmpty", "isNotEmpty"]
    default:
      return ["is", "isNot", "isEmpty", "isNotEmpty"]
  }
}

export function operatorSupported(field: string, op: SegmentOperator, type: SegmentValueType = "text"): boolean {
  return operatorsForField(field, type).includes(op)
}

/** The type a field is compared as. `subscribedAt` is a date; an undeclared custom field is text. */
export function segmentFieldValueType(field: string, types?: ReadonlyMap<string, SegmentValueType>): SegmentValueType {
  const kind = segmentFieldKind(field)
  if (kind === "date") return "date"
  if (kind === "custom") return types?.get(customFieldName(field)) ?? "text"
  return "text"
}

export function customFieldName(field: string): string {
  return field.trim().slice("custom.".length)
}

/**
 * Custom field names are declared per list. A name is assumed to mean one thing across lists, so
 * the first declaration wins: a list that calls "Age" a number and another that calls it text
 * would otherwise make the same condition behave differently depending on where it was saved.
 */
export function customFieldTypeMap(
  lists: ReadonlyArray<{ customFields: ReadonlyArray<{ name: string; type: SegmentValueType }> }>,
): Map<string, SegmentValueType> {
  const types = new Map<string, SegmentValueType>()
  for (const list of lists) {
    for (const field of list.customFields) {
      const name = field.name.trim()
      if (!name || types.has(name)) continue
      types.set(name, field.type)
    }
  }
  return types
}

// --- Completeness ---

export function operatorNeedsValue(op: SegmentOperator): boolean {
  return op !== "isEmpty" && op !== "isNotEmpty"
}

/**
 * `campaignSent` / `campaignNotSent` are the only fields whose value is ignored, so every other
 * condition needs one. A half-filled condition is not a statement about a contact.
 */
export function segmentConditionNeedsValue(field: string, op: SegmentOperator = "is"): boolean {
  if (!operatorNeedsValue(op)) return false
  return segmentFieldKind(field) !== "campaign"
}

export type SegmentConditionIssue = "missing-value" | "invalid-days" | "invalid-number" | "invalid-date"

export const SEGMENT_CONDITION_ISSUE_HINTS: Record<SegmentConditionIssue, string> = {
  "missing-value": "needs a value",
  "invalid-days": "needs a number of days",
  "invalid-number": "needs a number",
  "invalid-date": "needs a date",
}

export function parseSegmentNumber(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/** Whole positive days, the only thing "within the last N days" can mean. */
export function parseDayWindow(value: string): number | null {
  const parsed = parseSegmentNumber(value)
  return parsed != null && Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

/**
 * What is wrong with a condition, or null when it is ready to run. A number field with `banana`
 * in it is not a filter, and letting it through would either match nobody silently or — worse —
 * widen the audience, so it blocks the save and the send.
 */
export function segmentConditionIssue(
  condition: SegmentCondition,
  types?: ReadonlyMap<string, SegmentValueType>,
): SegmentConditionIssue | null {
  if (!segmentConditionNeedsValue(condition.field, condition.op)) return null
  const value = condition.value.trim()
  if (!value) return "missing-value"
  if (condition.op === "withinLastDays") return parseDayWindow(value) == null ? "invalid-days" : null
  const type = segmentFieldValueType(condition.field, types)
  if (condition.op === "before" || condition.op === "after") {
    return parseSegmentDate(value) ? null : "invalid-date"
  }
  if (type === "number") return parseSegmentNumber(value) == null ? "invalid-number" : null
  // `is` / `isNot` on a date field is a day comparison, so the value has to be a date; every
  // other operator (`contains` and friends) is text and needs no further check.
  if (type === "date" && (condition.op === "is" || condition.op === "isNot")) {
    return parseSegmentDate(value) ? null : "invalid-date"
  }
  return null
}

export function isSegmentConditionComplete(
  condition: SegmentCondition,
  types?: ReadonlyMap<string, SegmentValueType>,
): boolean {
  return segmentConditionIssue(condition, types) == null
}

export function incompleteSegmentConditions(
  def: SegmentDefinition,
  types?: ReadonlyMap<string, SegmentValueType>,
): SegmentCondition[] {
  return def.conditions.filter((condition) => !isSegmentConditionComplete(condition, types))
}

/** True when nothing in the definition is waiting for a value. */
export function isSegmentDefinitionComplete(
  def: SegmentDefinition,
  types?: ReadonlyMap<string, SegmentValueType>,
): boolean {
  return incompleteSegmentConditions(def, types).length === 0
}

function normalizeConditions(value: unknown): SegmentCondition[] {
  if (!Array.isArray(value)) return []
  const conditions: SegmentCondition[] = []
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue
    const row = item as Record<string, unknown>
    const field = typeof row.field === "string" ? row.field.trim() : ""
    if (!field) continue
    const op = isSegmentOperator(row.op) ? row.op : "is"
    // Values are always strings: the conditions travel through JSON and form inputs.
    const raw = row.value
    const conditionValue = typeof raw === "string" ? raw : raw == null ? "" : String(raw)
    // An incomplete condition is kept, not dropped: dropping the only condition of an `all`
    // segment would turn it into "everyone", which is the opposite of what the operator meant.
    // `isSegmentDefinitionComplete` reports it and `evaluateSegment` refuses to match on it.
    conditions.push({ field, op, value: conditionValue })
  }
  return conditions
}

/** Tolerates anything a stored row or a backup file may hold. */
export function normalizeSegmentDefinition(input: unknown): SegmentDefinition {
  if (typeof input !== "object" || input === null) return { ...EMPTY_SEGMENT }
  const row = input as Record<string, unknown>
  return {
    match: row.match === "any" ? "any" : "all",
    conditions: normalizeConditions(row.conditions),
  }
}

// --- Evaluation ---

function normalizedEmail(value: string): string {
  return value.trim().toLowerCase()
}

function lower(value: string): string {
  return value.trim().toLowerCase()
}

function splitValues(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
}

/** `YYYY-MM-DD` counts as local midnight, anything else is parsed as an instant. */
export function parseSegmentDate(value: string): Date | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (dateOnly) {
    const date = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    return Number.isNaN(date.getTime()) ? null : date
  }
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function sameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function tagsFor(subject: SegmentSubject, ctx: SegmentContext): string[] {
  return ctx.tags.get(normalizedEmail(subject.email)) ?? []
}

function matchStatus(subject: SegmentSubject, op: SegmentOperator, value: string): boolean {
  const status = effectiveContactStatus(subject)
  // Every contact row resolves to some status, so "empty" is never a state it can be in.
  if (op === "isEmpty") return false
  if (op === "isNotEmpty") return true
  const wanted = lower(value)
  if (op === "in") {
    const list = splitValues(value).map(lower)
    return list.includes(status)
  }
  const listed = isContactStatus(wanted) ? wanted : null
  // An unrecognised status is not a statement about any contact, so neither `is` nor `is not`
  // may match on it; "not a status we know" used to mean "everyone".
  if (listed == null) return false
  return op === "isNot" ? status !== listed : status === listed
}

function matchTag(subject: SegmentSubject, op: SegmentOperator, value: string, ctx: SegmentContext): boolean {
  const tags = tagsFor(subject, ctx).map(lower)
  if (op === "isEmpty") return tags.length === 0
  if (op === "isNotEmpty") return tags.length > 0
  const wanted = lower(value)
  switch (op) {
    case "is":
      return tags.includes(wanted)
    case "isNot":
      return !tags.includes(wanted)
    case "contains":
      return tags.some((tag) => tag.includes(wanted))
    case "in":
      return splitValues(value)
        .map(lower)
        .some((tag) => tags.includes(tag))
    default:
      return false
  }
}

function matchListId(subject: SegmentSubject, op: SegmentOperator, value: string): boolean {
  // A list condition with nothing parseable in it names no list, so it cannot exclude one
  // either: `is not` must not turn into "every list".
  if (op === "isEmpty" || op === "isNotEmpty") {
    // A contact row always has a list; there is no empty state to describe.
    return op === "isNotEmpty"
  }
  const wanted = splitValues(value).map((part) => Number(part))
  if (wanted.length === 0 || wanted.some((id) => !Number.isInteger(id))) return false
  switch (op) {
    case "is":
      return wanted[0] === subject.listId
    case "isNot":
      return wanted[0] !== subject.listId
    case "in":
      return wanted.includes(subject.listId)
    default:
      return false
  }
}

/**
 * Every date comparison in the DSL goes through here, so `is`, `before`, `after` and
 * `withinLastDays` agree with each other on calendars, instants and the clock.
 *
 * `now` is passed in rather than read here, because a resolution must be one reading of the
 * clock: every condition in a segment, and every recipient in it, is judged against the same
 * instant. `loadSegmentContext` takes that reading once per resolution, and both the composer's
 * recipient count and the send resolve through the same resolver.
 */
function matchDate(at: Date | null, op: SegmentOperator, value: string, now: Date): boolean {
  if (op === "isEmpty") return at == null
  if (op === "isNotEmpty") return at != null
  if (!at) return false
  if (op === "withinLastDays") {
    const days = parseDayWindow(value)
    if (days == null) return false
    // Whole calendar days: the window opens at midnight `days - 1` days ago and ends now, so
    // "within the last 30 days" means today plus the 29 days before it.
    //
    // The window is anchored to midnight, not to the millisecond, precisely so the number the
    // composer displays and the audience the send resolves cannot disagree. Two resolutions a
    // few minutes apart both land inside the same window; a window that slid with the clock would
    // let a contact at the boundary be counted and then not sent to. Only a send that crosses
    // midnight can honestly differ, because at midnight the window really has moved.
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).getTime()
    return at.getTime() >= start && at.getTime() <= now.getTime()
  }
  const bound = parseSegmentDate(value)
  if (!bound) return false
  if (op === "before") return at.getTime() < bound.getTime()
  if (op === "after") return at.getTime() > bound.getTime()
  if (op === "isNot") return !sameCalendarDay(at, bound)
  return sameCalendarDay(at, bound)
}

function matchSubscribedAt(subject: SegmentSubject, op: SegmentOperator, value: string, now: Date): boolean {
  const at = subject.subscribedAt == null ? null : new Date(subject.subscribedAt)
  return matchDate(at && !Number.isNaN(at.getTime()) ? at : null, op, value, now)
}

function matchText(actual: string, op: SegmentOperator, value: string): boolean {
  const normalizedActual = lower(actual)
  const wanted = lower(value)
  switch (op) {
    case "is":
      return normalizedActual === wanted
    case "isNot":
      return normalizedActual !== wanted
    case "contains":
      return wanted.length > 0 && normalizedActual.includes(wanted)
    case "startsWith":
      return wanted.length > 0 && normalizedActual.startsWith(wanted)
    case "endsWith":
      return wanted.length > 0 && normalizedActual.endsWith(wanted)
    default:
      return false
  }
}

function matchCustom(
  subject: SegmentSubject,
  name: string,
  op: SegmentOperator,
  value: string,
  ctx: SegmentContext,
): boolean {
  const actual = subject.customData?.[name] ?? ""
  const present = actual.trim().length > 0
  const type = segmentFieldValueType(`custom.${name}`, ctx.fieldTypes)

  // An operator the declared type does not support is not a filter: it matches nobody instead of
  // answering a question that was never asked. `contains` on a date is the case that used to
  // return a plausible-looking yes. `in` on text is the exception — it is no longer offered, but
  // a segment saved while it was still accepted keeps working instead of silently matching nobody.
  const legacyTextIn = op === "in" && type === "text"
  if (!legacyTextIn && !operatorSupported(`custom.${name}`, op, type)) return false

  if (op === "isEmpty") return !present
  if (op === "isNotEmpty") return present

  if (type === "number") {
    const wanted = parseSegmentNumber(value)
    if (wanted == null) return false
    if (!present) {
      // A blank cell is not a number, but it is also not equal to one: `is` stays false while
      // `is not` matches, mirroring the text fields. `isEmpty` is the operator to reach for.
      return op === "isNot"
    }
    const numeric = parseSegmentNumber(actual)
    if (numeric == null) return op === "isNot"
    if (op === "greaterThan") return numeric > wanted
    if (op === "lessThan") return numeric < wanted
    if (op === "isNot") return numeric !== wanted
    return numeric === wanted
  }

  if (type === "date") {
    const parsed = parseSegmentDate(actual)
    const now = ctx.now ?? new Date()
    return matchDate(parsed, op, value, now)
  }

  // `in` is not offered for a text field any more, but a segment saved while it was still
  // accepted keeps working instead of silently matching nobody.
  if (op === "in") return splitValues(value).map(lower).includes(lower(actual))
  return matchText(actual, op, value)
}

function matchCampaignLog(
  subject: SegmentSubject,
  field: "campaignSent" | "campaignNotSent",
  op: SegmentOperator,
  ctx: SegmentContext,
): boolean {
  const sent = ctx.sentEmails.has(normalizedEmail(subject.email))
  const wantsSent = field === "campaignSent"
  // `isNot` flips the whole predicate, so "not sent this campaign" is just the inverse.
  return op === "isNot" ? sent !== wantsSent : sent === wantsSent
}

export function evaluateCondition(condition: SegmentCondition, subject: SegmentSubject, ctx: SegmentContext): boolean {
  const field = condition.field.trim()
  const op = condition.op
  const value = condition.value

  // A stored row, a restored backup or a hand-edited definition can still arrive half built even
  // though the composer refuses to save one. "is not" against an empty value would otherwise be
  // true for every contact, so the last line of defence matches nobody instead of everybody.
  if (!isSegmentConditionComplete({ field, op, value }, ctx.fieldTypes)) return false

  const kind = segmentFieldKind(field)
  if (kind === "status") return matchStatus(subject, op, value)
  if (kind === "tag") return matchTag(subject, op, value, ctx)
  if (kind === "list") return matchListId(subject, op, value)
  if (kind === "date") return matchSubscribedAt(subject, op, value, ctx.now ?? new Date())
  if (kind === "campaign") {
    return matchCampaignLog(subject, field as "campaignSent" | "campaignNotSent", op, ctx)
  }
  if (kind === "custom") return matchCustom(subject, customFieldName(field), op, value, ctx)
  return false
}

/**
 * `all` with no conditions matches everyone, which is what an empty segment should mean in a
 * campaign's To field. `any` with no conditions can never be satisfied.
 *
 * The clock is resolved once here, not per condition: every condition in one evaluation — and
 * every contact that evaluation is applied to — is judged against the same instant. A caller that
 * passes `ctx.now` owns that instant (the repository takes it once per audience resolution); a
 * caller that does not gets one reading for the whole segment rather than one per condition.
 */
export function evaluateSegment(def: SegmentDefinition, subject: SegmentSubject, ctx: SegmentContext): boolean {
  if (def.conditions.length === 0) return def.match === "all"
  const context = ctx.now ? ctx : { ...ctx, now: new Date() }
  if (def.match === "any") {
    return def.conditions.some((condition) => evaluateCondition(condition, subject, context))
  }
  return def.conditions.every((condition) => evaluateCondition(condition, subject, context))
}

// --- Reading a segment back to the operator ---

export const SEGMENT_OPERATOR_LABELS: Record<SegmentOperator, string> = {
  is: "is",
  isNot: "is not",
  contains: "contains",
  startsWith: "starts with",
  endsWith: "ends with",
  before: "before",
  after: "after",
  withinLastDays: "within the last",
  greaterThan: "is greater than",
  lessThan: "is less than",
  in: "in",
  isEmpty: "is empty",
  isNotEmpty: "is not empty",
}

const FIELD_LABELS: Record<string, string> = {
  status: "Status",
  tag: "Tag",
  listId: "List",
  subscribedAt: "Subscribed",
  campaignSent: "Campaign sent",
  campaignNotSent: "Campaign not sent",
}

function fieldLabel(field: string): string {
  if (field.startsWith("custom.")) return customFieldName(field)
  return FIELD_LABELS[field] ?? field
}

function conditionText(condition: SegmentCondition): string {
  const label = fieldLabel(condition.field)
  if (segmentFieldKind(condition.field) === "campaign") return label
  const operator = SEGMENT_OPERATOR_LABELS[condition.op]
  if (!operatorNeedsValue(condition.op)) return `${label} ${operator}`
  const value = condition.value.trim()
  // "in the last 30 days" is how an operator says it; the stored form is `withinLastDays 30`.
  if (condition.op === "withinLastDays") {
    return `${label} within the last ${value} ${value === "1" ? "day" : "days"}`
  }
  return `${label} ${operator} ${condition.value}`.trim()
}

export function describeCondition(condition: SegmentCondition, types?: ReadonlyMap<string, SegmentValueType>): string {
  const issue = segmentConditionIssue(condition, types)
  // An unfinished condition is named as such wherever it is read back, so a segment list never
  // displays "Tag is not" as if it were a real filter.
  return issue ? `${conditionText(condition)} (${SEGMENT_CONDITION_ISSUE_HINTS[issue]})` : conditionText(condition)
}

export function describeSegment(def: SegmentDefinition, types?: ReadonlyMap<string, SegmentValueType>): string {
  if (def.conditions.length === 0) return "Everyone"
  const joiner = def.match === "any" ? " or " : " and "
  return def.conditions.map((condition) => describeCondition(condition, types)).join(joiner)
}

/**
 * The message a composer shows instead of saving a half-built segment. Null means the
 * definition is complete.
 */
export function segmentDefinitionProblem(
  def: SegmentDefinition,
  types?: ReadonlyMap<string, SegmentValueType>,
): string | null {
  const broken = def.conditions
    .map((condition) => ({ condition, issue: segmentConditionIssue(condition, types) }))
    .filter((row): row is { condition: SegmentCondition; issue: SegmentConditionIssue } => row.issue != null)
  if (broken.length === 0) return null
  const label = broken.map((row) => conditionText(row.condition)).join(", ")
  if (broken.length === 1) {
    return `This condition ${SEGMENT_CONDITION_ISSUE_HINTS[broken[0].issue]}: ${label}.`
  }
  // A mixed set of problems cannot be named by one hint, so it says what to do instead.
  return `These conditions are not finished: ${label}.`
}
