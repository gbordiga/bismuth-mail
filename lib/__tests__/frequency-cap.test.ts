import { describe, expect, it } from "vitest"
import type { Contact, SendLog } from "@/lib/db"
import {
  FREQUENCY_CAP_DAYS,
  FREQUENCY_CAP_DAYS_LONG,
  excludeOverCap,
  frequencyCapMessage,
  summarizeFrequencyCap,
} from "@/lib/frequency-cap"

const NOW = new Date(2026, 11, 8, 12, 0, 0)

function log(email: string, daysAgo: number, overrides: Partial<SendLog> = {}): SendLog {
  return {
    newsletterId: 1,
    run: 0,
    contactEmail: email,
    contactName: "",
    status: "sent",
    attempt: 1,
    sentAt: new Date(NOW.getTime() - daysAgo * 86_400_000),
    ...overrides,
  }
}

function contact(email: string, listId = 1): Contact {
  return {
    listId,
    email,
    firstName: "",
    lastName: "",
    customData: {},
    subscribedAt: new Date(2025, 0, 1),
    unsubscribed: false,
    status: "subscribed",
  }
}

describe("summarizeFrequencyCap", () => {
  it("counts delivered messages in the 7 and 30 day windows per address", () => {
    const summary = summarizeFrequencyCap(
      [log("ada@example.com", 1), log("ada@example.com", 3), log("ada@example.com", 20)],
      ["ada@example.com"],
      { now: NOW },
    )
    expect(summary.rows).toEqual([{ email: "ada@example.com", last7Days: 2, last30Days: 3, overCap: true }])
    expect(summary.overCapEmails).toEqual(["ada@example.com"])
    expect(summary.overCapCount).toBe(1)
    expect(summary.maxLast7Days).toBe(2)
  })

  it("uses the documented windows", () => {
    expect(FREQUENCY_CAP_DAYS).toBe(7)
    expect(FREQUENCY_CAP_DAYS_LONG).toBe(30)
    const summary = summarizeFrequencyCap(
      [log("ada@example.com", 10), log("ada@example.com", 40)],
      ["ada@example.com"],
      {
        now: NOW,
      },
    )
    // Only the 10-day-old row is inside the long window, and none are inside the short one.
    expect(summary.rows[0]).toMatchObject({ last7Days: 0, last30Days: 1, overCap: false })
  })

  it("counts a boundary row at exactly 7 days as inside the window", () => {
    const summary = summarizeFrequencyCap([log("ada@example.com", 7)], ["ada@example.com"], { now: NOW })
    expect(summary.rows[0].last7Days).toBe(1)
  })

  it("ignores failed, pending and undated rows", () => {
    const summary = summarizeFrequencyCap(
      [
        log("ada@example.com", 1, { status: "failed" }),
        log("ada@example.com", 1, { status: "pending" }),
        log("ada@example.com", 1, { sentAt: null }),
      ],
      ["ada@example.com"],
      { now: NOW },
    )
    expect(summary.rows).toEqual([])
    expect(summary.overCapCount).toBe(0)
  })

  it("only reports addresses in the audience", () => {
    const summary = summarizeFrequencyCap(
      [log("ada@example.com", 1), log("ada@example.com", 2), log("other@example.com", 1)],
      ["ada@example.com", "new@example.com"],
      { now: NOW },
    )
    expect(summary.rows.map((row) => row.email)).toEqual(["ada@example.com"])
  })

  it("matches the audience case-insensitively", () => {
    const summary = summarizeFrequencyCap([log("Ada@Example.com", 1), log("ada@example.com", 2)], ["ADA@example.com"], {
      now: NOW,
    })
    expect(summary.overCapCount).toBe(1)
  })

  it("counts the same campaign reopened and sent again twice", () => {
    const summary = summarizeFrequencyCap(
      [log("ada@example.com", 1, { run: 0 }), log("ada@example.com", 2, { run: 1 })],
      ["ada@example.com"],
      { now: NOW },
    )
    expect(summary.rows[0].last7Days).toBe(2)
  })

  it("does not count a row dated in the future", () => {
    const summary = summarizeFrequencyCap([log("ada@example.com", -2)], ["ada@example.com"], { now: NOW })
    expect(summary.rows).toEqual([])
  })

  it("honours a custom threshold", () => {
    const summary = summarizeFrequencyCap([log("ada@example.com", 1)], ["ada@example.com"], { now: NOW, threshold: 1 })
    expect(summary.overCapCount).toBe(1)
  })

  it("reports nobody on an empty history", () => {
    const summary = summarizeFrequencyCap([], ["ada@example.com"], { now: NOW })
    expect(summary).toEqual({ rows: [], overCapEmails: [], overCapCount: 0, maxLast7Days: 0 })
  })
})

describe("frequencyCapMessage", () => {
  it("is null when nobody is over the cap", () => {
    const summary = summarizeFrequencyCap([log("ada@example.com", 30)], ["ada@example.com"], { now: NOW })
    expect(frequencyCapMessage(summary)).toBeNull()
  })

  it("names the count and the window", () => {
    const summary = summarizeFrequencyCap([log("ada@example.com", 1), log("ada@example.com", 2)], ["ada@example.com"], {
      now: NOW,
    })
    expect(frequencyCapMessage(summary)).toBe("1 recipient received 2+ messages in the last 7 days.")
  })

  it("pluralises for several recipients", () => {
    const summary = summarizeFrequencyCap(
      [log("ada@example.com", 1), log("ada@example.com", 2), log("bob@example.com", 1), log("bob@example.com", 3)],
      ["ada@example.com", "bob@example.com"],
      { now: NOW },
    )
    expect(frequencyCapMessage(summary)).toBe("2 recipients received 2+ messages in the last 7 days.")
  })
})

describe("excludeOverCap", () => {
  const audience = [contact("ada@example.com"), contact("bob@example.com")]

  it("returns the audience unchanged when nobody is over the cap", () => {
    const summary = summarizeFrequencyCap([], ["ada@example.com", "bob@example.com"], { now: NOW })
    expect(excludeOverCap(audience, summary)).toEqual(audience)
  })

  it("drops only the addresses over the cap, and only when asked", () => {
    const summary = summarizeFrequencyCap(
      [log("ada@example.com", 1), log("ada@example.com", 2)],
      ["ada@example.com", "bob@example.com"],
      { now: NOW },
    )
    expect(excludeOverCap(audience, summary).map((row) => row.email)).toEqual(["bob@example.com"])
  })

  it("does not mutate the list it was given", () => {
    const summary = summarizeFrequencyCap([log("ada@example.com", 1), log("ada@example.com", 2)], ["ada@example.com"], {
      now: NOW,
    })
    const source = [contact("ada@example.com")]
    excludeOverCap(source, summary)
    expect(source).toHaveLength(1)
  })
})
