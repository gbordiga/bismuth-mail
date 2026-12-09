import { describe, expect, it } from "vitest"
import {
  RESEND_LEGACY_HOST,
  capabilitiesFor,
  inferDeliveryKind,
  planBatchRoute,
  reportsMailboxVerdict,
} from "@/lib/delivery-channel"

describe("inferDeliveryKind", () => {
  it("honours an explicit kind", () => {
    expect(inferDeliveryKind({ kind: "resend", host: "smtp.example.com" })).toBe("resend")
    expect(inferDeliveryKind({ kind: "smtp", host: RESEND_LEGACY_HOST })).toBe("smtp")
  })

  it("falls back to the legacy host for rows written before kind existed", () => {
    expect(inferDeliveryKind({ host: RESEND_LEGACY_HOST })).toBe("resend")
    expect(inferDeliveryKind({ host: "smtp.example.com" })).toBe("smtp")
  })

  it("treats an empty or malformed row as SMTP", () => {
    expect(inferDeliveryKind({})).toBe("smtp")
    expect(inferDeliveryKind({ kind: "carrier-pigeon", host: "example.com" })).toBe("smtp")
  })
})

describe("capabilitiesFor", () => {
  it("lets SMTP carry attachments inside a batch", () => {
    expect(capabilitiesFor("smtp").batchAttachments).toBe(true)
    expect(capabilitiesFor("smtp").tunableRate).toBe(true)
  })

  it("marks Resend as unable to batch attachments", () => {
    const caps = capabilitiesFor("resend")
    expect(caps.batch).toBe(true)
    expect(caps.batchAttachments).toBe(false)
    expect(caps.attachments).toBe(true)
    expect(caps.tunableRate).toBe(false)
  })

  it("only lets SMTP report a verdict about the mailbox", () => {
    // A 5xx rejection is a fact about an address only when the channel spoke to the receiving
    // server. Resend reports mailbox verdicts by webhook, and this app records no webhook.
    expect(reportsMailboxVerdict("smtp")).toBe(true)
    expect(reportsMailboxVerdict("resend")).toBe(false)
    expect(capabilitiesFor("smtp").mailboxVerdict).toBe(true)
    expect(capabilitiesFor("resend").mailboxVerdict).toBe(false)
  })
})

describe("planBatchRoute", () => {
  it("keeps attachment-free campaigns on the batch path for both channels", () => {
    expect(planBatchRoute("smtp", 0)).toBe("batch")
    expect(planBatchRoute("resend", 0)).toBe("batch")
  })

  it("keeps SMTP batches when attachments are present", () => {
    expect(planBatchRoute("smtp", 3)).toBe("batch")
  })

  it("downgrades Resend campaigns with any attachment to single sends", () => {
    // This is the regression guard: Resend rejects every email in a batch that carries an
    // attachment, and inline CID images count as attachments.
    expect(planBatchRoute("resend", 1)).toBe("single")
    expect(planBatchRoute("resend", 12)).toBe("single")
  })

  it("never asks a channel to attach files it cannot carry", () => {
    for (const kind of ["smtp", "resend"] as const) {
      if (!capabilitiesFor(kind).attachments) {
        expect(planBatchRoute(kind, 1)).toBe("batch")
      }
    }
  })
})
