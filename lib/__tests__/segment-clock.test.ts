import { beforeEach, describe, expect, it } from "vitest"
import { db, type Contact } from "@/lib/db"
import { countCampaignRecipients, resolveCampaignRecipients } from "@/lib/repositories/campaign-repository"
import { saveSegment } from "@/lib/repositories/segment-repository"

/**
 * The composer's recipient count and the send resolve the audience through the same function, and
 * that function takes one reading of the clock per resolution. These tests pin that down for the
 * one operator that depends on it: `withinLastDays`. If the two ever diverged, the number on
 * screen would disagree with the number of emails that left.
 */
async function reset() {
  await db.transaction(
    "rw",
    [db.contacts, db.emailLists, db.segments, db.newsletters, db.sendLogs, db.suppressedEmails, db.contactTags],
    async () => {
      await Promise.all([
        db.contacts.clear(),
        db.emailLists.clear(),
        db.segments.clear(),
        db.newsletters.clear(),
        db.sendLogs.clear(),
        db.suppressedEmails.clear(),
        db.contactTags.clear(),
      ])
    },
  )
}

function contact(email: string, listId: number, subscribedAt: Date): Contact {
  return {
    listId,
    email,
    firstName: "",
    lastName: "",
    customData: {},
    subscribedAt,
    unsubscribed: false,
    status: "subscribed",
  }
}

describe("count and send share one clock", () => {
  beforeEach(reset)

  it("gives the composer count and the send audience the same answer", async () => {
    const listId = Number(
      await db.emailLists.add({ name: "VIP", description: "", customFields: [], createdAt: new Date() }),
    )
    const now = new Date()
    const daysAgo = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 9, 0, 0)

    await db.contacts.bulkAdd([
      contact("recent@example.com", listId, daysAgo(3)),
      contact("edge@example.com", listId, daysAgo(29)),
      contact("old@example.com", listId, daysAgo(45)),
    ])
    const segmentId = await saveSegment({
      name: "Recent",
      definition: { match: "all", conditions: [{ field: "subscribedAt", op: "withinLastDays", value: "30" }] },
    })

    // The two calls the UI makes: one for the chip in the composer, one for the audience the
    // send iterates. Same inputs, therefore same clock, therefore same people.
    const count = await countCampaignRecipients([listId], { segmentId })
    const audience = await resolveCampaignRecipients([listId], { segmentId })

    expect(count).toBe(2)
    expect(audience).toHaveLength(count)
    expect(audience.map((row) => row.email).sort()).toEqual(["edge@example.com", "recent@example.com"])
  })

  it("uses the declared custom-field type, not the field name, for the comparison", async () => {
    const listId = Number(
      await db.emailLists.add({
        name: "Customers",
        description: "",
        customFields: [{ name: "Age", type: "number" }],
        createdAt: new Date(),
      }),
    )
    await db.contacts.bulkAdd([
      { ...contact("ten@example.com", listId, new Date()), customData: { Age: "10" } },
      { ...contact("nine@example.com", listId, new Date()), customData: { Age: "9" } },
      { ...contact("blank@example.com", listId, new Date()), customData: {} },
    ])
    const segmentId = await saveSegment({
      name: "Adults",
      definition: { match: "all", conditions: [{ field: "custom.Age", op: "greaterThan", value: "9" }] },
    })

    // "10" > "9" is false as text; a number field must rank it true.
    expect(await countCampaignRecipients([listId], { segmentId })).toBe(1)
    expect((await resolveCampaignRecipients([listId], { segmentId })).map((row) => row.email)).toEqual([
      "ten@example.com",
    ])
  })

  it("matches nobody when a segment was saved before the type existed and no longer parses", async () => {
    const listId = Number(
      await db.emailLists.add({
        name: "Customers",
        description: "",
        customFields: [{ name: "Joined", type: "date" }],
        createdAt: new Date(),
      }),
    )
    await db.contacts.bulkAdd([
      { ...contact("ada@example.com", listId, new Date()), customData: { Joined: "2026-01-05" } },
    ])
    // A date field with a text operator used to answer as text; now it is simply not a filter.
    await db.segments.add({
      name: "Legacy",
      definition: JSON.stringify({
        match: "all",
        conditions: [{ field: "custom.Joined", op: "startsWith", value: "2026" }],
      }),
      createdAt: new Date(),
    })
    const legacy = (await db.segments.toArray())[0]

    expect(await countCampaignRecipients([listId], { segmentId: legacy.id ?? null })).toBe(0)
    expect(await resolveCampaignRecipients([listId], { segmentId: legacy.id ?? null })).toEqual([])
  })
})
