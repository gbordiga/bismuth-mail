import { describe, expect, it } from "vitest"
import { parseUnsubscribedFlag, planContactImport } from "@/lib/import-contacts"

describe("parseUnsubscribedFlag", () => {
  it("accepts common truthy values", () => {
    expect(parseUnsubscribedFlag("yes")).toBe(true)
    expect(parseUnsubscribedFlag("TRUE")).toBe(true)
    expect(parseUnsubscribedFlag("1")).toBe(true)
    expect(parseUnsubscribedFlag("unsubscribed")).toBe(true)
    expect(parseUnsubscribedFlag("no")).toBe(false)
    expect(parseUnsubscribedFlag(undefined)).toBe(false)
  })
})

describe("planContactImport", () => {
  it("skips invalid, duplicate, existing, and suppressed emails", () => {
    const plan = planContactImport({
      dataRows: [
        ["Ada@Example.com", "Ada", "Lovelace", "no"],
        ["not-an-email", "X", "Y", "no"],
        ["ada@example.com", "Dup", "InFile", "no"],
        ["existing@example.com", "Old", "One", "no"],
        ["banned@example.com", "Ban", "Ned", "no"],
        ["optout@example.com", "Opt", "Out", "yes"],
      ],
      mapping: { email: 0, firstName: 1, lastName: 2, unsubscribed: 3, custom: {} },
      existingEmails: ["Existing@example.com"],
      suppressedEmails: ["Banned@example.com"],
    })

    expect(plan.invalid).toBe(1)
    expect(plan.duplicatesInFile).toBe(1)
    expect(plan.alreadyInList).toBe(1)
    expect(plan.suppressedSkipped).toBe(1)
    expect(plan.toAdd).toEqual([
      {
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
        customData: {},
        unsubscribed: false,
        tags: [],
      },
      {
        email: "optout@example.com",
        firstName: "Opt",
        lastName: "Out",
        customData: {},
        unsubscribed: true,
        tags: [],
      },
    ])
  })

  it("keeps semicolon-separated tags on the email, including rows that are not imported", () => {
    const plan = planContactImport({
      dataRows: [
        ["ada@example.com", "vip; beta"],
        ["ada@example.com", "VIP; press"],
        ["existing@example.com", "news"],
        ["banned@example.com", "hold"],
        ["not-an-email", "vip"],
      ],
      mapping: { email: 0, tags: 1, custom: {} },
      existingEmails: ["existing@example.com"],
      suppressedEmails: ["banned@example.com"],
    })

    expect(plan.toAdd).toEqual([
      {
        email: "ada@example.com",
        firstName: "",
        lastName: "",
        customData: {},
        unsubscribed: false,
        tags: ["vip", "beta", "press"],
      },
    ])
    expect(plan.tagsByEmail).toEqual([
      { email: "ada@example.com", tags: ["vip", "beta", "press"] },
      { email: "existing@example.com", tags: ["news"] },
      { email: "banned@example.com", tags: ["hold"] },
    ])
    expect(plan.duplicatesInFile).toBe(1)
    expect(plan.alreadyInList).toBe(1)
    expect(plan.suppressedSkipped).toBe(1)
    expect(plan.invalid).toBe(1)
  })
})
