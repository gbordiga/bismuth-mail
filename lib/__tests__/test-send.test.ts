import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SmtpConfig } from "@/lib/db"
import { sendTestEmail, testSubject } from "@/lib/test-send"
import { campaignContent, contentWith, fileAttachment, textNode } from "@/lib/__tests__/email-fixtures"

const { desktopFetchMock } = vi.hoisted(() => ({ desktopFetchMock: vi.fn() }))

vi.mock("@/lib/desktop", () => ({
  desktopFetch: desktopFetchMock,
  desktopBridge: vi.fn(),
}))

const smtpConfig: SmtpConfig = {
  kind: "smtp",
  name: "Production",
  host: "smtp.example.com",
  port: 587,
  secure: false,
  username: "user",
  password: "pass",
  delayMs: 0,
  maxConnections: 5,
  createdAt: new Date(),
}

const resendConfig: SmtpConfig = { ...smtpConfig, kind: "resend", host: "smtp.resend.com", username: "resend" }

function input(overrides: Partial<Parameters<typeof sendTestEmail>[0]> = {}) {
  const base: Parameters<typeof sendTestEmail>[0] = {
    config: smtpConfig,
    from: { name: "Team", email: "news@example.com" },
    replyTo: "",
    to: "Me@Example.com",
    subject: "Spring sale",
    content: campaignContent(),
    signature: "",
    unsubscribeEmail: "unsubscribe@example.com",
    preheader: "",
    postalAddress: "",
    utmEnabled: false,
    campaignName: "Spring",
    contact: { email: "me@example.com", firstName: "Test", lastName: "Recipient", customData: {} },
  }
  return { ...base, ...overrides }
}

describe("testSubject", () => {
  it("marks the message as a test", () => {
    expect(testSubject("Spring sale")).toBe("[TEST] Spring sale")
  })

  it("does not produce a stray prefix for an empty subject", () => {
    expect(testSubject("   ")).toBe("[TEST]")
  })
})

describe("sendTestEmail", () => {
  beforeEach(() => {
    desktopFetchMock.mockReset()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("sends one SMTP message to the chosen address, with the test subject", async () => {
    desktopFetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))

    const result = await sendTestEmail(input())

    expect(result.ok).toBe(true)
    const body = JSON.parse(String((desktopFetchMock.mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>
    expect(body.to).toBe("me@example.com")
    expect(body.subject).toBe("[TEST] Spring sale")
    expect((body.from as { email: string }).email).toBe("news@example.com")
  })

  it("never returns a delivery log entry, so a test cannot mark a contact as sent", async () => {
    desktopFetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))
    const result = await sendTestEmail(input())
    // The contract is deliberately narrower than a campaign send: ok/message only.
    expect(Object.keys(result).sort()).toEqual(["message", "ok"])
  })

  it("refuses an attachment the provider would reject, without calling the provider", async () => {
    const blocked = fileAttachment({ id: "f1", filename: "tool.exe", size: 3, dataUrl: "data:application/pdf;base64,AAAA" })
    const result = await sendTestEmail(input({ content: contentWith([textNode("t", "Hi")], [blocked]) }))

    expect(result.ok).toBe(false)
    expect(result.message).toContain("tool.exe")
    expect(desktopFetchMock).not.toHaveBeenCalled()
  })

  it("uses the Resend single route when the connection is Resend", async () => {
    desktopFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ results: [{ email: "me@example.com", status: "sent" }] }), { status: 200 }),
    )
    const result = await sendTestEmail(input({ config: resendConfig, token: "re_test" }))

    expect(result.ok).toBe(true)
    expect(desktopFetchMock.mock.calls[0][0]).toBe("/api/resend/send")
    const headers = (desktopFetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    expect(headers.Authorization).toBe("Bearer re_test")
  })

  it("sends the authored content where the route expects it", async () => {
    desktopFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ results: [{ email: "me@example.com", status: "sent" }] }), { status: 200 }),
    )
    await sendTestEmail(input({ config: resendConfig, token: "re_test" }))

    const body = JSON.parse(String((desktopFetchMock.mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>
    expect(body.blocks).toBeUndefined()
    expect((body.content as { document: { type: string } }).document.type).toBe("doc")
  })

  it("reports a provider rejection instead of claiming success", async () => {
    desktopFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ results: [{ status: "failed", error: "Domain not verified" }] }), { status: 200 }),
    )
    const result = await sendTestEmail(input({ config: resendConfig, token: "re_test" }))

    expect(result.ok).toBe(false)
    expect(result.message).toContain("Domain not verified")
  })

  it("needs a token for a Resend test", async () => {
    const result = await sendTestEmail(input({ config: resendConfig, token: "" }))
    expect(result.ok).toBe(false)
    expect(desktopFetchMock).not.toHaveBeenCalled()
  })

  it("surfaces an SMTP failure message", async () => {
    desktopFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: "535 Authentication failed" }), { status: 400 }),
    )
    const result = await sendTestEmail(input())
    expect(result.ok).toBe(false)
    expect(result.message).toContain("535")
  })

  it("sends the full HTML template, not the document wrapper, for an HTML campaign", async () => {
    desktopFetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))

    const result = await sendTestEmail(
      input({
        content: contentWith([]),
        templateMode: "html",
        templateHtml: `<html><body><table width="700"><tr><td>Own layout</td></tr></table><a href="{{unsubscribe_url}}">Leave</a></body></html>`,
      }),
    )

    expect(result.ok).toBe(true)
    const body = JSON.parse(String((desktopFetchMock.mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>
    expect(body.html).toContain("Own layout")
    expect(body.html).toContain('width="700"')
    expect(body.html).not.toContain("email-wrapper")
  })

  it("forwards inline images as cid parts on the SMTP route", async () => {
    desktopFetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))
    const content = contentWith([
      {
        id: "hero",
        type: "image",
        attrs: {
          src: "data:image/png;base64,iVBORw0KGgo=",
          alt: "",
          align: "center",
          filename: "logo.png",
        },
      },
    ])
    await sendTestEmail(input({ content }))

    const body = JSON.parse(String((desktopFetchMock.mock.calls[0][1] as RequestInit).body)) as {
      html: string
      attachments: Array<{ cid?: string }>
    }
    expect(body.html).toContain('src="cid:img-hero"')
    expect(body.attachments).toEqual([expect.objectContaining({ cid: "img-hero" })])
  })
})
