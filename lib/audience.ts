export interface SegmentFieldCondition {
  name: string
  op: "equals" | "contains"
  value: string
}

export interface SegmentCriteria {
  listIds: number[]
  tags: string[]
  tagMatch: "any" | "all"
  subscription: "subscribed" | "any"
  fieldCondition?: SegmentFieldCondition
}

export interface SegmentContact {
  email: string
  listId: number
  unsubscribed: boolean
  customData?: Record<string, string>
  membershipListIds?: number[]
}

function tagKey(value: string): string {
  return value.trim().toLowerCase()
}

function fieldText(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase()
}

export function contactMatchesSegment(
  contact: SegmentContact,
  tags: readonly string[],
  segment: SegmentCriteria,
): boolean {
  const membership = contact.membershipListIds?.length ? contact.membershipListIds : [contact.listId]
  if (segment.listIds.length > 0 && !segment.listIds.some((listId) => membership.includes(listId))) {
    return false
  }

  if (segment.subscription === "subscribed" && contact.unsubscribed) {
    return false
  }

  const wanted = segment.tags.map(tagKey).filter(Boolean)
  if (wanted.length > 0) {
    const have = new Set(tags.map(tagKey).filter(Boolean))
    const matches =
      segment.tagMatch === "all" ? wanted.every((tag) => have.has(tag)) : wanted.some((tag) => have.has(tag))
    if (!matches) return false
  }

  const condition = segment.fieldCondition
  if (condition && condition.name.trim()) {
    const actual = fieldText(contact.customData?.[condition.name])
    const expected = fieldText(condition.value)
    if (condition.op === "equals") {
      if (actual !== expected) return false
    } else if (!actual.includes(expected)) {
      return false
    }
  }

  return true
}

export function filterContactsBySegment<T extends SegmentContact>(
  contacts: readonly T[],
  tagsByEmail: ReadonlyMap<string, readonly string[]> | Readonly<Record<string, readonly string[]>>,
  segment: SegmentCriteria,
): T[] {
  const lookup = tagsByEmail instanceof Map ? tagsByEmail : new Map(Object.entries(tagsByEmail))
  return contacts.filter((contact) => {
    const email = contact.email.trim().toLowerCase()
    return contactMatchesSegment(contact, lookup.get(email) ?? [], segment)
  })
}

export interface PersonRecord extends SegmentContact {
  customData: Record<string, string>
  membershipListIds: number[]
}

export function groupPeopleByEmail<
  T extends { email: string; listId: number; unsubscribed: boolean; customData?: Record<string, string> },
>(contacts: readonly T[]): PersonRecord[] {
  const people = new Map<string, PersonRecord>()
  for (const contact of contacts) {
    const email = contact.email.trim().toLowerCase()
    if (!email) continue
    const existing = people.get(email)
    if (!existing) {
      people.set(email, {
        email,
        listId: contact.listId,
        unsubscribed: contact.unsubscribed,
        customData: { ...(contact.customData ?? {}) },
        membershipListIds: [contact.listId],
      })
      continue
    }
    if (!existing.membershipListIds.includes(contact.listId)) {
      existing.membershipListIds.push(contact.listId)
    }
    if (contact.unsubscribed) existing.unsubscribed = true
  }
  return [...people.values()]
}

export function countPeopleInSegment<
  T extends { email: string; listId: number; unsubscribed: boolean; customData?: Record<string, string> },
>(
  contacts: readonly T[],
  tagsByEmail: ReadonlyMap<string, readonly string[]>,
  segment: SegmentCriteria,
): number {
  return groupPeopleByEmail(contacts).filter((person) =>
    contactMatchesSegment(person, tagsByEmail.get(person.email) ?? [], segment),
  ).length
}
