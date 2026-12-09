import { beforeEach, describe, expect, it } from "vitest"
import { db } from "@/lib/db"
import { buildImportOutcome, planContactImport, type ImportUpsertMode } from "@/lib/import-contacts"
import { applyImportOutcome, applyImportUpdates } from "@/lib/repositories/import-repository"
import { resolveCampaignRecipients } from "@/lib/repositories/campaign-repository"
import { listTagsByEmail } from "@/lib/repositories/tag-repository"

async function reset() {
  await db.transaction("rw", [db.contacts, db.emailLists, db.suppressedEmails, db.contactTags], async () => {
    await Promise.all([db.contacts.clear(), db.emailLists.clear(), db.suppressedEmails.clear(), db.contactTags.clear()])
  })
}

async function seedList(): Promise<number> {
  return Number(await db.emailLists.add({ name: "VIP", description: "", customFields: [], createdAt: new Date() }))
}

async function seedExisting(listId: number, email: string, plan: string, firstName = "Ada") {
  await db.contacts.add({
    listId,
    email,
    firstName,
    lastName: "L",
    customData: { Plan: plan },
    subscribedAt: new Date(2026, 0, 1),
    unsubscribed: false,
    status: "subscribed",
  })
}

/** The whole import, exactly as the dialog runs it: plan, rows, then the update pass. */
async function runImport(listId: number, rows: string[][], upsert: ImportUpsertMode) {
  const existing = await db.contacts.where("listId").equals(listId).toArray()
  const plan = planContactImport({
    dataRows: rows,
    mapping: { email: 0, firstName: 1, tags: 2, custom: { Plan: 3 } },
    existingEmails: existing.map((row) => row.email),
    existingContacts: existing.map((row) => ({
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      customData: row.customData,
    })),
    suppressedEmails: [],
    upsert,
  })
  const outcome = buildImportOutcome({
    listId,
    consentSource: "csv-import",
    importedAt: new Date(),
    rows: plan.toAdd.map((row) => ({
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      customData: row.customData,
      status: "subscribed" as const,
    })),
  })
  await applyImportOutcome(outcome, plan.tagsToAdd)
  await applyImportUpdates(listId, plan.updates)
  return plan
}

describe("applyImportOutcome", () => {
  beforeEach(reset)

  it("writes the rows, the tags and the suppressions in one step", async () => {
    const listId = await seedList()
    const outcome = buildImportOutcome({
      listId,
      consentSource: "csv-import",
      importedAt: new Date(),
      rows: [
        { email: "ada@example.com", firstName: "Ada", lastName: "L", customData: {}, status: "subscribed" },
        { email: "left@example.com", firstName: "Left", lastName: "L", customData: {}, status: "unsubscribed" },
      ],
    })

    const result = await applyImportOutcome(outcome, [{ email: "ada@example.com", tags: ["vip"] }])

    expect(result).toEqual({ imported: 2, suppressed: 1 })
    expect((await db.contacts.where("listId").equals(listId).toArray()).map((row) => row.email).sort()).toEqual([
      "ada@example.com",
      "left@example.com",
    ])
    expect((await db.contactTags.toArray()).map((row) => [row.email, row.tag])).toEqual([["ada@example.com", "vip"]])
    expect(await db.suppressedEmails.where("email").equals("left@example.com").first()).toMatchObject({
      reason: "unsubscribed",
    })

    // Only the sendable row is left in the audience, because the suppression outranks the row.
    expect((await resolveCampaignRecipients([listId])).map((row) => row.email)).toEqual(["ada@example.com"])
  })

  it("does nothing but return zeros for an empty outcome", async () => {
    const outcome = buildImportOutcome({
      listId: 1,
      consentSource: "csv-import",
      importedAt: new Date(),
      rows: [],
    })
    expect(await applyImportOutcome(outcome)).toEqual({ imported: 0, suppressed: 0 })
  })
})

describe("import upsert against the database", () => {
  beforeEach(reset)

  const ROW = [["existing@example.com", "Ignored", "vip", "enterprise"]]

  it("`skip` leaves both the custom data and the tags of an existing contact alone", async () => {
    const listId = await seedList()
    await seedExisting(listId, "existing@example.com", "free")

    const plan = await runImport(listId, ROW, "skip")

    // The bug this replaces: the row was counted as skipped, and its tags were applied anyway.
    expect(plan.alreadyInList).toBe(1)
    const contact = await db.contacts.where("listId").equals(listId).first()
    expect(contact?.customData).toEqual({ Plan: "free" })
    expect(contact?.firstName).toBe("Ada")
    const tags = await listTagsByEmail(["existing@example.com"])
    expect(tags.get("existing@example.com")).toBeUndefined()
  })

  it("`fillEmpty` keeps the operator's value and adds the file's tag", async () => {
    const listId = await seedList()
    await seedExisting(listId, "existing@example.com", "free")

    await runImport(listId, ROW, "fillEmpty")

    const contact = await db.contacts.where("listId").equals(listId).first()
    expect(contact?.customData).toEqual({ Plan: "free" })
    expect(contact?.firstName).toBe("Ada")
    const tags = await listTagsByEmail(["existing@example.com"])
    expect(tags.get("existing@example.com")).toEqual(["vip"])
  })

  it("`fillEmpty` fills a field that was empty without touching the rest", async () => {
    const listId = await seedList()
    await seedExisting(listId, "existing@example.com", "")
    await db.contacts.update((await db.contacts.where("listId").equals(listId).first())!.id!, { firstName: "" })

    await runImport(listId, ROW, "fillEmpty")

    const contact = await db.contacts.where("listId").equals(listId).first()
    expect(contact?.customData).toEqual({ Plan: "enterprise" })
    expect(contact?.firstName).toBe("Ignored")
  })

  it("`overwrite` replaces the values the file carries and merges the rest", async () => {
    const listId = await seedList()
    await seedExisting(listId, "existing@example.com", "free")
    const id = (await db.contacts.where("listId").equals(listId).first())!.id!
    await db.contacts.update(id, { customData: { Plan: "free", Country: "IT" } })

    await runImport(listId, ROW, "overwrite")

    const contact = await db.contacts.where("listId").equals(listId).first()
    // A merge, not a replacement: a field the file does not carry keeps its value.
    expect(contact?.customData).toEqual({ Plan: "enterprise", Country: "IT" })
    expect(contact?.firstName).toBe("Ignored")
  })

  it("adds new contacts whatever the mode, and never duplicates an address", async () => {
    const listId = await seedList()
    await seedExisting(listId, "existing@example.com", "free")

    await runImport(listId, [...ROW, ["new@example.com", "New", "beta", "pro"]], "skip")

    const rows = await db.contacts.where("listId").equals(listId).toArray()
    expect(rows.map((row) => row.email).sort()).toEqual(["existing@example.com", "new@example.com"])
    const tags = await listTagsByEmail(["new@example.com"])
    expect(tags.get("new@example.com")).toEqual(["beta"])
  })
})

describe("applyImportUpdates", () => {
  beforeEach(reset)

  it("adds tags without rewriting a contact row that needs no change", async () => {
    const listId = await seedList()
    await seedExisting(listId, "existing@example.com", "free")

    const result = await applyImportUpdates(listId, [{ email: "existing@example.com", customData: {}, tags: ["vip"] }])

    expect(result.updated).toBe(0)
    expect((await listTagsByEmail(["existing@example.com"])).get("existing@example.com")).toEqual(["vip"])
  })

  it("matches the address case-insensitively, since imports normalize it", async () => {
    const listId = await seedList()
    await seedExisting(listId, "existing@example.com", "free")

    const result = await applyImportUpdates(listId, [
      { email: "Existing@Example.COM", customData: { Plan: "enterprise" }, tags: [] },
    ])

    expect(result.updated).toBe(1)
    expect((await db.contacts.where("listId").equals(listId).first())?.customData).toEqual({ Plan: "enterprise" })
  })

  it("does nothing for an empty update list", async () => {
    expect(await applyImportUpdates(1, [])).toEqual({ updated: 0 })
  })
})
