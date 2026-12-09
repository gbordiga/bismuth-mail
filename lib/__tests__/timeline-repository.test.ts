import { beforeEach, describe, expect, it } from "vitest"
import { db, type SendLog } from "@/lib/db"
import { loadContactTimeline, loadLastContactByEmail } from "@/lib/repositories/timeline-repository"

async function reset() {
  await db.transaction("rw", [db.sendLogs, db.newsletters], async () => {
    await Promise.all([db.sendLogs.clear(), db.newsletters.clear()])
  })
}

async function seedCampaign(id: number, name: string) {
  await db.newsletters.add({
    id,
    name,
    subject: `${name} subject`,
    preheader: "",
    htmlContent: "",
    senderId: null,
    listIds: [1],
    segmentId: null,
    utmEnabled: false,
    status: "sent",
    run: 0,
    sentAt: null,
    createdAt: new Date(2026, 0, 1),
  })
}

async function seedLog(log: Omit<SendLog, "id">) {
  await db.sendLogs.add(log)
}

function log(overrides: Partial<SendLog>): Omit<SendLog, "id"> {
  return {
    newsletterId: 1,
    run: 0,
    contactEmail: "ada@example.com",
    contactName: "Ada",
    status: "sent",
    attempt: 1,
    sentAt: new Date(2026, 0, 1),
    ...overrides,
  }
}

describe("loadContactTimeline", () => {
  beforeEach(reset)

  it("returns the entries with the derived last contact and the verdict counts", async () => {
    await seedCampaign(1, "Spring")
    await seedLog(log({ newsletterId: 1, sentAt: new Date(2026, 0, 1) }))
    await seedLog(log({ newsletterId: 1, run: 1, sentAt: new Date(2026, 2, 9) }))
    await seedLog(
      log({ newsletterId: 1, run: 1, status: "failed", error: "mailbox full", sentAt: new Date(2026, 2, 10) }),
    )

    const timeline = await loadContactTimeline("Ada@Example.com")

    expect(timeline.entries).toHaveLength(3)
    expect(timeline.entries[0].status).toBe("failed")
    expect(timeline.entries[0].error).toBe("mailbox full")
    // Derived from the same rows, never read from a stored field on the contact.
    expect(timeline.lastContactAt).toEqual(new Date(2026, 2, 10))
    expect(timeline.deliveredCount).toBe(2)
    expect(timeline.failedCount).toBe(1)
  })

  it("is empty, not undefined, for an address nothing was sent to", async () => {
    expect(await loadContactTimeline("nobody@example.com")).toEqual({
      entries: [],
      lastContactAt: null,
      deliveredCount: 0,
      failedCount: 0,
    })
  })

  it("ignores a row from an interrupted run when deriving last contact", async () => {
    await seedCampaign(1, "Spring")
    await seedLog(log({ sentAt: new Date(2026, 1, 2) }))
    await seedLog(log({ run: 1, status: "pending", sentAt: null }))

    const timeline = await loadContactTimeline("ada@example.com")
    expect(timeline.lastContactAt).toEqual(new Date(2026, 1, 2))
    // The pending row still appears in the timeline; it just cannot move "last contact".
    expect(timeline.entries).toHaveLength(2)
  })
})

describe("loadLastContactByEmail", () => {
  beforeEach(reset)

  it("maps the newest contact time per address in one query", async () => {
    await seedLog(log({ contactEmail: "a@example.com", sentAt: new Date(2026, 0, 1) }))
    await seedLog(log({ contactEmail: "a@example.com", sentAt: new Date(2026, 1, 1) }))
    await seedLog(log({ contactEmail: "b@example.com", sentAt: new Date(2025, 11, 1) }))

    const map = await loadLastContactByEmail(["A@Example.com", "b@example.com", "never@example.com"])

    expect(map.get("a@example.com")).toEqual(new Date(2026, 1, 1))
    expect(map.get("b@example.com")).toEqual(new Date(2025, 11, 1))
    // Absent, not null: "never contacted" is the caller's word for a missing key.
    expect(map.has("never@example.com")).toBe(false)
  })

  it("returns an empty map without querying for an empty audience", async () => {
    expect((await loadLastContactByEmail([])).size).toBe(0)
    expect((await loadLastContactByEmail([""])).size).toBe(0)
  })

  it("skips an address whose only rows have no timestamp", async () => {
    await seedLog(log({ contactEmail: "pending@example.com", status: "pending", sentAt: null }))
    const map = await loadLastContactByEmail(["pending@example.com"])
    expect(map.has("pending@example.com")).toBe(false)
  })
})
