import { describe, expect, it } from "vitest"
import {
  EMPTY_SEGMENT,
  SEGMENT_OPERATORS,
  customFieldTypeMap,
  describeSegment,
  evaluateSegment,
  isSegmentConditionComplete,
  isSegmentDefinitionComplete,
  normalizeSegmentDefinition,
  operatorsForField,
  parseSegmentDate,
  segmentDefinitionProblem,
  type SegmentContext,
  type SegmentDefinition,
  type SegmentSubject,
  type SegmentValueType,
} from "@/lib/segments"

function subject(overrides: Partial<SegmentSubject> = {}): SegmentSubject {
  return {
    email: "ada@example.com",
    listId: 1,
    subscribedAt: new Date(2026, 0, 15),
    customData: { company: "Acme" },
    status: "subscribed",
    unsubscribed: false,
    ...overrides,
  }
}

function ctx(overrides: Partial<SegmentContext> = {}): SegmentContext {
  return { tags: new Map(), sentEmails: new Set(), ...overrides }
}

function types(entries: Record<string, SegmentValueType>): Map<string, SegmentValueType> {
  return new Map(Object.entries(entries))
}

function def(conditions: SegmentDefinition["conditions"], match: "all" | "any" = "all"): SegmentDefinition {
  return { match, conditions }
}

describe("evaluateSegment — status", () => {
  it("matches and excludes a status", () => {
    expect(evaluateSegment(def([{ field: "status", op: "is", value: "subscribed" }]), subject(), ctx())).toBe(true)
    expect(evaluateSegment(def([{ field: "status", op: "is", value: "cleaned" }]), subject(), ctx())).toBe(false)
    expect(evaluateSegment(def([{ field: "status", op: "isNot", value: "cleaned" }]), subject(), ctx())).toBe(true)
  })

  it("reads status from the boolean when a row predates v12", () => {
    const legacy = subject({ status: undefined, unsubscribed: true })
    expect(evaluateSegment(def([{ field: "status", op: "is", value: "unsubscribed" }]), legacy, ctx())).toBe(true)
  })

  it("supports `in` with a comma-separated list", () => {
    const condition = { field: "status", op: "in" as const, value: "pending,subscribed" }
    expect(evaluateSegment(def([condition]), subject(), ctx())).toBe(true)
    expect(evaluateSegment(def([condition]), subject({ status: "archived" }), ctx())).toBe(false)
  })
})

describe("evaluateSegment — tags", () => {
  const tagged = ctx({ tags: new Map([["ada@example.com", ["vip", "Press"]]]) })

  it("matches a tag case-insensitively, including contains and in", () => {
    expect(evaluateSegment(def([{ field: "tag", op: "is", value: "VIP" }]), subject(), tagged)).toBe(true)
    expect(evaluateSegment(def([{ field: "tag", op: "isNot", value: "churn" }]), subject(), tagged)).toBe(true)
    expect(evaluateSegment(def([{ field: "tag", op: "contains", value: "pres" }]), subject(), tagged)).toBe(true)
    expect(evaluateSegment(def([{ field: "tag", op: "in", value: "beta,press" }]), subject(), tagged)).toBe(true)
  })

  it("does not match a tag the address does not have", () => {
    expect(evaluateSegment(def([{ field: "tag", op: "is", value: "vip" }]), subject(), ctx())).toBe(false)
  })
})

describe("evaluateSegment — list and custom fields", () => {
  it("matches list membership", () => {
    expect(evaluateSegment(def([{ field: "listId", op: "is", value: "1" }]), subject(), ctx())).toBe(true)
    expect(evaluateSegment(def([{ field: "listId", op: "in", value: "2,3" }]), subject(), ctx())).toBe(false)
  })

  it("matches custom fields with string operators", () => {
    expect(evaluateSegment(def([{ field: "custom.company", op: "is", value: "acme" }]), subject(), ctx())).toBe(true)
    expect(evaluateSegment(def([{ field: "custom.company", op: "contains", value: "cm" }]), subject(), ctx())).toBe(
      true,
    )
    expect(evaluateSegment(def([{ field: "custom.missing", op: "isNot", value: "x" }]), subject(), ctx())).toBe(true)
  })
})

describe("evaluateSegment — dates", () => {
  it("compares a subscribed date against a day boundary", () => {
    const before = def([{ field: "subscribedAt", op: "before", value: "2026-01-16" }])
    const after = def([{ field: "subscribedAt", op: "after", value: "2026-01-16" }])
    expect(evaluateSegment(before, subject(), ctx())).toBe(true)
    expect(evaluateSegment(after, subject(), ctx())).toBe(false)
  })

  it("treats an empty or unparsable date as no match rather than a match", () => {
    expect(evaluateSegment(def([{ field: "subscribedAt", op: "after", value: "" }]), subject(), ctx())).toBe(false)
    expect(evaluateSegment(def([{ field: "subscribedAt", op: "before", value: "nope" }]), subject(), ctx())).toBe(false)
    expect(parseSegmentDate("2026-01-16")?.getDate()).toBe(16)
  })
})

describe("evaluateSegment — campaign log", () => {
  const sent = ctx({ sentEmails: new Set(["ada@example.com"]) })

  it("separates people this campaign already reached", () => {
    expect(evaluateSegment(def([{ field: "campaignSent", op: "is", value: "" }]), subject(), sent)).toBe(true)
    expect(evaluateSegment(def([{ field: "campaignNotSent", op: "is", value: "" }]), subject(), sent)).toBe(false)
    expect(evaluateSegment(def([{ field: "campaignNotSent", op: "is", value: "" }]), subject(), ctx())).toBe(true)
  })

  it("flips the predicate with isNot", () => {
    expect(evaluateSegment(def([{ field: "campaignSent", op: "isNot", value: "" }]), subject(), sent)).toBe(false)
  })
})

describe("evaluateSegment — combination", () => {
  it("requires every condition when match is all", () => {
    const both = def([
      { field: "status", op: "is", value: "subscribed" },
      { field: "tag", op: "is", value: "vip" },
    ])
    const tagged = ctx({ tags: new Map([["ada@example.com", ["vip"]]]) })
    expect(evaluateSegment(both, subject(), tagged)).toBe(true)
    expect(evaluateSegment(both, subject({ status: "cleaned" }), tagged)).toBe(false)
  })

  it("accepts one condition when match is any", () => {
    const either = def(
      [
        { field: "status", op: "is", value: "cleaned" },
        { field: "tag", op: "is", value: "vip" },
      ],
      "any",
    )
    const tagged = ctx({ tags: new Map([["ada@example.com", ["vip"]]]) })
    expect(evaluateSegment(either, subject(), tagged)).toBe(true)
    expect(evaluateSegment(either, subject(), ctx())).toBe(false)
  })

  it("treats an empty segment as everyone, and an empty `any` as nobody", () => {
    expect(evaluateSegment(EMPTY_SEGMENT, subject(), ctx())).toBe(true)
    expect(evaluateSegment({ match: "any", conditions: [] }, subject(), ctx())).toBe(false)
  })

  it("ignores an unknown field rather than matching everybody", () => {
    expect(evaluateSegment(def([{ field: "nonsense", op: "is", value: "x" }]), subject(), ctx())).toBe(false)
  })
})

describe("normalizeSegmentDefinition", () => {
  it("survives a row that is not the expected shape", () => {
    expect(normalizeSegmentDefinition(null)).toEqual({ match: "all", conditions: [] })
    expect(normalizeSegmentDefinition({ match: "banana", conditions: "no" })).toEqual({ match: "all", conditions: [] })
    expect(
      normalizeSegmentDefinition({
        match: "any",
        conditions: [{ field: "tag", op: "is", value: "vip" }, { op: "is" }],
      }),
    ).toEqual({ match: "any", conditions: [{ field: "tag", op: "is", value: "vip" }] })
  })

  it("falls back to the `is` operator for an unknown one", () => {
    const normalized = normalizeSegmentDefinition({
      match: "all",
      conditions: [{ field: "tag", op: "explode", value: 3 }],
    })
    expect(normalized.conditions[0]).toEqual({ field: "tag", op: "is", value: "3" })
  })

  it("keeps an unfinished condition and reports it instead of silently dropping it", () => {
    const normalized = normalizeSegmentDefinition({ match: "all", conditions: [{ field: "tag", op: "isNot" }] })
    // Dropping the only condition of an `all` segment would mean "everyone", so it is kept and
    // flagged; the evaluator then matches nobody and the composer refuses to save it.
    expect(normalized.conditions).toEqual([{ field: "tag", op: "isNot", value: "" }])
    expect(isSegmentDefinitionComplete(normalized)).toBe(false)
    expect(segmentDefinitionProblem(normalized)).toContain("needs a value")
  })

  it("treats whitespace as no value at all", () => {
    const problem = segmentDefinitionProblem({
      match: "all",
      conditions: [{ field: "tag", op: "isNot", value: "   " }],
    })
    expect(problem).not.toBeNull()
  })

  it("accepts the fields whose value is ignored", () => {
    for (const field of ["campaignSent", "campaignNotSent"]) {
      expect(isSegmentDefinitionComplete(def([{ field, op: "is", value: "" }]))).toBe(true)
    }
    expect(segmentDefinitionProblem(EMPTY_SEGMENT)).toBeNull()
  })
})

describe("evaluateSegment — an empty value never widens the audience", () => {
  const FIELDS = ["status", "tag", "listId", "custom.company", "subscribedAt"] as const
  const OPERATORS = ["is", "isNot", "contains", "in", "before", "after"] as const

  // The regression this guards: `status is not` with no value used to return true for every
  // contact, because an unknown status was read as "not equal to nothing".
  for (const field of FIELDS) {
    for (const op of OPERATORS) {
      it(`${field} ${op} with an empty value matches nobody`, () => {
        const tagged = ctx({ tags: new Map([["ada@example.com", ["vip"]]]) })
        // The subject is deliberately the best case for a match: right list, right date, a tag,
        // a custom value and a subscribed status.
        const condition = def([{ field, op, value: "" }])
        expect(evaluateSegment(condition, subject(), tagged)).toBe(false)
        expect(evaluateSegment(condition, subject({ status: "cleaned" }), tagged)).toBe(false)
        expect(evaluateSegment(condition, subject({ status: "archived", listId: 9 }), tagged)).toBe(false)
      })
    }
  }

  it("matches nobody for a whitespace-only value too", () => {
    for (const field of FIELDS) {
      for (const op of OPERATORS) {
        expect(evaluateSegment(def([{ field, op, value: "   " }]), subject(), ctx())).toBe(false)
      }
    }
  })

  it(`fails closed under \`any\` as well, where one empty condition used to match everyone`, () => {
    const mixed = def(
      [
        { field: "tag", op: "isNot", value: "" },
        { field: "status", op: "is", value: "archived" },
      ],
      "any",
    )
    expect(evaluateSegment(mixed, subject(), ctx())).toBe(false)
  })

  it("an `all` segment with an unfinished condition matches nobody", () => {
    const mixed = def([
      { field: "status", op: "is", value: "subscribed" },
      { field: "tag", op: "isNot", value: "" },
    ])
    expect(evaluateSegment(mixed, subject(), ctx())).toBe(false)
  })

  it("still honours the campaign-log fields, whose value is ignored", () => {
    const sent = ctx({ sentEmails: new Set(["ada@example.com"]) })
    expect(evaluateSegment(def([{ field: "campaignSent", op: "is", value: "" }]), subject(), sent)).toBe(true)
    expect(evaluateSegment(def([{ field: "campaignNotSent", op: "is", value: "" }]), subject(), sent)).toBe(false)
    expect(evaluateSegment(def([{ field: "campaignNotSent", op: "is", value: "" }]), subject(), ctx())).toBe(true)
  })

  it("does not turn an unknown status into a match", () => {
    expect(evaluateSegment(def([{ field: "status", op: "isNot", value: "banana" }]), subject(), ctx())).toBe(false)
    expect(evaluateSegment(def([{ field: "status", op: "is", value: "banana" }]), subject(), ctx())).toBe(false)
  })

  it("does not turn an unparseable list id into a match", () => {
    expect(evaluateSegment(def([{ field: "listId", op: "isNot", value: "abc" }]), subject(), ctx())).toBe(false)
  })
})

describe("describeSegment", () => {
  it("names an unfinished condition instead of pretending it is a filter", () => {
    expect(describeSegment(def([{ field: "status", op: "isNot", value: "" }]))).toBe("Status is not (needs a value)")
  })

  it("reads as a sentence an operator can check", () => {
    expect(describeSegment(EMPTY_SEGMENT)).toBe("Everyone")
    expect(
      describeSegment(
        def([
          { field: "status", op: "is", value: "subscribed" },
          { field: "tag", op: "is", value: "vip" },
        ]),
      ),
    ).toBe("Status is subscribed and Tag is vip")
    expect(describeSegment(def([{ field: "campaignSent", op: "is", value: "" }]))).toBe("Campaign sent")
  })
})

// --- Task 2: operators derive from the declared field type ---

describe("operatorsForField — the type decides the operator list", () => {
  const TYPES: SegmentValueType[] = ["text", "number", "date"]

  it("never offers `contains` for a number field, in any combination", () => {
    const offered = operatorsForField("custom.age", "number")
    expect(offered).not.toContain("contains")
    expect(offered).not.toContain("startsWith")
    expect(offered).not.toContain("endsWith")
    expect(offered).toEqual(["is", "isNot", "greaterThan", "lessThan", "isEmpty", "isNotEmpty"])
  })

  it("never offers `startsWith` for a date field", () => {
    const offered = operatorsForField("custom.joinedOn", "date")
    expect(offered).not.toContain("startsWith")
    expect(offered).not.toContain("contains")
    expect(offered).not.toContain("greaterThan")
    expect(offered).toEqual(["is", "before", "after", "withinLastDays", "isEmpty", "isNotEmpty"])
  })

  it("keeps the string operators for a text field", () => {
    expect(operatorsForField("custom.company", "text")).toEqual([
      "is",
      "isNot",
      "contains",
      "startsWith",
      "endsWith",
      "isEmpty",
      "isNotEmpty",
    ])
  })

  it("offers empty and relative-date operators for every field, and only the typed ones for dates", () => {
    for (const field of ["status", "tag", "listId", "subscribedAt", "custom.x"]) {
      for (const type of TYPES) {
        const offered = operatorsForField(field, type)
        expect(offered).toContain("isEmpty")
        expect(offered).toContain("isNotEmpty")
      }
    }
    // `subscribedAt` is a date whatever the caller passes.
    expect(operatorsForField("subscribedAt", "text")).toContain("withinLastDays")
  })

  it("gives the campaign-log fields exactly the two predicates they are", () => {
    expect(operatorsForField("campaignSent")).toEqual(["is", "isNot"])
    expect(operatorsForField("campaignNotSent", "number")).toEqual(["is", "isNot"])
    // `campaignSent` ignores its value, so an empty one is complete rather than blocked.
    expect(isSegmentConditionComplete({ field: "campaignSent", op: "isNot", value: "" })).toBe(true)
  })

  it("keeps every offered operator inside the declared vocabulary", () => {
    for (const field of ["status", "tag", "listId", "subscribedAt", "campaignSent", "custom.x"]) {
      for (const type of TYPES) {
        for (const op of operatorsForField(field, type)) expect(SEGMENT_OPERATORS).toContain(op)
      }
    }
  })
})

describe("numeric custom fields compare as numbers, not text", () => {
  const fieldTypes = types({ age: "number" })

  it("`is greater than` ranks 10 above 9, which string comparison gets backwards", () => {
    const greater = def([{ field: "custom.age", op: "greaterThan", value: "9" }])
    expect(evaluateSegment(greater, subject({ customData: { age: "10" } }), ctx({ fieldTypes }))).toBe(true)
    // The regression: `"10" > "9"` is false as text, and the old evaluator answered that way.
    expect("10" > "9").toBe(false)
  })

  it("`is less than` also ranks numerically, in both directions", () => {
    const less = def([{ field: "custom.age", op: "lessThan", value: "9" }])
    expect(evaluateSegment(less, subject({ customData: { age: "10" } }), ctx({ fieldTypes }))).toBe(false)
    expect(evaluateSegment(less, subject({ customData: { age: "8" } }), ctx({ fieldTypes }))).toBe(true)
  })

  it("`is` compares numerically so 10 and 10.0 are the same age", () => {
    const is = def([{ field: "custom.age", op: "is", value: "10.0" }])
    expect(evaluateSegment(is, subject({ customData: { age: "10" } }), ctx({ fieldTypes }))).toBe(true)
    const textual = def([{ field: "custom.age", op: "is", value: "10.0" }])
    // A text field would have called these different strings.
    expect(evaluateSegment(textual, subject({ customData: { age: "10" } }), ctx())).toBe(false)
  })

  it("refuses `contains` on a number field instead of comparing the text", () => {
    const contains = def([{ field: "custom.age", op: "contains", value: "1" }])
    // As text this matched "10", "21" and every other value with a 1 in it.
    expect(evaluateSegment(contains, subject({ customData: { age: "10" } }), ctx({ fieldTypes }))).toBe(false)
  })

  it("refuses a non-numeric operand instead of matching silently", () => {
    const condition = { field: "custom.age", op: "greaterThan" as const, value: "banana" }
    expect(evaluateSegment(def([condition]), subject({ customData: { age: "10" } }), ctx({ fieldTypes }))).toBe(false)
    expect(isSegmentConditionComplete(condition, fieldTypes)).toBe(false)
    expect(segmentDefinitionProblem(def([condition]), fieldTypes)).toContain("needs a number")
  })
})

describe("date custom fields compare as dates", () => {
  const fieldTypes = types({ joinedOn: "date" })

  it("refuses `startsWith` on a date field", () => {
    const startsWith = def([{ field: "custom.joinedOn", op: "startsWith", value: "2026" }])
    expect(evaluateSegment(startsWith, subject({ customData: { joinedOn: "2026-01-05" } }), ctx({ fieldTypes }))).toBe(
      false,
    )
  })

  it("refuses `contains` on a date field, which used to return a plausible yes", () => {
    const contains = def([{ field: "custom.joinedOn", op: "contains", value: "2026" }])
    expect(evaluateSegment(contains, subject({ customData: { joinedOn: "2026-01-05" } }), ctx({ fieldTypes }))).toBe(
      false,
    )
  })

  it("compares before and after as instants", () => {
    const before = def([{ field: "custom.joinedOn", op: "before", value: "2026-01-10" }])
    const after = def([{ field: "custom.joinedOn", op: "after", value: "2026-01-10" }])
    const data = { customData: { joinedOn: "2026-01-05" } }
    expect(evaluateSegment(before, subject(data), ctx({ fieldTypes }))).toBe(true)
    expect(evaluateSegment(after, subject(data), ctx({ fieldTypes }))).toBe(false)
  })
})

describe("isEmpty and isNotEmpty", () => {
  const fieldTypes = types({ phone: "text", age: "number", joinedOn: "date" })

  it("describes missing and present custom data, which the DSL could not say before", () => {
    const empty = def([{ field: "custom.phone", op: "isEmpty", value: "" }])
    const notEmpty = def([{ field: "custom.phone", op: "isNotEmpty", value: "" }])
    const noPhone = subject({ customData: { company: "Acme" } })
    const withPhone = subject({ customData: { company: "Acme", phone: "+39 02 1234" } })

    expect(evaluateSegment(empty, noPhone, ctx({ fieldTypes }))).toBe(true)
    expect(evaluateSegment(empty, withPhone, ctx({ fieldTypes }))).toBe(false)
    expect(evaluateSegment(notEmpty, withPhone, ctx({ fieldTypes }))).toBe(true)
    expect(evaluateSegment(notEmpty, noPhone, ctx({ fieldTypes }))).toBe(false)
  })

  it("treats a whitespace-only value as empty", () => {
    const empty = def([{ field: "custom.phone", op: "isEmpty", value: "" }])
    expect(evaluateSegment(empty, subject({ customData: { phone: "   " } }), ctx({ fieldTypes }))).toBe(true)
  })

  it("needs no operand, so it is complete with an empty value", () => {
    expect(isSegmentConditionComplete({ field: "custom.phone", op: "isEmpty", value: "" }, fieldTypes)).toBe(true)
    expect(segmentDefinitionProblem(def([{ field: "custom.phone", op: "isEmpty", value: "" }]))).toBeNull()
  })

  it("applies to numbers and dates by presence, not by parseability", () => {
    const empty = def([{ field: "custom.age", op: "isEmpty", value: "" }])
    const notEmpty = def([{ field: "custom.joinedOn", op: "isNotEmpty", value: "" }])
    // A field that holds a non-numeric string is still filled in.
    expect(evaluateSegment(empty, subject({ customData: {} }), ctx({ fieldTypes }))).toBe(true)
    expect(evaluateSegment(empty, subject({ customData: { age: "not a number" } }), ctx({ fieldTypes }))).toBe(false)
    expect(evaluateSegment(notEmpty, subject({ customData: { joinedOn: "not a date" } }), ctx({ fieldTypes }))).toBe(
      true,
    )
  })

  it("answers for tags too, where presence is the only honest question", () => {
    const none = def([{ field: "tag", op: "isEmpty", value: "" }])
    const some = def([{ field: "tag", op: "isNotEmpty", value: "" }])
    const tagged = ctx({ tags: new Map([["ada@example.com", ["vip"]]]) })
    expect(evaluateSegment(none, subject(), ctx())).toBe(true)
    expect(evaluateSegment(some, subject(), tagged)).toBe(true)
    expect(evaluateSegment(none, subject(), tagged)).toBe(false)
  })
})

describe("withinLastDays — evaluated against the clock at evaluation time", () => {
  const NOW = new Date(2026, 5, 15, 12, 0, 0) // 15 June 2026, noon

  function at(daysAgo: number): Date {
    return new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - daysAgo, 9, 0, 0)
  }

  it("counts from the clock the context carries", () => {
    const within = def([{ field: "subscribedAt", op: "withinLastDays", value: "30" }])
    expect(evaluateSegment(within, subject({ subscribedAt: at(10) }), ctx({ now: NOW }))).toBe(true)
    expect(evaluateSegment(within, subject({ subscribedAt: at(29) }), ctx({ now: NOW }))).toBe(true)
    expect(evaluateSegment(within, subject({ subscribedAt: at(31) }), ctx({ now: NOW }))).toBe(false)
  })

  it("moves with the clock rather than freezing at save time", () => {
    const within = def([{ field: "subscribedAt", op: "withinLastDays", value: "30" }])
    const joined = subject({ subscribedAt: at(40) })
    // The same definition, the same contact, two readings of the clock: the window is dynamic.
    expect(evaluateSegment(within, joined, ctx({ now: NOW }))).toBe(false)
    const later = new Date(2026, 6, 15, 12, 0, 0)
    expect(evaluateSegment(within, joined, ctx({ now: later }))).toBe(false)
    const earlier = new Date(2026, 4, 15, 12, 0, 0)
    expect(evaluateSegment(within, joined, ctx({ now: earlier }))).toBe(true)
  })

  it("works on a declared date custom field too", () => {
    const fieldTypes = types({ joinedOn: "date" })
    const within = def([{ field: "custom.joinedOn", op: "withinLastDays", value: "7" }])
    expect(
      evaluateSegment(within, subject({ customData: { joinedOn: "2026-06-12" } }), ctx({ fieldTypes, now: NOW })),
    ).toBe(true)
    expect(
      evaluateSegment(within, subject({ customData: { joinedOn: "2026-05-01" } }), ctx({ fieldTypes, now: NOW })),
    ).toBe(false)
  })

  it("excludes a date in the future, which is a data error rather than a recent contact", () => {
    const within = def([{ field: "subscribedAt", op: "withinLastDays", value: "30" }])
    const future = new Date(2026, 6, 1)
    expect(evaluateSegment(within, subject({ subscribedAt: future }), ctx({ now: NOW }))).toBe(false)
  })

  it("refuses a window that is not a positive whole number of days", () => {
    for (const value of ["", "0", "-3", "2.5", "thirty"]) {
      const condition = { field: "subscribedAt", op: "withinLastDays" as const, value }
      expect(evaluateSegment(def([condition]), subject({ subscribedAt: at(1) }), ctx({ now: NOW }))).toBe(false)
      expect(isSegmentConditionComplete(condition)).toBe(false)
    }
    expect(segmentDefinitionProblem(def([{ field: "subscribedAt", op: "withinLastDays", value: "0" }]))).toContain(
      "needs a number of days",
    )
  })

  it("reads back as a sentence, singular day included", () => {
    expect(describeSegment(def([{ field: "subscribedAt", op: "withinLastDays", value: "30" }]))).toBe(
      "Subscribed within the last 30 days",
    )
    expect(describeSegment(def([{ field: "subscribedAt", op: "withinLastDays", value: "1" }]))).toBe(
      "Subscribed within the last 1 day",
    )
  })

  it("is the same reading for every contact in one resolution", () => {
    // A single context is what the repository builds per resolution, so two contacts judged
    // against it cannot straddle a clock tick.
    const context = ctx({ now: NOW })
    const within = def([{ field: "subscribedAt", op: "withinLastDays", value: "30" }])
    const near = subject({ email: "near@example.com", subscribedAt: at(29) })
    const far = subject({ email: "far@example.com", subscribedAt: at(31) })
    expect(evaluateSegment(within, near, context)).toBe(true)
    expect(evaluateSegment(within, far, context)).toBe(false)
  })
})

describe("customFieldTypeMap", () => {
  it("takes the first declaration of a name and skips blanks", () => {
    const map = customFieldTypeMap([
      {
        customFields: [
          { name: "Age", type: "number" },
          { name: " ", type: "text" },
        ],
      },
      {
        customFields: [
          { name: "Age", type: "text" },
          { name: "Joined", type: "date" },
        ],
      },
    ])
    expect(map.get("Age")).toBe("number")
    expect(map.get("Joined")).toBe("date")
    expect(map.size).toBe(2)
  })

  it("treats an undeclared field as text", () => {
    const offered = operatorsForField("custom.whatever")
    expect(offered).toContain("contains")
    // Absent from the map, so a condition on it stays textual rather than failing closed.
    expect(
      evaluateSegment(
        def([{ field: "custom.whatever", op: "startsWith", value: "ac" }]),
        subject({ customData: { whatever: "Acme" } }),
        ctx(),
      ),
    ).toBe(true)
  })
})
