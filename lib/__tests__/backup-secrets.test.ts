import { describe, expect, it } from "vitest"
import { prepareRestorePayload, redactConfigSecrets } from "@/lib/backup"

function backupPayload() {
  return {
    smtpConfigs: [],
    senders: [],
    emailLists: [],
    contacts: [],
    newsletters: [],
    sendLogs: [],
    suppressedEmails: [],
    contactTags: [],
    segments: [],
    templates: [],
  }
}

describe("redactConfigSecrets", () => {
  it("drops an SMTP password", () => {
    const row = { name: "Production", host: "smtp.example.com", username: "user", password: "hunter2" }
    expect(redactConfigSecrets(row).password).toBe("")
  })

  it("drops a pasted Resend API key, which is stored in the same field", () => {
    const row = { kind: "resend", name: "Resend", host: "smtp.resend.com", password: "re_live_abc123" }
    expect(redactConfigSecrets(row).password).toBe("")
  })

  it("keeps everything the restore needs", () => {
    const row = {
      id: 3,
      kind: "smtp",
      name: "Production",
      host: "smtp.example.com",
      port: 587,
      secure: false,
      username: "user",
      password: "hunter2",
      delayMs: 200,
      maxConnections: 5,
    }
    expect(redactConfigSecrets(row)).toEqual({ ...row, password: "" })
  })

  it("does not mutate the row it was given", () => {
    const row = { name: "Production", password: "hunter2" }
    redactConfigSecrets(row)
    expect(row.password).toBe("hunter2")
  })

  it("leaves a Resend row usable, since its token lives in the keychain", () => {
    const redacted = redactConfigSecrets({ kind: "resend", name: "Resend", password: "re_live_abc" })
    expect(redacted.kind).toBe("resend")
    expect(redacted.password).toBe("")
  })
})

describe("restoring a backup that had its secrets stripped", () => {
  it("brings connections back with an empty password and a channel kind", () => {
    const payload = prepareRestorePayload({
      ...backupPayload(),
      smtpConfigs: [
        { createdAt: "2026-08-01T00:00:00.000Z", name: "Legacy Resend", host: "smtp.resend.com", password: "" },
        { createdAt: "2026-08-01T00:00:00.000Z", name: "Plain SMTP", host: "smtp.example.com" },
      ],
    })

    expect(payload.smtpConfigs[0]).toMatchObject({ kind: "resend", password: "" })
    expect(payload.smtpConfigs[1]).toMatchObject({ kind: "smtp", password: "" })
  })

  it("respects an explicit kind even when the host looks like the legacy Resend one", () => {
    const payload = prepareRestorePayload({
      ...backupPayload(),
      smtpConfigs: [{ kind: "smtp", host: "smtp.resend.com", password: "x" }],
    })
    expect(payload.smtpConfigs[0]).toMatchObject({ kind: "smtp" })
  })
})
