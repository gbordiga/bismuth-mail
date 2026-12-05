import { describe, expect, it } from "vitest"
import { normalizeBackup, prepareRestorePayload } from "@/lib/backup"

describe("normalizeBackup", () => {
  it("normalizes v2 backups and defaults suppressed emails", () => {
    const backup = normalizeBackup({
      version: 2,
      exportedAt: "2026-08-23T00:00:00.000Z",
      appVersion: "0.2.11",
      dbSchemaVersion: 5,
      payload: {
        smtpConfigs: [{}],
        senders: [],
        emailLists: [],
        contacts: [],
        newsletters: [],
        sendLogs: [],
      },
    })

    expect(backup?.payload.suppressedEmails).toEqual([])
    expect(backup?.payload.contactTags).toEqual([])
    expect(backup?.payload.segments).toEqual([])
    expect(backup?.payload.templates).toEqual([])
    expect(backup?.appVersion).toBe("0.2.11")
  })

  it("keeps contact tags, segments, and templates when a v2 backup includes them", () => {
    const contactTags = [{ email: "a@b.c", tag: "vip" }]
    const segments = [{ name: "VIPs", listIds: [], tags: ["vip"], tagMatch: "any", subscription: "subscribed" }]
    const templates = [{ name: "Welcome", subject: "Hi", preheader: "", htmlContent: "[]" }]
    const backup = normalizeBackup({
      version: 2,
      exportedAt: "2026-08-23T00:00:00.000Z",
      appVersion: "0.5.0",
      dbSchemaVersion: 8,
      payload: {
        smtpConfigs: [],
        senders: [],
        emailLists: [],
        contacts: [],
        newsletters: [],
        sendLogs: [],
        suppressedEmails: [],
        contactTags,
        segments,
        templates,
      },
    })

    expect(backup?.payload.contactTags).toEqual(contactTags)
    expect(backup?.payload.segments).toEqual(segments)
    expect(backup?.payload.templates).toEqual(templates)
  })

  it("defaults audience tables that are not arrays", () => {
    const backup = normalizeBackup({
      version: 2,
      exportedAt: "2026-08-23T00:00:00.000Z",
      payload: {
        smtpConfigs: [],
        senders: [],
        emailLists: [],
        contacts: [],
        newsletters: [],
        sendLogs: [],
        contactTags: null,
        segments: {},
        templates: "nope",
      },
    })

    expect(backup?.payload.contactTags).toEqual([])
    expect(backup?.payload.segments).toEqual([])
    expect(backup?.payload.templates).toEqual([])
    expect(backup?.payload.suppressedEmails).toEqual([])
  })

  it("migrates v1 backups", () => {
    const backup = normalizeBackup({
      version: 1,
      exportedAt: "2026-01-01T00:00:00.000Z",
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [],
      newsletters: [],
      sendLogs: [],
    })

    expect(backup?.version).toBe(2)
    expect(backup?.appVersion).toBe("legacy-v1")
    expect(backup?.payload.suppressedEmails).toEqual([])
    expect(backup?.payload.contactTags).toEqual([])
    expect(backup?.payload.segments).toEqual([])
    expect(backup?.payload.templates).toEqual([])
  })

  it("rejects invalid payloads", () => {
    expect(normalizeBackup({ version: 2, exportedAt: "x" })).toBeNull()
    expect(normalizeBackup(null)).toBeNull()
  })
})

describe("prepareRestorePayload", () => {
  it("normalizes emails, dedupes logs, and restores Date objects", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [{ createdAt: "2026-08-01T00:00:00.000Z" }],
      senders: [],
      emailLists: [],
      contacts: [
        { email: "Ada@Example.com", unsubscribed: false, subscribedAt: "2026-08-02T00:00:00.000Z" },
        { email: "suppressed@example.com", unsubscribed: false },
      ],
      newsletters: [],
      sendLogs: [
        { newsletterId: 1, contactEmail: "Ada@Example.com", status: "failed", id: 1 },
        { newsletterId: 1, contactEmail: "ada@example.com", status: "sent", id: 2, sentAt: "2026-08-03T00:00:00.000Z" },
      ],
      suppressedEmails: [{ email: "Suppressed@Example.com", reason: "manual" }],
      contactTags: [],
      segments: [],
      templates: [],
    })

    expect(payload.contacts).toEqual([
      expect.objectContaining({ email: "ada@example.com", unsubscribed: false, subscribedAt: expect.any(Date) }),
      expect.objectContaining({ email: "suppressed@example.com", unsubscribed: true }),
    ])
    expect(payload.sendLogs).toEqual([
      expect.objectContaining({
        newsletterId: 1,
        contactEmail: "ada@example.com",
        status: "sent",
        sentAt: expect.any(Date),
      }),
    ])
    expect(payload.suppressedEmails.map((row) => (row as { email: string }).email)).toEqual(["suppressed@example.com"])
    expect(payload.smtpConfigs[0]).toEqual(expect.objectContaining({ createdAt: expect.any(Date) }))
    expect(payload.contactTags).toEqual([])
    expect(payload.segments).toEqual([])
    expect(payload.templates).toEqual([])
  })

  it("defaults newsletter and sender fields and normalizes audience tables", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [{ name: "Ada", postalAddress: "1 Main St" }, { name: "Bea" }],
      emailLists: [],
      contacts: [],
      newsletters: [
        { name: "One", preheader: "Peek", segmentId: 4, utmEnabled: true },
        { name: "Two" },
        { name: "Three", preheader: "", segmentId: null, utmEnabled: false },
      ],
      sendLogs: [],
      suppressedEmails: [],
      contactTags: [
        { email: "Ada@Example.com", tag: "vip", createdAt: "2026-08-04T00:00:00.000Z" },
        { email: "ada@example.com", tag: "vip", createdAt: "2026-08-05T00:00:00.000Z" },
        { email: "ada@example.com", tag: "VIP" },
        { email: "", tag: "vip" },
        { email: "ada@example.com", tag: "  " },
      ],
      segments: [
        {
          name: "VIPs",
          listIds: [],
          tags: ["vip"],
          tagMatch: "all",
          subscription: "subscribed",
          fieldCondition: { name: "city", op: "equals", value: "Rome" },
          createdAt: "2026-08-06T00:00:00.000Z",
        },
        { name: "Loose", fieldCondition: { name: "city", op: "gt", value: "1" } },
      ],
      templates: [
        {
          name: "Welcome",
          subject: "Hi",
          preheader: "See this",
          htmlContent: "[]",
          createdAt: "2026-08-07T00:00:00.000Z",
        },
        { name: "Bare", subject: "Hi", htmlContent: "[]" },
      ],
    })

    expect(payload.senders).toEqual([
      expect.objectContaining({ name: "Ada", postalAddress: "1 Main St" }),
      expect.objectContaining({ name: "Bea", postalAddress: "" }),
    ])
    expect(payload.newsletters).toEqual([
      expect.objectContaining({ name: "One", preheader: "Peek", segmentId: 4, utmEnabled: true }),
      expect.objectContaining({ name: "Two", preheader: "", segmentId: null, utmEnabled: false }),
      expect.objectContaining({ name: "Three", preheader: "", segmentId: null, utmEnabled: false }),
    ])
    expect(payload.contactTags).toEqual([
      expect.objectContaining({
        email: "ada@example.com",
        tag: "vip",
        createdAt: new Date("2026-08-04T00:00:00.000Z"),
      }),
      expect.objectContaining({ email: "ada@example.com", tag: "VIP" }),
    ])
    expect(payload.segments[0]).toEqual(
      expect.objectContaining({
        name: "VIPs",
        listIds: [],
        tags: ["vip"],
        tagMatch: "all",
        subscription: "subscribed",
        fieldCondition: { name: "city", op: "equals", value: "Rome" },
        createdAt: new Date("2026-08-06T00:00:00.000Z"),
      }),
    )
    expect(payload.segments[1]).toEqual(
      expect.objectContaining({
        name: "Loose",
        listIds: [],
        tags: [],
        tagMatch: "any",
        subscription: "subscribed",
      }),
    )
    expect(payload.segments[1]).not.toHaveProperty("fieldCondition")
    expect(payload.templates[0]).toEqual(
      expect.objectContaining({
        name: "Welcome",
        preheader: "See this",
        createdAt: new Date("2026-08-07T00:00:00.000Z"),
      }),
    )
    expect(payload.templates[1]).toEqual(
      expect.objectContaining({ name: "Bare", subject: "Hi", preheader: "", htmlContent: "[]" }),
    )
  })
})
