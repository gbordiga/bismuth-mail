import { beforeEach, describe, expect, it } from "vitest"
import { db, type SuppressedEmail } from "@/lib/db"
import {
  getSuppressedEmailSet,
  listSuppressedEmails,
  setEmailSubscription,
  suppressEmail,
  unsuppressEmail,
} from "@/lib/repositories/suppression-repository"
import { resolveCampaignRecipients } from "@/lib/repositories/campaign-repository"
import { applyImportOutcome } from "@/lib/repositories/import-repository"
import { buildImportOutcome, importSuppressions } from "@/lib/import-contacts"

async function clearAll() {
  await db.transaction(
    "rw",
    [db.contacts, db.emailLists, db.suppressedEmails, db.contactTags, db.newsletters],
    async () => {
      await Promise.all([
        db.contacts.clear(),
        db.emailLists.clear(),
        db.suppressedEmails.clear(),
        db.contactTags.clear(),
        db.newsletters.clear(),
      ])
    },
  )
}

async function reasonFor(email: string): Promise<SuppressedEmail["reason"] | undefined> {
  return (await db.suppressedEmails.where("email").equals(email).first())?.reason
}

describe("suppressEmail", () => {
  beforeEach(clearAll)

  it("adds an address the first time", async () => {
    await suppressEmail("Ada@Example.com", "unsubscribed")
    expect(await reasonFor("ada@example.com")).toBe("unsubscribed")
  })

  it("does not downgrade an unsubscribe when a bounce arrives later", async () => {
    await suppressEmail("ada@example.com", "unsubscribed")
    await suppressEmail("ada@example.com", "bounced")
    expect(await reasonFor("ada@example.com")).toBe("unsubscribed")
  })

  it("upgrades a bounce when the address unsubscribes", async () => {
    await suppressEmail("ada@example.com", "bounced")
    await suppressEmail("ada@example.com", "unsubscribed")
    expect(await reasonFor("ada@example.com")).toBe("unsubscribed")
  })

  it("upgrades a bounce to a manual block, but not the other way round", async () => {
    await suppressEmail("ada@example.com", "bounced")
    await suppressEmail("ada@example.com", "manual")
    expect(await reasonFor("ada@example.com")).toBe("manual")

    await suppressEmail("bea@example.com", "manual")
    await suppressEmail("bea@example.com", "bounced")
    expect(await reasonFor("bea@example.com")).toBe("manual")
  })

  it("keeps only one row per address", async () => {
    await suppressEmail("ada@example.com", "bounced")
    await suppressEmail("ada@example.com", "manual")
    await suppressEmail("ada@example.com", "unsubscribed")
    expect(await db.suppressedEmails.count()).toBe(1)
  })
})

describe("manual suppression", () => {
  beforeEach(clearAll)

  it("is not written as `unsubscribed` on the contact row", async () => {
    const listId = Number(
      await db.emailLists.add({ name: "VIP", description: "", customFields: [], createdAt: new Date() }),
    )
    await db.contacts.add({
      listId,
      email: "ada@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
      customData: {},
      subscribedAt: new Date(),
      unsubscribed: false,
      status: "subscribed",
    })

    // A manual block is a suppression and nothing else: recording it as an unsubscribe would
    // claim a statement the person never made.
    await suppressEmail("ada@example.com", "manual")

    const contact = await db.contacts.where("email").equals("ada@example.com").first()
    expect(contact?.status).toBe("subscribed")
    expect(contact?.unsubscribed).toBe(false)
    expect(await reasonFor("ada@example.com")).toBe("manual")
    // The suppression alone keeps the address out of the audience.
    expect(await resolveCampaignRecipients([listId])).toHaveLength(0)
  })

  it("restores whatever the contact row says when the block is removed", async () => {
    const listId = Number(
      await db.emailLists.add({ name: "VIP", description: "", customFields: [], createdAt: new Date() }),
    )
    await db.contacts.add({
      listId,
      email: "ada@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
      customData: {},
      subscribedAt: new Date(),
      unsubscribed: false,
      status: "subscribed",
    })

    await suppressEmail("ada@example.com", "manual")
    await unsuppressEmail("ada@example.com")

    const contact = await db.contacts.where("email").equals("ada@example.com").first()
    expect(contact?.status).toBe("subscribed")
    expect(await resolveCampaignRecipients([listId])).toHaveLength(1)
  })

  it("does not grant `subscribed` to a contact that had unsubscribed locally", async () => {
    const listId = Number(
      await db.emailLists.add({ name: "VIP", description: "", customFields: [], createdAt: new Date() }),
    )
    await db.contacts.add({
      listId,
      email: "ada@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
      customData: {},
      subscribedAt: new Date(),
      unsubscribed: false,
      status: "archived",
    })

    await suppressEmail("ada@example.com", "manual")
    await unsuppressEmail("ada@example.com")

    const contact = await db.contacts.where("email").equals("ada@example.com").first()
    // Removing the block reveals the row underneath; it does not rewrite it.
    expect(contact?.status).toBe("archived")
    expect(await resolveCampaignRecipients([listId])).toHaveLength(0)
  })

  it("still records a real unsubscribe through setEmailSubscription", async () => {
    await setEmailSubscription("ada@example.com", true)
    expect(await reasonFor("ada@example.com")).toBe("unsubscribed")
    await setEmailSubscription("ada@example.com", false)
    expect(await getSuppressedEmailSet()).toEqual(new Set())
  })
})

describe("generic CSV import with an unsubscribed row", () => {
  beforeEach(clearAll)

  it("writes the global suppression and holds the address out of a different list", async () => {
    const importedList = Number(
      await db.emailLists.add({ name: "Imported", description: "", customFields: [], createdAt: new Date() }),
    )
    const otherList = Number(
      await db.emailLists.add({ name: "Other", description: "", customFields: [], createdAt: new Date() }),
    )

    // The same address is already subscribed on a second list, which is the case the bug let
    // through: the first import only flipped the row it created.
    await db.contacts.add({
      listId: otherList,
      email: "ada@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
      customData: {},
      subscribedAt: new Date(),
      unsubscribed: false,
      status: "subscribed",
    })

    const outcome = buildImportOutcome({
      listId: importedList,
      consentSource: "csv-import",
      importedAt: new Date(),
      rows: [
        { email: "ada@example.com", firstName: "Ada", lastName: "Lovelace", customData: {}, status: "unsubscribed" },
        { email: "bob@example.com", firstName: "Bob", lastName: "Brown", customData: {}, status: "subscribed" },
      ],
    })

    expect(outcome.suppressions).toEqual([{ email: "ada@example.com", reason: "unsubscribed" }])
    // The production write path, not a hand-rolled loop: rows, tags and suppressions together.
    await applyImportOutcome(outcome)

    const suppressed = await db.suppressedEmails.toArray()
    expect(suppressed.map((row) => row.email)).toEqual(["ada@example.com"])

    const otherRecipients = await resolveCampaignRecipients([otherList])
    expect(otherRecipients.map((contact) => contact.email)).toEqual([])
    const importedRecipients = await resolveCampaignRecipients([importedList])
    expect(importedRecipients.map((contact) => contact.email)).toEqual(["bob@example.com"])
  })
})

describe("importSuppressions", () => {
  it("records the strongest reason when one address appears twice", () => {
    expect(
      importSuppressions([
        { email: "Ada@Example.com", status: "cleaned" },
        { email: "ada@example.com", status: "unsubscribed" },
      ]),
    ).toEqual([{ email: "ada@example.com", reason: "unsubscribed" }])
  })

  it("produces nothing for sendable rows", () => {
    expect(importSuppressions([{ email: "ada@example.com", status: "subscribed" }])).toEqual([])
  })
})

describe("suppressedEmails listing", () => {
  beforeEach(clearAll)

  it("lists newest first and reports the reason", async () => {
    await suppressEmail("old@example.com", "bounced")
    const old = await db.suppressedEmails.where("email").equals("old@example.com").first()
    await db.suppressedEmails.update(old!.id!, { createdAt: new Date(2020, 0, 1) })
    await suppressEmail("new@example.com", "manual")
    const rows = await listSuppressedEmails()
    expect(rows.map((row) => row.email)).toEqual(["new@example.com", "old@example.com"])
    expect(rows.map((row) => row.reason)).toEqual(["manual", "bounced"])
  })
})
