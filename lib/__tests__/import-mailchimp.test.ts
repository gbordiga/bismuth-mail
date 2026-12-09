import { describe, expect, it } from "vitest"
import {
  MAILCHIMP_HEADERS,
  detectMailchimpMapping,
  isMailchimpExport,
  mailchimpStatusToContactStatus,
  parseOptInTimestamp,
  planMailchimpImport,
} from "@/lib/import-mailchimp"

const HEADERS = [
  "Email Address",
  "First Name",
  "Last Name",
  "Member Rating",
  "Tags",
  "Status",
  "Timestamp of Opt-in",
  "Notes",
]

describe("detectMailchimpMapping", () => {
  it("recognises a Mailchimp export by its header row", () => {
    const mapping = detectMailchimpMapping(HEADERS)
    expect(mapping).not.toBeNull()
    expect(mapping).toMatchObject({ email: 0, firstName: 1, lastName: 2, rating: 3, tags: 4, status: 5, optInAt: 6 })
    expect(isMailchimpExport(HEADERS)).toBe(true)
  })

  it("is case- and whitespace-insensitive on headers", () => {
    expect(detectMailchimpMapping([" email address ", "STATUS"])).toMatchObject({ email: 0, status: 1 })
  })

  it("does not claim a generic CSV with a lowercase email header", () => {
    expect(detectMailchimpMapping(["email", "firstName", "lastName"])).toBeNull()
    expect(isMailchimpExport(["email", "first"])).toBe(false)
    expect(MAILCHIMP_HEADERS.status).toBe("Status")
  })
})

describe("mailchimpStatusToContactStatus", () => {
  it("maps the four Mailchimp statuses and defaults to subscribed", () => {
    expect(mailchimpStatusToContactStatus("subscribed")).toBe("subscribed")
    expect(mailchimpStatusToContactStatus("unsubscribed")).toBe("unsubscribed")
    expect(mailchimpStatusToContactStatus("pending")).toBe("pending")
    expect(mailchimpStatusToContactStatus("cleaned")).toBe("cleaned")
    expect(mailchimpStatusToContactStatus("archived")).toBe("archived")
    expect(mailchimpStatusToContactStatus("")).toBe("subscribed")
    expect(mailchimpStatusToContactStatus(undefined)).toBe("subscribed")
  })
})

describe("parseOptInTimestamp", () => {
  it("parses an ISO opt-in date and ignores a blank or invalid one", () => {
    expect(parseOptInTimestamp("2024-03-04T10:11:12Z")?.toISOString()).toBe("2024-03-04T10:11:12.000Z")
    expect(parseOptInTimestamp("")).toBeNull()
    expect(parseOptInTimestamp("not a date")).toBeNull()
  })
})

describe("planMailchimpImport", () => {
  const mapping = detectMailchimpMapping(HEADERS)!

  it("keeps tags, statuses, consent dates and notes from a Mailchimp row", () => {
    const plan = planMailchimpImport({
      dataRows: [
        [
          "Ada@Example.com",
          "Ada",
          "Lovelace",
          "4",
          "vip, press",
          "subscribed",
          "2024-03-04T10:11:12Z",
          "Met at a talk",
        ],
        ["Bob@Example.com", "Bob", "Brown", "2", "past client", "unsubscribed", "2023-01-02T00:00:00Z", ""],
        ["Cy@Example.com", "Cy", "Clean", "1", "", "cleaned", "", ""],
        ["Pen@Example.com", "Pen", "Pending", "3", "", "pending", "2025-05-05T00:00:00Z", ""],
      ],
      mapping,
      existingEmails: [],
      suppressedEmails: [],
    })

    expect(plan.toAdd.map((row) => row.email)).toEqual([
      "ada@example.com",
      "bob@example.com",
      "cy@example.com",
      "pen@example.com",
    ])
    // Mailchimp separates tags with commas inside the cell; both dialects are accepted.
    expect(plan.tagsByEmail.find((row) => row.email === "ada@example.com")?.tags).toEqual(["vip", "press"])
    expect(plan.toAdd[0].customData).toMatchObject({ "Member Rating": "4", Notes: "Met at a talk" })

    expect(plan.statusByEmail).toEqual([
      { email: "bob@example.com", status: "unsubscribed" },
      { email: "cy@example.com", status: "cleaned" },
      { email: "pen@example.com", status: "pending" },
    ])
    expect(plan.consentByEmail.map((row) => row.email)).toEqual([
      "ada@example.com",
      "bob@example.com",
      "pen@example.com",
    ])
  })

  it("reuses the shared planner for dedupe, invalid rows, existing and suppressed addresses", () => {
    const plan = planMailchimpImport({
      dataRows: [
        ["ada@example.com", "Ada", "L", "", "", "subscribed", "", ""],
        ["ADA@example.com", "Dup", "L", "", "", "subscribed", "", ""],
        ["not-an-email", "X", "Y", "", "", "subscribed", "", ""],
        ["existing@example.com", "Old", "One", "", "", "subscribed", "", ""],
        ["banned@example.com", "Ban", "Ned", "", "", "subscribed", "", ""],
      ],
      mapping,
      existingEmails: ["Existing@Example.com"],
      suppressedEmails: ["Banned@Example.com"],
    })

    expect(plan.toAdd).toHaveLength(1)
    expect(plan.invalid).toBe(1)
    expect(plan.duplicatesInFile).toBe(1)
    expect(plan.alreadyInList).toBe(1)
    expect(plan.suppressedSkipped).toBe(1)
  })
})
