import { beforeEach, describe, expect, it, vi } from "vitest"

const { suppressEmailMock, markCleanedMock } = vi.hoisted(() => ({
  suppressEmailMock: vi.fn(),
  markCleanedMock: vi.fn(),
}))

vi.mock("@/lib/repositories/suppression-repository", () => ({
  suppressEmail: suppressEmailMock,
}))

vi.mock("@/lib/repositories/contact-repository", () => ({
  markContactsCleaned: markCleanedMock,
}))

import { applyDeliveryOutcome } from "@/lib/delivery-log"

describe("applyDeliveryOutcome", () => {
  beforeEach(() => {
    suppressEmailMock.mockReset()
    markCleanedMock.mockReset()
  })

  it("suppresses the address as a bounce and marks the contact cleaned on a permanent rejection", async () => {
    await applyDeliveryOutcome({ email: "Gone@Example.com", status: "failed", permanent: true })

    // The reason is `bounced`, not `invalid`: a 5xx rejection is a mailbox verdict, and
    // `invalid` reads as a malformed address the importer already rejects.
    expect(suppressEmailMock).toHaveBeenCalledWith("Gone@Example.com", "bounced")
    expect(markCleanedMock).toHaveBeenCalledWith("Gone@Example.com")
  })

  it("does nothing for a transient failure, so the next run can try again", async () => {
    await applyDeliveryOutcome({ email: "busy@example.com", status: "failed" })
    expect(suppressEmailMock).not.toHaveBeenCalled()
    expect(markCleanedMock).not.toHaveBeenCalled()
  })

  it("does nothing for a delivered message", async () => {
    await applyDeliveryOutcome({ email: "ok@example.com", status: "sent" })
    expect(suppressEmailMock).not.toHaveBeenCalled()
    expect(markCleanedMock).not.toHaveBeenCalled()
  })

  it("treats an explicit non-permanent rejection as a retryable failure", async () => {
    await applyDeliveryOutcome({ email: "later@example.com", status: "failed", permanent: false })
    expect(suppressEmailMock).not.toHaveBeenCalled()
    expect(markCleanedMock).not.toHaveBeenCalled()
  })

  it("never cleans or suppresses on the strength of a Resend failure", async () => {
    // Structurally impossible for the HTTP channel: it reports a request verdict, and no Resend
    // route ever sets `permanent` in the first place.
    await applyDeliveryOutcome({ email: "gone@example.com", status: "failed", permanent: true, channel: "resend" })
    expect(suppressEmailMock).not.toHaveBeenCalled()
    expect(markCleanedMock).not.toHaveBeenCalled()
  })
})
