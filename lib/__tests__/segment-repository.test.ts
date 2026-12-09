import { beforeEach, describe, expect, it } from "vitest"
import { db } from "@/lib/db"
import {
  loadSegmentContext,
  loadSegmentFieldTypes,
  parseSegmentRow,
  saveSegment,
} from "@/lib/repositories/segment-repository"

describe("saveSegment", () => {
  beforeEach(async () => {
    await Promise.all([db.segments.clear(), db.emailLists.clear()])
  })

  it("refuses a condition that needs a value and has none", async () => {
    await expect(
      saveSegment({
        name: "Unfinished",
        definition: { match: "all", conditions: [{ field: "status", op: "isNot", value: "" }] },
      }),
    ).rejects.toThrow(/needs a value/)
    expect(await db.segments.count()).toBe(0)
  })

  it("accepts the fields whose value is ignored", async () => {
    const id = await saveSegment({
      name: "Not sent yet",
      definition: { match: "all", conditions: [{ field: "campaignNotSent", op: "is", value: "" }] },
    })
    const row = await db.segments.get(id)
    expect(row && parseSegmentRow(row).conditions).toHaveLength(1)
  })

  it("refuses an operand the declared field type cannot use", async () => {
    await db.emailLists.add({
      name: "Customers",
      description: "",
      customFields: [{ name: "Age", type: "number" }],
      createdAt: new Date(),
    })
    // A numeric comparison against a word is not a filter, and saving it would either match
    // nobody or — worse — be read as text and match the wrong people.
    await expect(
      saveSegment({
        name: "Ages",
        definition: { match: "all", conditions: [{ field: "custom.Age", op: "greaterThan", value: "banana" }] },
      }),
    ).rejects.toThrow(/needs a number/)
    expect(await db.segments.count()).toBe(0)
  })

  it("accepts a relative-date condition with a positive day window", async () => {
    const id = await saveSegment({
      name: "Recent",
      definition: { match: "all", conditions: [{ field: "subscribedAt", op: "withinLastDays", value: "30" }] },
    })
    const row = await db.segments.get(id)
    expect(row && parseSegmentRow(row).conditions[0].op).toBe("withinLastDays")
  })
})

describe("segment field types and clock", () => {
  beforeEach(async () => {
    await Promise.all([db.emailLists.clear(), db.contactTags.clear(), db.sendLogs.clear()])
  })

  it("reads every list's declared field types, first name wins", async () => {
    await db.emailLists.add({
      name: "A",
      description: "",
      customFields: [{ name: "Age", type: "number" }],
      createdAt: new Date(),
    })
    await db.emailLists.add({
      name: "B",
      description: "",
      customFields: [
        { name: "Age", type: "text" },
        { name: "Joined", type: "date" },
      ],
      createdAt: new Date(),
    })
    const types = await loadSegmentFieldTypes()
    expect(types.get("Age")).toBe("number")
    expect(types.get("Joined")).toBe("date")
  })

  it("takes one reading of the clock per resolution", async () => {
    const before = Date.now()
    const context = await loadSegmentContext(["ada@example.com"], [])
    const after = Date.now()
    expect(context.now).toBeInstanceOf(Date)
    // The timestamp is a single instant taken during the call, not a getter that moves: every
    // contact in this resolution is judged against this one reading.
    expect(context.now!.getTime()).toBeGreaterThanOrEqual(before)
    expect(context.now!.getTime()).toBeLessThanOrEqual(after)
    expect(context.fieldTypes).toBeInstanceOf(Map)
    expect(context.sentEmails.has("ada@example.com")).toBe(false)
  })
})
