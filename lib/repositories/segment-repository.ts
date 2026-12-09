import { db, type Segment } from "@/lib/db"
import {
  EMPTY_SEGMENT,
  customFieldTypeMap,
  normalizeSegmentDefinition,
  segmentDefinitionProblem,
  type SegmentContext,
  type SegmentDefinition,
} from "@/lib/segments"
import { listTagsByEmail } from "@/lib/repositories/tag-repository"
import { normalizeEmail } from "@/lib/email"

export async function listSegments(): Promise<Segment[]> {
  return db.segments.orderBy("createdAt").reverse().toArray()
}

export function parseSegmentRow(row: Segment): SegmentDefinition {
  try {
    return normalizeSegmentDefinition(JSON.parse(row.definition))
  } catch {
    return { ...EMPTY_SEGMENT }
  }
}

export async function loadSegmentDefinition(segmentId: number | null): Promise<SegmentDefinition | null> {
  if (segmentId == null) return null
  const row = await db.segments.get(segmentId)
  return row ? parseSegmentRow(row) : null
}

export async function saveSegment(input: {
  id?: number
  name: string
  definition: SegmentDefinition
}): Promise<number> {
  // A half-built condition is refused at the door: "is not" with no value matches everyone,
  // and a segment is precisely the thing that must never widen an audience by accident. The
  // declared field types are read here too, so "greater than banana" cannot be saved either.
  const types = await loadSegmentFieldTypes()
  const problem = segmentDefinitionProblem(input.definition, types)
  if (problem) throw new Error(problem)
  const payload = {
    name: input.name.trim() || "Untitled segment",
    definition: JSON.stringify(input.definition),
  }
  if (input.id != null) {
    await db.segments.update(input.id, payload)
    return input.id
  }
  const id = Number(await db.segments.add({ ...payload, createdAt: new Date() }))
  return id
}

export async function deleteSegment(id: number): Promise<void> {
  await db.segments.delete(id)
  // A campaign pointing at a deleted segment would silently send to the full lists, which is
  // the opposite of what the operator asked for, so the reference is dropped explicitly.
  const referencing = await db.newsletters.filter((row) => row.segmentId === id).toArray()
  for (const row of referencing) {
    if (row.id != null) await db.newsletters.update(row.id, { segmentId: null })
  }
}

/**
 * Every list's declared custom-field types, as one map. A segment is evaluated against whatever
 * the lists say today, so retyping a field from text to number changes how an existing condition
 * compares — which is the honest behaviour: the declaration is the contract.
 */
export async function loadSegmentFieldTypes(): Promise<ReturnType<typeof customFieldTypeMap>> {
  const lists = await db.emailLists.toArray()
  return customFieldTypeMap(lists)
}

/**
 * Tags for the whole audience in one query, rather than one lookup per contact.
 *
 * The clock is read exactly once here. Every contact in this resolution is judged against that
 * single reading, and the composer's recipient count and the send both resolve through this
 * function, so a `withinLastDays` condition cannot mean two different things to the number on
 * screen and the emails that leave.
 */
export async function loadSegmentContext(
  emails: readonly string[],
  sentEmails: Iterable<string>,
): Promise<SegmentContext> {
  const [tags, fieldTypes] = await Promise.all([listTagsByEmail(emails), loadSegmentFieldTypes()])
  return {
    tags,
    sentEmails: new Set(Array.from(sentEmails, (email) => normalizeEmail(email))),
    fieldTypes,
    now: new Date(),
  }
}
