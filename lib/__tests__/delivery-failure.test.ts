import { describe, expect, it } from "vitest"
import { classifyDeliveryFailure, readSmtpReplyCode } from "@/lib/api/smtp-response"

function smtpError(message: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), extra)
}

describe("readSmtpReplyCode", () => {
  it("reads numeric reply codes", () => {
    expect(readSmtpReplyCode(smtpError("Mailbox unavailable", { responseCode: 550 }))).toBe(550)
    expect(readSmtpReplyCode(smtpError("Try later", { statusCode: 450 }))).toBe(450)
  })

  it("reads a three-digit code stored as a string", () => {
    expect(readSmtpReplyCode(smtpError("rejected", { code: "554" }))).toBe(554)
  })

  it("ignores non-numeric codes such as EENVELOPE", () => {
    expect(readSmtpReplyCode(smtpError("rejected", { code: "EENVELOPE" }))).toBeNull()
  })

  it("returns null for values that are not errors", () => {
    expect(readSmtpReplyCode(null)).toBeNull()
    expect(readSmtpReplyCode("550")).toBeNull()
  })
})

describe("classifyDeliveryFailure", () => {
  it("treats a 5xx reply as permanent, even under EENVELOPE", () => {
    const error = smtpError("550 5.1.1 The email account does not exist", {
      code: "EENVELOPE",
      responseCode: 550,
    })
    expect(classifyDeliveryFailure(error)).toMatchObject({ kind: "permanent", smtpCode: 550 })
  })

  it("does not retry a hard bounce just because nodemailer used EENVELOPE", () => {
    const error = smtpError("Recipient address rejected: User unknown", {
      code: "EENVELOPE",
      responseCode: 550,
    })
    expect(classifyDeliveryFailure(error).kind).toBe("permanent")
  })

  it("treats a 4xx reply as transient", () => {
    const error = smtpError("450 4.2.0 Mailbox busy", { code: "EENVELOPE", responseCode: 450 })
    expect(classifyDeliveryFailure(error)).toMatchObject({ kind: "transient", smtpCode: 450 })
  })

  it("reads the reply code out of the message when the field is missing", () => {
    expect(classifyDeliveryFailure(smtpError("554 5.7.1 Message rejected")).kind).toBe("permanent")
    expect(classifyDeliveryFailure(smtpError("421 4.7.0 Try again later")).kind).toBe("transient")
  })

  it("treats network failures as transient", () => {
    for (const message of [
      "connect ECONNREFUSED 127.0.0.1:2525",
      "Connection timeout",
      "socket hang up",
      "read ECONNRESET",
    ]) {
      expect(classifyDeliveryFailure(smtpError(message)).kind).toBe("transient")
    }
  })

  it("stays unknown when EENVELOPE carries no reply code and no network symptom", () => {
    // Retrying an unclassified failure would hide a recipient that may never accept mail,
    // but suppressing it would drop a reachable address. Neither is safe, so it is unknown.
    expect(classifyDeliveryFailure(smtpError("Mail rejected", { code: "EENVELOPE" })).kind).toBe("unknown")
  })

  it("never returns a kind that would suppress a transient failure", () => {
    const transient = classifyDeliveryFailure(smtpError("421 try later", { responseCode: 421 }))
    expect(transient.kind).not.toBe("permanent")
  })
})
