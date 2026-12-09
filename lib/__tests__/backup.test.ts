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
    expect(backup?.payload.templates).toEqual([])
    expect(backup?.appVersion).toBe("0.2.11")
  })

  it("keeps contact tags and templates when a v2 backup includes them", () => {
    const contactTags = [{ email: "a@b.c", tag: "vip" }]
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
        segments: [{ name: "ignored" }],
        templates,
      },
    })

    expect(backup?.payload.contactTags).toEqual(contactTags)
    expect(backup?.payload.templates).toEqual(templates)
    // A v8-era segment row has no definition and nothing in this schema reads it, so it is
    // dropped instead of being restored as an empty segment.
    expect(backup?.payload.segments).toEqual([])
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
        templates: "nope",
      },
    })

    expect(backup?.payload.contactTags).toEqual([])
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
      segments: [],
      contactTags: [
        { email: "Ada@Example.com", tag: "vip", createdAt: "2026-08-04T00:00:00.000Z" },
        { email: "ada@example.com", tag: "vip", createdAt: "2026-08-05T00:00:00.000Z" },
        { email: "ada@example.com", tag: "VIP" },
        { email: "", tag: "vip" },
        { email: "ada@example.com", tag: "  " },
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
      expect.objectContaining({ name: "One", preheader: "Peek", utmEnabled: true, segmentId: 4 }),
      expect.objectContaining({ name: "Two", preheader: "", utmEnabled: false }),
      expect.objectContaining({ name: "Three", preheader: "", utmEnabled: false }),
    ])
    expect(payload.newsletters[1]).toMatchObject({ segmentId: null, templateMode: "document" })
    expect(payload.contactTags).toEqual([
      expect.objectContaining({
        email: "ada@example.com",
        tag: "vip",
        createdAt: new Date("2026-08-04T00:00:00.000Z"),
      }),
      expect.objectContaining({ email: "ada@example.com", tag: "VIP" }),
    ])
    expect(payload.templates[0]).toEqual(
      expect.objectContaining({
        name: "Welcome",
        preheader: "See this",
        createdAt: new Date("2026-08-07T00:00:00.000Z"),
      }),
    )
    expect(payload.templates[1]).toEqual(
      expect.objectContaining({
        name: "Bare",
        preheader: "",
      }),
    )
  })

  it("gives a restored contact a status and keeps the boolean in step", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [
        // A pre-v12 row: no status, the boolean is all there is.
        { email: "old@example.com", unsubscribed: true },
        { email: "new@example.com", unsubscribed: false, status: "cleaned" },
        // An address on the suppression list is not to be mailed, whatever its row says.
        { email: "suppressed@example.com", unsubscribed: false, status: "subscribed" },
      ],
      newsletters: [],
      sendLogs: [],
      suppressedEmails: [{ email: "suppressed@example.com", reason: "manual" }],
      contactTags: [],
      segments: [],
      templates: [],
    })

    expect(payload.contacts[0]).toMatchObject({ status: "unsubscribed", unsubscribed: true })
    expect(payload.contacts[1]).toMatchObject({ status: "cleaned", unsubscribed: false })
    expect(payload.contacts[2]).toMatchObject({ email: "suppressed@example.com", status: "unsubscribed" })
  })

  it("revives a consent date and drops a consent record that cannot be defended", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [
        {
          email: "ada@example.com",
          unsubscribed: false,
          consent: { source: "mailchimp-import", at: "2024-03-04T10:11:12Z", note: "Opt-in form" },
        },
        { email: "bob@example.com", unsubscribed: false, consent: { at: "nope" } },
        { email: "cy@example.com", unsubscribed: false, consent: "not an object" },
      ],
      newsletters: [],
      sendLogs: [],
      suppressedEmails: [],
      contactTags: [],
      segments: [],
      templates: [],
    })

    function consentAt(index: number): Record<string, unknown> | undefined {
      const contact = payload.contacts[index] as Record<string, unknown>
      return contact.consent as Record<string, unknown> | undefined
    }

    expect(consentAt(0)).toEqual({
      source: "mailchimp-import",
      at: new Date("2024-03-04T10:11:12Z"),
      note: "Opt-in form",
    })
    expect(payload.contacts[1]).not.toHaveProperty("consent")
    expect(payload.contacts[2]).not.toHaveProperty("consent")
  })

  it("restores a v12 segment and drops a v8-era row with no definition", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [],
      newsletters: [],
      sendLogs: [],
      suppressedEmails: [],
      contactTags: [],
      segments: [
        { name: "VIP", definition: '{"match":"all","conditions":[]}', createdAt: "2026-08-01T00:00:00.000Z" },
        { name: "Legacy filter table row", filters: [] },
        { name: "VIP", definition: '{"match":"all","conditions":[]}' },
      ],
      templates: [],
    })

    expect(payload.segments).toEqual([
      expect.objectContaining({
        name: "VIP",
        definition: '{"match":"all","conditions":[]}',
        createdAt: new Date("2026-08-01T00:00:00.000Z"),
      }),
    ])
  })

  it("relabels a legacy `invalid` suppression as a bounce", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [],
      newsletters: [],
      sendLogs: [],
      // A snapshot written before v13 carries the old word for a hard bounce.
      suppressedEmails: [{ email: "Gone@Example.com", reason: "invalid" }],
      contactTags: [],
      segments: [],
      templates: [],
    })
    expect(payload.suppressedEmails).toEqual([
      expect.objectContaining({ email: "gone@example.com", reason: "bounced" }),
    ])
  })

  it("keeps only one suppression per address, with the strongest reason", () => {
    // A hand-edited or merged snapshot can list the same address twice. Restoring it must not
    // depend on which row came first.
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [],
      newsletters: [],
      sendLogs: [],
      suppressedEmails: [
        { email: "ada@example.com", reason: "bounced" },
        { email: "Ada@Example.com", reason: "unsubscribed" },
        { email: "bea@example.com", reason: "unsubscribed" },
        { email: "bea@example.com", reason: "bounced" },
      ],
      contactTags: [],
      segments: [],
      templates: [],
    })
    const reasons = (payload.suppressedEmails as Array<{ email: string; reason: string }>).map((row) => [
      row.email,
      row.reason,
    ])
    expect(reasons).toEqual([
      ["ada@example.com", "unsubscribed"],
      ["bea@example.com", "unsubscribed"],
    ])
  })

  it("upgrades a restored bounce when the contact row says unsubscribed", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [{ email: "ada@example.com", unsubscribed: true, status: "unsubscribed" }],
      newsletters: [],
      sendLogs: [],
      suppressedEmails: [{ email: "ada@example.com", reason: "invalid" }],
      contactTags: [],
      segments: [],
      templates: [],
    })
    expect(payload.suppressedEmails).toEqual([
      expect.objectContaining({ email: "ada@example.com", reason: "unsubscribed" }),
    ])
  })

  it("keeps a readable content envelope and drops one that does not parse", () => {
    const good = JSON.stringify({
      docVersion: 1,
      document: {
        type: "doc",
        content: [{ id: "t", type: "text", attrs: {}, content: [{ type: "text", text: "Hi" }] }],
      },
      attachments: [],
    })
    const legacyBlocks = JSON.stringify([{ id: "1", type: "text", content: "<p>Hi</p>", props: {} }])

    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [],
      newsletters: [
        { name: "Good", contentJson: good, templateMode: "document" },
        { name: "Legacy", contentJson: legacyBlocks, templateMode: "blocks" },
        { name: "Junk", contentJson: "{not json", templateMode: "other" },
      ],
      sendLogs: [],
      suppressedEmails: [],
      contactTags: [],
      segments: [],
      templates: [{ name: "Doc", subject: "Hi", contentJson: good }],
    })

    expect(payload.newsletters[0]).toMatchObject({ contentJson: good, templateMode: "document" })
    // Unreadable content becomes null rather than being written back as if it were a document,
    // and an unknown mode coerces to "document".
    expect(payload.newsletters[1]).toMatchObject({ contentJson: null, templateMode: "document" })
    expect(payload.newsletters[2]).toMatchObject({ contentJson: null, templateMode: "document" })
    expect(payload.templates[0]).toMatchObject({ contentJson: good })
  })

  it("restores a snapshot that predates the document model without throwing", () => {
    const payload = prepareRestorePayload({
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: [],
      newsletters: [{ name: "Old", htmlContent: "[]" }],
      sendLogs: [],
      suppressedEmails: [],
      contactTags: [],
      segments: [],
      templates: [{ name: "Old template", subject: "Hi", htmlContent: "[]" }],
    })
    expect(payload.newsletters[0]).toMatchObject({ contentJson: null, templateMode: "document" })
    expect(payload.templates[0]).toMatchObject({ contentJson: null })
  })
})
