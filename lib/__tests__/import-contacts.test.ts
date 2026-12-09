import { describe, expect, it } from "vitest"
import {
  DEFAULT_IMPORT_UPSERT_MODE,
  IMPORT_REJECTION_LIMIT,
  buildImportOutcome,
  importedRowState,
  parseUnsubscribedFlag,
  planContactImport,
  rejectionCsvRows,
  rejectionRowsForCsv,
  type ImportUpsertMode,
} from "@/lib/import-contacts"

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

  it("keeps semicolon-separated tags on the email, including across repeated rows", () => {
    const plan = planContactImport({
      dataRows: [
        ["ada@example.com", "vip; beta"],
        ["ada@example.com", "VIP; press"],
        ["not-an-email", "vip"],
      ],
      mapping: { email: 0, tags: 1, custom: {} },
      existingEmails: [],
      suppressedEmails: [],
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
    expect(plan.tagsByEmail).toEqual([{ email: "ada@example.com", tags: ["vip", "beta", "press"] }])
    expect(plan.duplicatesInFile).toBe(1)
    expect(plan.invalid).toBe(1)
  })
})

describe("importedRowState", () => {
  it("pairs a non-sendable status with the suppression it implies", () => {
    expect(importedRowState({ status: "unsubscribed" })).toEqual({
      status: "unsubscribed",
      suppression: "unsubscribed",
    })
    // A hard bounce is a mailbox verdict, so it is recorded as `bounced`, never `invalid`.
    expect(importedRowState({ status: "cleaned" })).toEqual({ status: "cleaned", suppression: "bounced" })
    // `pending` and `archived` are local states a later send may legitimately revisit.
    expect(importedRowState({ status: "pending" })).toEqual({ status: "pending", suppression: null })
    expect(importedRowState({ status: "archived" })).toEqual({ status: "archived", suppression: null })
    expect(importedRowState({ unsubscribed: true })).toEqual({ status: "unsubscribed", suppression: "unsubscribed" })
  })
})

describe("buildImportOutcome", () => {
  const base = { listId: 1, consentSource: "csv-import", importedAt: new Date(2026, 0, 1) }

  it("suppresses rows that are not sendable while still writing their status", () => {
    const outcome = buildImportOutcome({
      ...base,
      rows: [
        { email: "left@example.com", firstName: "", lastName: "", customData: {}, status: "unsubscribed" },
        { email: "gone@example.com", firstName: "", lastName: "", customData: {}, status: "cleaned" },
      ],
    })
    expect(outcome.contacts.map((row) => [row.email, row.status, row.unsubscribed])).toEqual([
      ["left@example.com", "unsubscribed", true],
      ["gone@example.com", "cleaned", false],
    ])
    expect(outcome.suppressions).toEqual([
      { email: "left@example.com", reason: "unsubscribed" },
      { email: "gone@example.com", reason: "bounced" },
    ])
  })

  it("uses the file's own consent date when it has one", () => {
    const at = new Date(2024, 2, 4)
    const outcome = buildImportOutcome({
      ...base,
      rows: [{ email: "ada@example.com", firstName: "", lastName: "", customData: {}, at }],
    })
    expect(outcome.contacts[0].subscribedAt).toEqual(at)
    expect(outcome.contacts[0].consent).toEqual({ source: "csv-import", at })
  })

  it("suppresses rows whose contact row already exists, through `suppressionRows`", () => {
    // A Mailchimp row for an address already on the list imports nothing, but its unsubscribe
    // is still a fact the global suppression has to carry.
    const outcome = buildImportOutcome({
      ...base,
      rows: [],
      suppressionRows: [{ email: "Already@Example.com", status: "unsubscribed" }],
    })
    expect(outcome.contacts).toEqual([])
    expect(outcome.suppressions).toEqual([{ email: "already@example.com", reason: "unsubscribed" }])
  })

  it("does not suppress a pending or archived row", () => {
    const outcome = buildImportOutcome({
      ...base,
      rows: [
        { email: "pen@example.com", firstName: "", lastName: "", customData: {}, status: "pending" },
        { email: "arch@example.com", firstName: "", lastName: "", customData: {}, status: "archived" },
      ],
    })
    expect(outcome.suppressions).toEqual([])
  })
})

// --- Task 3: three-way upsert, applied to custom data and tags together ---

function planWith(mode: ImportUpsertMode, rows: string[][] = [["new@example.com", "New", "beta", "pro"]]) {
  return planContactImport({
    dataRows: rows,
    mapping: { email: 0, firstName: 1, tags: 2, custom: { Plan: 3 } },
    existingEmails: ["existing@example.com"],
    existingContacts: [
      {
        email: "existing@example.com",
        firstName: "Ada",
        lastName: "",
        customData: { Plan: "free" },
      },
    ],
    suppressedEmails: [],
    upsert: mode,
  })
}

const EXISTING_ROW = [["existing@example.com", "Ignored Name", "vip", "enterprise"]]

describe("upsert modes", () => {
  it("defaults to `fillEmpty`, the mode that never overwrites an operator's value", () => {
    expect(DEFAULT_IMPORT_UPSERT_MODE).toBe("fillEmpty")
    expect(
      planContactImport({
        dataRows: EXISTING_ROW,
        mapping: { email: 0, firstName: 1, tags: 2, custom: { Plan: 3 } },
        existingEmails: ["existing@example.com"],
        existingContacts: [{ email: "existing@example.com", firstName: "Ada", customData: { Plan: "free" } }],
        suppressedEmails: [],
      }).upsert,
    ).toBe("fillEmpty")
  })

  it("`skip` neither mutates custom data nor applies tags to a skipped row", () => {
    const plan = planWith("skip", EXISTING_ROW)
    // The regression: this row used to be counted in `alreadyInList` and have its tags written.
    expect(plan.alreadyInList).toBe(1)
    expect(plan.updates).toEqual([])
    expect(plan.tagsByEmail).toEqual([])
    expect(plan.toAdd).toEqual([])
    expect(plan.rejected).toEqual([{ line: 2, email: "existing@example.com", reason: "already-in-list" }])
  })

  it("`fillEmpty` writes only the fields the contact has no value for", () => {
    const plan = planWith("fillEmpty", EXISTING_ROW)
    expect(plan.updates).toHaveLength(1)
    const update = plan.updates[0]
    // Plan is already set, so the file's "enterprise" loses to the operator's "free".
    expect(update.customData).toEqual({})
    // The first name is already set, so the file cannot replace it.
    expect(update.firstName).toBeUndefined()
    // Tags are additive, so the file's tag is the one thing that is applied.
    expect(update.tags).toEqual(["vip"])
    expect(plan.tagsByEmail).toEqual([{ email: "existing@example.com", tags: ["vip"] }])
    expect(plan.alreadyInList).toBe(1)
  })

  it("`fillEmpty` fills a field that was never filled in", () => {
    const plan = planContactImport({
      dataRows: [["existing@example.com", "Ada", "", "enterprise"]],
      mapping: { email: 0, firstName: 1, tags: 2, custom: { Plan: 3 } },
      existingEmails: ["existing@example.com"],
      existingContacts: [{ email: "existing@example.com", firstName: "", customData: { Plan: "" } }],
      suppressedEmails: [],
      upsert: "fillEmpty",
    })
    expect(plan.updates[0].customData).toEqual({ Plan: "enterprise" })
    expect(plan.updates[0].firstName).toBe("Ada")
  })

  it("`overwrite` replaces the values the file carries and still adds tags", () => {
    const plan = planWith("overwrite", EXISTING_ROW)
    expect(plan.updates[0].customData).toEqual({ Plan: "enterprise" })
    expect(plan.updates[0].firstName).toBe("Ignored Name")
    expect(plan.updates[0].tags).toEqual(["vip"])
  })

  it("does not guess emptiness when the caller only supplied addresses", () => {
    // `fillEmpty` without the existing rows cannot know what is empty, so it writes no custom
    // data rather than treating every field as empty and overwriting it.
    const plan = planContactImport({
      dataRows: EXISTING_ROW,
      mapping: { email: 0, firstName: 1, tags: 2, custom: { Plan: 3 } },
      existingEmails: ["existing@example.com"],
      suppressedEmails: [],
      upsert: "fillEmpty",
    })
    expect(plan.updates[0].customData).toEqual({})
    expect(plan.updates[0].firstName).toBeUndefined()
  })

  it("never touches a suppressed or invalid row, whatever the mode", () => {
    for (const mode of ["skip", "fillEmpty", "overwrite"] as const) {
      const plan = planContactImport({
        dataRows: [
          ["banned@example.com", "Ban", "vip", "x"],
          ["not-an-email", "X", "vip", "y"],
        ],
        mapping: { email: 0, firstName: 1, tags: 2, custom: { Plan: 3 } },
        existingEmails: [],
        suppressedEmails: ["banned@example.com"],
        upsert: mode,
      })
      expect(plan.updates).toEqual([])
      expect(plan.tagsByEmail).toEqual([])
    }
  })
})

// --- Task 3: per-row rejection report ---

describe("rejected rows", () => {
  it("carries the line, the address and the reason for every refused row", () => {
    const plan = planContactImport({
      dataRows: [
        ["ada@example.com", "ok"],
        ["not-an-email", "bad"],
        ["ada@example.com", "dup"],
        ["banned@example.com", "suppressed"],
      ],
      mapping: { email: 0, custom: {} },
      existingEmails: [],
      suppressedEmails: ["banned@example.com"],
    })
    expect(plan.rejected).toEqual([
      // The header is line 1, so the first data row is line 2.
      { line: 3, email: "not-an-email", reason: "invalid-email" },
      { line: 4, email: "ada@example.com", reason: "duplicate-in-file" },
      { line: 5, email: "banned@example.com", reason: "suppressed" },
    ])
    expect(plan.rejectedTotal).toBe(3)
  })

  it("includes the address for a rejected row even when it failed validation", () => {
    const plan = planContactImport({
      dataRows: [["  Not An Address  ", ""]],
      mapping: { email: 0, custom: {} },
      existingEmails: [],
      suppressedEmails: [],
    })
    // Normalized like every other address the planner handles, so the report and the file agree
    // on the spelling being complained about.
    expect(plan.rejected[0]).toEqual({ line: 2, email: "not an address", reason: "invalid-email" })
  })

  it("bounds the list but keeps counting every rejection", () => {
    const rows = Array.from({ length: IMPORT_REJECTION_LIMIT + 10 }, (_, i) => [`bad ${i}`, ""])
    const plan = planContactImport({
      dataRows: rows,
      mapping: { email: 0, custom: {} },
      existingEmails: [],
      suppressedEmails: [],
    })
    expect(plan.rejected).toHaveLength(IMPORT_REJECTION_LIMIT)
    expect(plan.rejectedTotal).toBe(IMPORT_REJECTION_LIMIT + 10)
  })

  it("exports as CSV with the reason in words", () => {
    const rows = rejectionRowsForCsv(
      rejectionCsvRows([
        { line: 3, email: "a@example.com", reason: "invalid-email" },
        { line: 4, email: "b@example.com", reason: "suppressed" },
      ]),
    )
    expect(rows[0]).toEqual(["line", "email", "reason"])
    expect(rows[1]).toEqual(["3", "a@example.com", "Not a valid address"])
    expect(rows[2]).toEqual(["4", "b@example.com", "On the suppression list"])
  })

  it("says nothing about rows that were imported, only the ones refused", () => {
    const plan = planContactImport({
      dataRows: [["good@example.com", "ok"]],
      mapping: { email: 0, custom: {} },
      existingEmails: [],
      suppressedEmails: [],
    })
    expect(plan.rejected).toEqual([])
    expect(plan.rejectedTotal).toBe(0)
    expect(plan.toAdd).toHaveLength(1)
  })
})
