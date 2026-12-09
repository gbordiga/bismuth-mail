import { describe, expect, it } from "vitest"
import Dexie from "dexie"

// The whole point of this file is the upgrade, so `lib/db.ts` is imported after a v12 database
// already exists on disk. A static import would open the current schema first and there would be
// nothing left to migrate. One database per file: IndexedDB state persists across tests here.
const V12_STORES = {
  smtpConfigs: "++id, name, createdAt",
  senders: "++id, name, email, smtpConfigId, createdAt",
  emailLists: "++id, name, createdAt",
  contacts: "++id, listId, email, subscribedAt, unsubscribed, status",
  newsletters: "++id, name, status, createdAt",
  sendLogs: "++id, newsletterId, [newsletterId+run+contactEmail], status",
  suppressedEmails: "++id, &email, createdAt",
  contactTags: "++id, email, &[email+tag], createdAt",
  segments: "++id, name, createdAt",
  templates: "++id, name, createdAt",
}

describe("v14 migration", () => {
  it("renames the composer mode, leaves old content inert, and keeps the v13 relabel", async () => {
    const legacy = new Dexie("NewsletterApp")
    legacy.version(12).stores(V12_STORES)
    await legacy.table("newsletters").bulkAdd([
      { name: "Blocks", subject: "A", templateMode: "blocks", htmlContent: "[]" },
      { name: "Html", subject: "B", templateMode: "html", htmlContent: "<html></html>" },
      { name: "Bare", subject: "C", htmlContent: "[]" },
    ])
    await legacy.table("suppressedEmails").bulkAdd([
      { email: "gone@example.com", reason: "invalid", createdAt: new Date(2026, 0, 1) },
      { email: "left@example.com", reason: "unsubscribed", createdAt: new Date(2026, 0, 2) },
    ])
    legacy.close()

    const { db, DB_SCHEMA_VERSION } = await import("@/lib/db")
    const newsletters = await db.newsletters.orderBy("name").toArray()
    const suppressions = await db.suppressedEmails.orderBy("email").toArray()

    expect(DB_SCHEMA_VERSION).toBe(14)
    // "blocks" would be a lie once the authored content is a document, so the mode is renamed.
    // The old block array is not converted: the row simply carries no `contentJson`.
    expect(newsletters.map((row) => [row.name, row.templateMode, row.contentJson])).toEqual([
      ["Bare", "document", undefined],
      ["Blocks", "document", undefined],
      ["Html", "html", undefined],
    ])
    // The v13 step still runs for a database coming from v12.
    expect(suppressions.map((row) => [row.email, row.reason])).toEqual([
      ["gone@example.com", "bounced"],
      ["left@example.com", "unsubscribed"],
    ])
    expect(suppressions[0].createdAt).toBeInstanceOf(Date)
    db.close()
  })
})
