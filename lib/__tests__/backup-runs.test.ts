import { describe, expect, it } from "vitest"
import { prepareRestorePayload } from "@/lib/backup"

function payload(sendLogs: unknown[]) {
  return {
    smtpConfigs: [],
    senders: [],
    emailLists: [],
    contacts: [],
    newsletters: [],
    sendLogs,
    suppressedEmails: [],
    contactTags: [],
    segments: [],
    templates: [],
  }
}

describe("delivery history is kept per run", () => {
  it("keeps one row for run 0 and one for run 1 of the same contact", () => {
    const restored = prepareRestorePayload(
      payload([
        { id: 1, newsletterId: 7, run: 0, contactEmail: "ada@example.com", status: "sent" },
        { id: 2, newsletterId: 7, run: 1, contactEmail: "ada@example.com", status: "sent" },
      ]),
    )

    // Reopening a campaign must not look like the contact was already delivered to.
    expect(restored.sendLogs).toHaveLength(2)
    expect(restored.sendLogs.map((log) => (log as { run: number }).run).sort()).toEqual([0, 1])
  })

  it("still collapses duplicates inside the same run", () => {
    const restored = prepareRestorePayload(
      payload([
        { id: 1, newsletterId: 7, run: 2, contactEmail: "Ada@Example.com", status: "failed" },
        { id: 2, newsletterId: 7, run: 2, contactEmail: "ada@example.com", status: "sent" },
      ]),
    )

    expect(restored.sendLogs).toHaveLength(1)
    expect(restored.sendLogs[0]).toMatchObject({ status: "sent", contactEmail: "ada@example.com", run: 2 })
  })

  it("treats an older backup without run as run 0", () => {
    const restored = prepareRestorePayload(
      payload([{ id: 1, newsletterId: 7, contactEmail: "ada@example.com", status: "sent" }]),
    )
    expect(restored.sendLogs[0]).toMatchObject({ run: 0 })
  })

  it("gives a restored campaign a run so resume can scope to it", () => {
    const restored = prepareRestorePayload({
      ...payload([]),
      newsletters: [{ id: 7, name: "Spring", subject: "Hi", status: "sent" }],
    })
    expect(restored.newsletters[0]).toMatchObject({ run: 0 })
  })

  it("keeps an existing campaign run untouched", () => {
    const restored = prepareRestorePayload({
      ...payload([]),
      newsletters: [{ id: 7, name: "Spring", subject: "Hi", status: "draft", run: 3 }],
    })
    expect(restored.newsletters[0]).toMatchObject({ run: 3 })
  })
})
