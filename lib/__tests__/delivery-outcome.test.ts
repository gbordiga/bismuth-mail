import { describe, expect, it } from "vitest"
import { deliveryFollowUp } from "@/lib/delivery-outcome"

describe("deliveryFollowUp", () => {
  it("cleans and suppresses on a permanent SMTP rejection", () => {
    expect(deliveryFollowUp({ email: "gone@example.com", status: "failed", permanent: true })).toEqual({
      suppress: true,
      contactStatus: "cleaned",
    })
    expect(deliveryFollowUp({ email: "gone@example.com", status: "failed", permanent: true, channel: "smtp" })).toEqual(
      { suppress: true, contactStatus: "cleaned" },
    )
  })

  it("cannot act on a permanent flag from a channel that reports no mailbox verdict", () => {
    // Resend answers a request, not a mailbox. Honouring this flag would clean and suppress an
    // address on the strength of a fact nobody observed.
    expect(
      deliveryFollowUp({ email: "gone@example.com", status: "failed", permanent: true, channel: "resend" }),
    ).toEqual({ suppress: false, contactStatus: null })
  })

  it("changes nothing for a transient, unknown or delivered result", () => {
    expect(deliveryFollowUp({ email: "a@example.com", status: "failed" })).toEqual({
      suppress: false,
      contactStatus: null,
    })
    expect(deliveryFollowUp({ email: "a@example.com", status: "failed", permanent: false })).toEqual({
      suppress: false,
      contactStatus: null,
    })
    expect(deliveryFollowUp({ email: "a@example.com", status: "sent" })).toEqual({
      suppress: false,
      contactStatus: null,
    })
  })
})
