import { describe, expect, it } from "vitest"
import {
  CONTACT_STATUSES,
  CONTACT_STATUS_HINTS,
  CONTACT_STATUS_LABELS,
  contactStatusFromUnsubscribed,
  effectiveContactStatus,
  isSendableContact,
  parseContactStatus,
  unsubscribedFromStatus,
} from "@/lib/contact-status"
import { filterContacts } from "@/lib/operator"
import { deliveryFollowUp } from "@/lib/delivery-outcome"

describe("contact status", () => {
  it("derives the status from the legacy boolean when there is none", () => {
    expect(effectiveContactStatus({ unsubscribed: false })).toBe("subscribed")
    expect(effectiveContactStatus({ unsubscribed: true })).toBe("unsubscribed")
    expect(effectiveContactStatus({ status: undefined, unsubscribed: false })).toBe("subscribed")
  })

  it("prefers an explicit status over the boolean", () => {
    expect(effectiveContactStatus({ status: "cleaned", unsubscribed: false })).toBe("cleaned")
    expect(effectiveContactStatus({ status: "pending", unsubscribed: true })).toBe("pending")
  })

  it("keeps only subscribed contacts in the sendable audience", () => {
    expect(isSendableContact({ status: "subscribed", unsubscribed: false })).toBe(true)
    for (const status of ["pending", "unsubscribed", "cleaned", "archived"] as const) {
      expect(isSendableContact({ status, unsubscribed: false })).toBe(false)
    }
    // Rows written before v12 have no status and are read from the boolean.
    expect(isSendableContact({ unsubscribed: false })).toBe(true)
    expect(isSendableContact({ unsubscribed: true })).toBe(false)
  })

  it("round-trips the boolean mirror", () => {
    expect(contactStatusFromUnsubscribed(true)).toBe("unsubscribed")
    expect(contactStatusFromUnsubscribed(false)).toBe("subscribed")
    expect(unsubscribedFromStatus("unsubscribed")).toBe(true)
    expect(unsubscribedFromStatus("cleaned")).toBe(false)
  })

  it("reads status words from an export, including Mailchimp's transactional", () => {
    expect(parseContactStatus("Subscribed")).toBe("subscribed")
    expect(parseContactStatus(" pending ")).toBe("pending")
    expect(parseContactStatus("cleaned")).toBe("cleaned")
    expect(parseContactStatus("transactional")).toBe("archived")
    expect(parseContactStatus("nonsense")).toBeNull()
    expect(parseContactStatus("")).toBeNull()
  })

  it("describes every state, and says `pending` cannot be resolved locally", () => {
    for (const status of CONTACT_STATUSES) {
      expect(CONTACT_STATUS_LABELS[status].length).toBeGreaterThan(0)
      expect(CONTACT_STATUS_HINTS[status].length).toBeGreaterThan(0)
    }
    // There is no relay and no confirmation link, so the copy must not imply the app will
    // ever confirm a pending address on its own.
    expect(CONTACT_STATUS_HINTS.pending).toMatch(/not locally confirmable/i)
  })
})

describe("filterContacts by status", () => {
  const contacts = [
    { email: "ada@example.com", firstName: "Ada", lastName: "L", unsubscribed: false, status: "subscribed" as const },
    { email: "bob@example.com", firstName: "Bob", lastName: "B", unsubscribed: false, status: "pending" as const },
    { email: "cy@example.com", firstName: "Cy", lastName: "C", unsubscribed: false, status: "cleaned" as const },
    { email: "dee@example.com", firstName: "Dee", lastName: "D", unsubscribed: true },
    { email: "eve@example.com", firstName: "Eve", lastName: "E", unsubscribed: false, status: "archived" as const },
  ]

  it("filters on each state, including the two that only exist after v12", () => {
    expect(filterContacts(contacts, "", "all")).toHaveLength(5)
    expect(filterContacts(contacts, "", "subscribed").map((c) => c.email)).toEqual(["ada@example.com"])
    expect(filterContacts(contacts, "", "pending").map((c) => c.email)).toEqual(["bob@example.com"])
    expect(filterContacts(contacts, "", "cleaned").map((c) => c.email)).toEqual(["cy@example.com"])
    expect(filterContacts(contacts, "", "archived").map((c) => c.email)).toEqual(["eve@example.com"])
    expect(filterContacts(contacts, "", "unsubscribed").map((c) => c.email)).toEqual(["dee@example.com"])
  })

  it("still searches the visible fields within a status filter", () => {
    expect(filterContacts(contacts, "ada", "subscribed")).toHaveLength(1)
    expect(filterContacts(contacts, "ada", "cleaned")).toHaveLength(0)
  })
})

describe("deliveryFollowUp", () => {
  it("cleans and suppresses a permanent rejection", () => {
    expect(deliveryFollowUp({ email: "gone@example.com", status: "failed", permanent: true })).toEqual({
      suppress: true,
      contactStatus: "cleaned",
    })
  })

  it("leaves a transient or unknown failure alone", () => {
    expect(deliveryFollowUp({ email: "busy@example.com", status: "failed" })).toEqual({
      suppress: false,
      contactStatus: null,
    })
    expect(deliveryFollowUp({ email: "ok@example.com", status: "sent" })).toEqual({
      suppress: false,
      contactStatus: null,
    })
  })
})
