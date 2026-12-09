import { describe, expect, it } from "vitest"
import type { SendLog, SuppressedEmail } from "@/lib/db"
import {
  CHRONIC_FAILURE_THRESHOLD,
  MIN_ATTEMPTS_FOR_RATE,
  chronicFailures,
  describeLastContact,
  failureRateByDomain,
  formatPercent,
  lastContactAt,
  lastContactMeta,
  recipientDomain,
  summarizeSuppressions,
} from "@/lib/reports"

function log(overrides: Partial<SendLog>): SendLog {
  return {
    id: 1,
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

function suppressed(overrides: Partial<SuppressedEmail>): SuppressedEmail {
  return {
    email: "left@example.com",
    reason: "unsubscribed",
    createdAt: new Date(2026, 0, 1),
    ...overrides,
  }
}

describe("recipientDomain", () => {
  it("takes the part after the last @ and names a malformed address", () => {
    expect(recipientDomain("Ada@Gmail.com")).toBe("gmail.com")
    expect(recipientDomain("weird@sub@example.org")).toBe("example.org")
    expect(recipientDomain("not-an-email")).toBe("(unknown)")
    expect(recipientDomain("trailing@")).toBe("(unknown)")
  })
})

describe("failureRateByDomain", () => {
  it("ranks the domain failing most, which is the throttling signal", () => {
    const rows = failureRateByDomain([
      log({ id: 1, contactEmail: "a@gmail.com", status: "sent" }),
      log({ id: 2, contactEmail: "b@gmail.com", status: "failed" }),
      log({ id: 3, contactEmail: "c@gmail.com", status: "failed" }),
      log({ id: 4, contactEmail: "d@gmail.com", status: "sent" }),
      log({ id: 5, contactEmail: "e@gmail.com", status: "sent" }),
      log({ id: 6, contactEmail: "f@outlook.com", status: "sent" }),
      log({ id: 7, contactEmail: "g@outlook.com", status: "sent" }),
      log({ id: 8, contactEmail: "h@outlook.com", status: "sent" }),
      log({ id: 9, contactEmail: "i@outlook.com", status: "sent" }),
      log({ id: 10, contactEmail: "j@outlook.com", status: "sent" }),
    ])

    expect(rows[0]).toMatchObject({ domain: "gmail.com", attempted: 5, failed: 2 })
    expect(rows[0].failureRate).toBeCloseTo(2 / 5)
    expect(rows[0].rateIsMeaningful).toBe(true)
    expect(rows[1]).toMatchObject({ domain: "outlook.com", attempted: 5, failed: 0, failureRate: 0 })
  })

  it("suppresses the rate below a meaningful volume and keeps the raw counts", () => {
    const rows = failureRateByDomain([log({ id: 1, contactEmail: "only@tiny.example", status: "failed" })])
    expect(rows).toHaveLength(1)
    // One of one failed is not 100% failure; it is a single attempt, and a rate would say
    // something the data does not support.
    expect(rows[0]).toMatchObject({ domain: "tiny.example", attempted: 1, failed: 1, rateIsMeaningful: false })
    // The rate is still computed, so the component can choose to show it in a tooltip; what the
    // screen must not do is rank on it.
    expect(rows[0].failureRate).toBe(1)
  })

  it("draws the line exactly at the threshold", () => {
    const failures = (count: number): SendLog[] =>
      Array.from({ length: count }, (_, i) => log({ id: i + 1, contactEmail: `a${i}@edge.example`, status: "failed" }))

    const under = failureRateByDomain(failures(MIN_ATTEMPTS_FOR_RATE - 1))
    const at = failureRateByDomain(failures(MIN_ATTEMPTS_FOR_RATE))
    expect(under[0].rateIsMeaningful).toBe(false)
    expect(at[0].rateIsMeaningful).toBe(true)
  })

  it("keeps a high-volume domain above a tiny one, whatever their rates", () => {
    const rows = failureRateByDomain([
      // One failure of one: rate 100%, no volume, and it must not top the list.
      log({ id: 1, contactEmail: "solo@tiny.example", status: "failed" }),
      // Five attempts, one failure: a real 20% signal.
      log({ id: 2, contactEmail: "a@big.example", status: "failed" }),
      log({ id: 3, contactEmail: "b@big.example", status: "sent" }),
      log({ id: 4, contactEmail: "c@big.example", status: "sent" }),
      log({ id: 5, contactEmail: "d@big.example", status: "sent" }),
      log({ id: 6, contactEmail: "e@big.example", status: "sent" }),
    ])
    expect(rows.map((row) => row.domain)).toEqual(["big.example", "tiny.example"])
  })

  it("ignores rows that have not reached a verdict", () => {
    const rows = failureRateByDomain([
      log({ id: 1, contactEmail: "a@gmail.com", status: "pending" }),
      log({ id: 2, contactEmail: "b@gmail.com", status: "sent" }),
    ])
    expect(rows).toEqual([{ domain: "gmail.com", attempted: 1, failed: 0, failureRate: 0, rateIsMeaningful: false }])
  })
})

describe("chronicFailures", () => {
  it("counts a streak that no delivery interrupted", () => {
    const rows = chronicFailures([
      log({ id: 1, contactEmail: "bad@example.com", status: "failed", error: "first", sentAt: new Date(2026, 0, 1) }),
      log({ id: 2, contactEmail: "bad@example.com", status: "failed", error: "second", sentAt: new Date(2026, 0, 5) }),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      email: "bad@example.com",
      consecutiveFailures: 2,
      totalFailures: 2,
      lastError: "second",
    })
    expect(rows[0].lastAt).toEqual(new Date(2026, 0, 5))
  })

  it("reads fail-then-deliver-then-fail as bad luck, not a chronic address", () => {
    const rows = chronicFailures([
      log({ id: 1, contactEmail: "unlucky@example.com", status: "failed", sentAt: new Date(2026, 0, 1) }),
      log({ id: 2, contactEmail: "unlucky@example.com", status: "sent", sentAt: new Date(2026, 0, 2) }),
      log({ id: 3, contactEmail: "unlucky@example.com", status: "failed", sentAt: new Date(2026, 0, 3) }),
    ])
    expect(rows).toEqual([])
  })

  it("counts only the trailing streak, not every failure the address ever had", () => {
    const rows = chronicFailures([
      log({ id: 1, contactEmail: "mixed@example.com", status: "failed", sentAt: new Date(2026, 0, 1) }),
      log({ id: 2, contactEmail: "mixed@example.com", status: "sent", sentAt: new Date(2026, 0, 2) }),
      log({ id: 3, contactEmail: "mixed@example.com", status: "failed", error: "again", sentAt: new Date(2026, 0, 3) }),
      log({ id: 4, contactEmail: "mixed@example.com", status: "failed", error: "again", sentAt: new Date(2026, 0, 4) }),
    ])
    expect(rows[0]).toMatchObject({ consecutiveFailures: 2, totalFailures: 3 })
  })

  it("orders by the streak, then by how recently it was still falling over", () => {
    const rows = chronicFailures([
      log({ id: 1, contactEmail: "a@example.com", status: "failed", sentAt: new Date(2026, 0, 1) }),
      log({ id: 2, contactEmail: "a@example.com", status: "failed", sentAt: new Date(2026, 0, 2) }),
      log({ id: 3, contactEmail: "b@example.com", status: "failed", sentAt: new Date(2026, 0, 1) }),
      log({ id: 4, contactEmail: "b@example.com", status: "failed", sentAt: new Date(2026, 0, 2) }),
      log({ id: 5, contactEmail: "b@example.com", status: "failed", sentAt: new Date(2026, 0, 3) }),
    ])
    expect(rows.map((row) => row.email)).toEqual(["b@example.com", "a@example.com"])
  })

  it("can raise the threshold and hides a single failure by default", () => {
    expect(
      chronicFailures(
        [
          log({ id: 1, contactEmail: "a@example.com", status: "failed" }),
          log({ id: 2, contactEmail: "a@example.com", status: "failed" }),
        ],
        3,
      ),
    ).toEqual([])
    expect(chronicFailures([log({ id: 1, contactEmail: "once@example.com", status: "failed" })])).toEqual([])
    expect(CHRONIC_FAILURE_THRESHOLD).toBe(2)
  })

  it("treats an empty error message as a blank reason rather than `undefined`", () => {
    const rows = chronicFailures([
      log({ id: 1, contactEmail: "a@example.com", status: "failed" }),
      log({ id: 2, contactEmail: "a@example.com", status: "failed" }),
    ])
    expect(rows[0].lastError).toBe("")
  })

  it("normalizes the address before grouping, so case cannot split a streak", () => {
    const rows = chronicFailures([
      log({ id: 1, contactEmail: "Bad@Example.com", status: "failed" }),
      log({ id: 2, contactEmail: "bad@example.com", status: "failed" }),
    ])
    expect(rows.map((row) => row.email)).toEqual(["bad@example.com"])
  })
})

describe("summarizeSuppressions", () => {
  it("counts by reason, strongest reason first, and lists the newest few", () => {
    const summary = summarizeSuppressions(
      [
        suppressed({ email: "a@example.com", reason: "unsubscribed", createdAt: new Date(2026, 0, 1) }),
        suppressed({ email: "b@example.com", reason: "bounced", createdAt: new Date(2026, 0, 2) }),
        suppressed({ email: "c@example.com", reason: "bounced", createdAt: new Date(2026, 0, 4) }),
        suppressed({ email: "d@example.com", reason: "bounced", createdAt: new Date(2026, 0, 3) }),
      ],
      2,
    )
    expect(summary.total).toBe(4)
    expect(summary.breakdown).toEqual([
      { reason: "bounced", label: "Bounced — the mailbox refused mail", count: 3 },
      { reason: "unsubscribed", label: "Unsubscribed", count: 1 },
    ])
    expect(summary.recent.map((row) => row.email)).toEqual(["c@example.com", "d@example.com"])
  })

  it("is empty rather than undefined for an empty suppression list", () => {
    expect(summarizeSuppressions([])).toEqual({ total: 0, breakdown: [], recent: [] })
  })
})

describe("lastContactAt — derived, never stored", () => {
  it("takes the newest send timestamp", () => {
    const at = lastContactAt([
      log({ id: 1, sentAt: new Date(2026, 0, 1) }),
      log({ id: 2, sentAt: new Date(2026, 2, 9) }),
      log({ id: 3, sentAt: new Date(2025, 11, 31) }),
    ])
    expect(at).toEqual(new Date(2026, 2, 9))
  })

  it("ignores rows from an interrupted run, which have no timestamp", () => {
    expect(lastContactAt([log({ id: 1, sentAt: null }), log({ id: 2, sentAt: new Date(2026, 1, 2) })])).toEqual(
      new Date(2026, 1, 2),
    )
    expect(lastContactAt([log({ id: 1, sentAt: null })])).toBeNull()
    expect(lastContactAt([])).toBeNull()
  })
})

describe("formatPercent", () => {
  it("formats a rate without inventing precision", () => {
    expect(formatPercent(2 / 3)).toBe("66.7%")
    expect(formatPercent(null)).toBe("—")
    expect(formatPercent(1)).toBe("100%")
  })
})

describe("describeLastContact", () => {
  const NOW = new Date(2026, 5, 15, 12, 0, 0)

  it("names never contacted separately from a long time ago", () => {
    expect(describeLastContact(null, NOW)).toBe("never contacted")
  })

  it("uses the words an operator would use", () => {
    expect(describeLastContact(new Date(2026, 5, 15, 9, 0, 0), NOW)).toBe("last contacted today")
    expect(describeLastContact(new Date(2026, 5, 14, 9, 0, 0), NOW)).toBe("last contacted yesterday")
    expect(describeLastContact(new Date(2026, 5, 5, 9, 0, 0), NOW)).toBe("last contacted 10 days ago")
    expect(describeLastContact(new Date(2026, 3, 15, 9, 0, 0), NOW)).toBe("last contacted 2 months ago")
    expect(describeLastContact(new Date(2024, 5, 15, 9, 0, 0), NOW)).toBe("last contacted 2 years ago")
  })

  it("reads a timestamp slightly in the future as today rather than a negative age", () => {
    expect(describeLastContact(new Date(2026, 5, 15, 18, 0, 0), NOW)).toBe("last contacted today")
  })

  it("says nothing on a list row for a contact that was never mailed", () => {
    expect(lastContactMeta(null)).toBeNull()
    expect(lastContactMeta(new Date(2026, 5, 14, 9, 0, 0))).toContain("last contacted")
  })
})
