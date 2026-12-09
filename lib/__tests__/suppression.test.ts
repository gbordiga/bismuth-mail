import { describe, expect, it } from "vitest"
import {
  SUPPRESSION_REASONS,
  isSuppressionReason,
  normalizeSuppressionReason,
  preferredSuppressionReason,
  suppressionRank,
  type SuppressionReason,
} from "@/lib/suppression"

describe("normalizeSuppressionReason", () => {
  it("reads every current reason back unchanged", () => {
    for (const reason of SUPPRESSION_REASONS) {
      expect(normalizeSuppressionReason(reason)).toBe(reason)
      expect(isSuppressionReason(reason)).toBe(true)
    }
  })

  it("reads the old `invalid` label as a bounce", () => {
    // `invalid` named a hard bounce, not a malformed address: the latter never reaches a send.
    expect(normalizeSuppressionReason("invalid")).toBe("bounced")
  })

  it("falls back to the weakest reason for an unknown or missing value", () => {
    expect(normalizeSuppressionReason("nonsense")).toBe("manual")
    expect(normalizeSuppressionReason(undefined)).toBe("manual")
    expect(normalizeSuppressionReason(null)).toBe("manual")
  })
})

describe("preferredSuppressionReason", () => {
  it("ranks unsubscribe above manual above bounce", () => {
    expect(suppressionRank("unsubscribed")).toBeGreaterThan(suppressionRank("manual"))
    expect(suppressionRank("manual")).toBeGreaterThan(suppressionRank("bounced"))
  })

  it("takes the incoming reason when there is nothing recorded yet", () => {
    for (const reason of SUPPRESSION_REASONS) {
      expect(preferredSuppressionReason(null, reason)).toBe(reason)
    }
  })

  it("never downgrades a stronger reason, whatever order the writes arrive in", () => {
    for (const existing of SUPPRESSION_REASONS) {
      for (const incoming of SUPPRESSION_REASONS) {
        const expected: SuppressionReason = suppressionRank(incoming) > suppressionRank(existing) ? incoming : existing
        expect(preferredSuppressionReason(existing, incoming)).toBe(expected)
      }
    }
  })

  it("upgrades a bounce when the address later unsubscribes or is blocked by hand", () => {
    expect(preferredSuppressionReason("bounced", "unsubscribed")).toBe("unsubscribed")
    expect(preferredSuppressionReason("bounced", "manual")).toBe("manual")
    expect(preferredSuppressionReason("manual", "unsubscribed")).toBe("unsubscribed")
  })

  it("keeps an unsubscribe even when a later bounce or block arrives", () => {
    expect(preferredSuppressionReason("unsubscribed", "bounced")).toBe("unsubscribed")
    expect(preferredSuppressionReason("unsubscribed", "manual")).toBe("unsubscribed")
  })
})
