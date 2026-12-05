import { beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/smtp/send-batch/route"

const { sendMailMock, closeMock, createTransportMock } = vi.hoisted(() => {
  const sendMail = vi.fn()
  const close = vi.fn()
  const createTransport = vi.fn(() => ({
    sendMail,
    close,
  }))
  return {
    sendMailMock: sendMail,
    closeMock: close,
    createTransportMock: createTransport,
  }
})

vi.mock("nodemailer", () => ({
  default: {
    createTransport: createTransportMock,
  },
}))

function buildValidBody() {
  return {
    smtp: {
      host: "smtp.example.com",
      port: 587,
      secure: false,
      auth: {
        user: "user",
        pass: "pass",
      },
    },
    from: {
      name: 'Team "News"',
      email: "news@example.com",
    },
    replyTo: "",
    subjectTemplate: "Hi {{firstName}} from {{company}}",
    blocks: [
      {
        id: "b1",
        type: "text",
        content: "<p>Hello {{firstName}} {{lastName}} from {{company}}</p>",
        props: {},
      },
    ],
    signature: "",
    unsubscribeEmail: "unsubscribe@example.com",
    contacts: [
      {
        email: "alice@example.com",
        firstName: "<Alice>",
        lastName: "A&B",
        customData: {
          company: 'Acme "Inc"',
        },
      },
    ],
    delayMs: 0,
    maxRetries: 1,
    maxConnections: 3,
  }
}

function buildRequest(body: unknown) {
  return new Request("http://localhost/api/smtp/send-batch", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  })
}

describe("POST /api/smtp/send-batch", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns 400 for invalid payload", async () => {
    const req = buildRequest({ invalid: true })
    const res = await POST(req)
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.code).toBe("VALIDATION_ERROR")
    expect(typeof data.message).toBe("string")
    expect(Array.isArray(data.details)).toBe(true)
    expect(data.details.length).toBeGreaterThan(0)
    expect(createTransportMock).not.toHaveBeenCalled()
  })

  it("sends batch and replaces merge fields with escaped values", async () => {
    sendMailMock.mockResolvedValue({ accepted: ["alice@example.com"] })
    const req = buildRequest(buildValidBody())
    const res = await POST(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(createTransportMock).toHaveBeenCalledTimes(1)
    expect(sendMailMock).toHaveBeenCalledTimes(1)
    expect(closeMock).toHaveBeenCalledTimes(1)

    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"Team News" <news@example.com>',
        replyTo: "news@example.com",
        to: "alice@example.com",
        subject: "Hi &lt;Alice&gt; from Acme &quot;Inc&quot;",
        html: expect.stringContaining("Hello &lt;Alice&gt; A&amp;B from Acme &quot;Inc&quot;"),
        text: expect.stringContaining("Hello"),
        headers: {
          "List-Unsubscribe": expect.stringContaining("mailto:unsubscribe@example.com"),
        },
      }),
    )
    expect(data.results).toEqual([{ email: "alice@example.com", status: "sent", attempts: 1 }])
  })

  it("forwards CID images and file attachments on send", async () => {
    sendMailMock.mockResolvedValue({ accepted: ["alice@example.com"] })
    const body = buildValidBody()
    body.blocks = [
      {
        id: "hero",
        type: "image",
        content:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        props: { filename: "logo.png" },
      },
      {
        id: "doc",
        type: "attachment",
        content: "data:application/pdf;base64,JVBERi0=",
        props: { filename: "brief.pdf", mimeType: "application/pdf" },
      },
    ]

    const res = await POST(buildRequest(body))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        html: expect.stringContaining('src="cid:img-hero"'),
        attachments: [
          expect.objectContaining({
            filename: "logo.png",
            encoding: "base64",
            contentType: "image/png",
            cid: "img-hero",
          }),
          expect.objectContaining({
            filename: "brief.pdf",
            encoding: "base64",
            contentType: "application/pdf",
          }),
        ],
      }),
    )
  })

  it("retries transient SMTP errors and succeeds on second attempt", async () => {
    const transientError = Object.assign(new Error("SMTP timeout"), { code: "ETIMEDOUT" })
    sendMailMock.mockRejectedValueOnce(transientError).mockResolvedValueOnce({ accepted: ["alice@example.com"] })

    vi.useFakeTimers()
    try {
      const req = buildRequest(buildValidBody())
      const responsePromise = POST(req)
      await vi.runAllTimersAsync()
      const res = await responsePromise
      const data = await res.json()

      expect(res.status).toBe(200)
      expect(data.success).toBe(true)
      expect(sendMailMock).toHaveBeenCalledTimes(2)
      expect(data.results).toEqual([{ email: "alice@example.com", status: "sent", attempts: 2 }])
    } finally {
      vi.useRealTimers()
    }
  })

  it("returns a full errorDetail on permanent SMTP failure", async () => {
    const smtpError = Object.assign(new Error("550 mailbox unavailable"), {
      code: "EENVELOPE",
      response: "550 mailbox unavailable",
      responseCode: 550,
    })
    sendMailMock.mockRejectedValue(smtpError)

    const res = await POST(buildRequest(buildValidBody()))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.results).toHaveLength(1)
    expect(data.results[0].status).toBe("failed")
    expect(data.results[0].error).toContain("550 mailbox unavailable")
    expect(JSON.parse(data.results[0].errorDetail)).toMatchObject({
      message: "550 mailbox unavailable",
      code: "EENVELOPE",
      responseCode: 550,
    })
  })

  it("sends the same preheader, postal address, and static UTM links as the preview renderer", async () => {
    sendMailMock.mockResolvedValue({ accepted: ["alice@example.com"] })
    const body = buildValidBody()
    body.blocks = [
      {
        id: "b1",
        type: "text",
        content: "<p>Hello {{firstName}}</p>",
        props: {},
      },
      {
        id: "go",
        type: "button",
        content: "Open",
        props: { href: "https://example.com/hello" },
      },
    ]
    const req = buildRequest({
      ...body,
      preheader: "Preview {{firstName}}",
      postalAddress: "1 Main St",
      utmEnabled: true,
      campaignName: "Spring Sale",
    })
    const res = await POST(req)
    expect(res.status).toBe(200)

    const html = sendMailMock.mock.calls[0][0].html as string
    expect(html).toContain("display:none")
    expect(html).toContain("Preview &lt;Alice&gt;")
    expect(html).toContain("1 Main St")
    expect(html).toContain("utm_source=bismuth")
    expect(html).toContain("utm_medium=email")
    expect(html).toContain("utm_campaign=spring-sale")
    expect(html).toContain("mailto:unsubscribe@example.com")
    expect(html).not.toMatch(/mailto:[^"]*utm_/)
  })
})

