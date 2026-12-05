import { describe, expect, it } from "vitest"
import { contactMatchesSegment, filterContactsBySegment, type SegmentCriteria } from "@/lib/audience"

const contact = {
  email: "Ada@Example.com",
  listId: 1,
  unsubscribed: false,
  customData: { city: "London" },
}

const openSegment: SegmentCriteria = {
  listIds: [],
  tags: [],
  tagMatch: "any",
  subscription: "any",
}

describe("contactMatchesSegment", () => {
  it("matches everyone when the segment has no extra rules", () => {
    expect(contactMatchesSegment(contact, [], openSegment)).toBe(true)
  })

  it("matches any or all tags without caring about case", () => {
    expect(contactMatchesSegment(contact, ["VIP"], { ...openSegment, tags: ["vip"], tagMatch: "any" })).toBe(true)
    expect(contactMatchesSegment(contact, ["press"], { ...openSegment, tags: ["vip"], tagMatch: "any" })).toBe(false)
    expect(
      contactMatchesSegment(contact, ["vip", "press"], { ...openSegment, tags: ["vip", "Press"], tagMatch: "all" }),
    ).toBe(true)
    expect(contactMatchesSegment(contact, ["vip"], { ...openSegment, tags: ["vip", "press"], tagMatch: "all" })).toBe(
      false,
    )
  })

  it("honors subscription and treats an empty list selection as every list", () => {
    expect(
      contactMatchesSegment({ ...contact, unsubscribed: true }, [], { ...openSegment, subscription: "subscribed" }),
    ).toBe(false)
    expect(contactMatchesSegment({ ...contact, unsubscribed: true }, [], { ...openSegment, subscription: "any" })).toBe(
      true,
    )
    expect(contactMatchesSegment(contact, [], { ...openSegment, listIds: [] })).toBe(true)
    expect(contactMatchesSegment(contact, [], { ...openSegment, listIds: [2] })).toBe(false)
    expect(
      contactMatchesSegment({ ...contact, membershipListIds: [1, 2] }, [], { ...openSegment, listIds: [2] }),
    ).toBe(true)
  })

  it("matches one custom field with equals or contains", () => {
    expect(
      contactMatchesSegment(contact, [], {
        ...openSegment,
        fieldCondition: { name: "city", op: "equals", value: "london" },
      }),
    ).toBe(true)
    expect(
      contactMatchesSegment(contact, [], {
        ...openSegment,
        fieldCondition: { name: "city", op: "contains", value: "don" },
      }),
    ).toBe(true)
    expect(
      contactMatchesSegment(contact, [], {
        ...openSegment,
        fieldCondition: { name: "city", op: "equals", value: "Paris" },
      }),
    ).toBe(false)
    expect(
      contactMatchesSegment(contact, [], {
        ...openSegment,
        fieldCondition: { name: "missing", op: "contains", value: "x" },
      }),
    ).toBe(false)
  })
})

describe("filterContactsBySegment", () => {
  it("looks up tags by normalized email", () => {
    const matches = filterContactsBySegment([contact], new Map([["ada@example.com", ["vip"]]]), {
      ...openSegment,
      tags: ["vip"],
      tagMatch: "any",
    })
    expect(matches).toEqual([contact])
  })
})
