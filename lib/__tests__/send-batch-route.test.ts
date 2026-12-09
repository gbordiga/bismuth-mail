import { beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/lib/mail/smtp-send-batch"
import { campaignContent, contentWith } from "@/lib/__tests__/email-fixtures"
import type { EmailNode } from "@/lib/email-document"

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

function imageNode(id: string): EmailNode {
  return {
    id,
    type: "image",
    attrs: {
      src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      alt: "",
      align: "center",
      filename: "logo.png",
    },
  }
}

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
    content: contentWith([
      {
        id: "b1",
        type: "text",
        attrs: {},
        content: [{ type: "text", text: "Hello {{firstName}} {{lastName}} from {{company}}" }],
      },
    ]),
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
    body.content = contentWith([imageNode("hero")], [
      {
        id: "doc",
        filename: "brief.pdf",
        mimeType: "application/pdf",
        size: 8,
        dataUrl: "data:application/pdf;base64,JVBERi0=",
      },
    ])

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

  it("does not retry a hard bounce and flags it as permanent", async () => {
    const hardBounce = Object.assign(new Error("550 5.1.1 The email account does not exist"), {
      code: "EENVELOPE",
      responseCode: 550,
    })
    sendMailMock.mockRejectedValue(hardBounce)

    const res = await POST(buildRequest(buildValidBody()))
    const data = await res.json()

    // A 5xx rejection will fail identically every time; retrying burns connections and hides
    // an address that should be suppressed.
    expect(sendMailMock).toHaveBeenCalledTimes(1)
    expect(data.results[0]).toMatchObject({ status: "failed", attempts: 1, permanent: true })
  })

  it("still retries a 4xx rejection", async () => {
    const softBounce = Object.assign(new Error("450 4.2.0 Mailbox busy"), {
      code: "EENVELOPE",
      responseCode: 450,
    })
    sendMailMock.mockRejectedValueOnce(softBounce).mockResolvedValueOnce({ accepted: ["alice@example.com"] })

    vi.useFakeTimers()
    try {
      const responsePromise = POST(buildRequest(buildValidBody()))
      await vi.runAllTimersAsync()
      const data = await (await responsePromise).json()

      expect(sendMailMock).toHaveBeenCalledTimes(2)
      expect(data.results[0]).toMatchObject({ status: "sent", attempts: 2 })
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not flag a transient failure as permanent", async () => {
    const transient = Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" })
    sendMailMock.mockRejectedValue(transient)

    vi.useFakeTimers()
    try {
      const responsePromise = POST(buildRequest(buildValidBody()))
      await vi.runAllTimersAsync()
      const data = await (await responsePromise).json()

      expect(data.results[0].permanent).toBeUndefined()
      expect(sendMailMock.mock.calls.length).toBeGreaterThan(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("sends the same preheader, postal address, and static UTM links as the preview renderer", async () => {
    sendMailMock.mockResolvedValue({ accepted: ["alice@example.com"] })
    const body = buildValidBody()
    body.content = contentWith([
      {
        id: "b1",
        type: "text",
        attrs: {},
        content: [{ type: "text", text: "Hello {{firstName}}" }],
      },
      {
        id: "go",
        type: "button",
        attrs: {
          text: "Open",
          href: "https://example.com/hello",
          bgColor: "#3b82f6",
          textColor: "#ffffff",
          radius: 6,
          paddingX: 28,
          paddingY: 12,
          align: "center",
          fontSize: 14,
          fontWeight: 600,
        },
      },
    ])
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

  it("sends a full HTML document as written, without the document wrapper", async () => {
    sendMailMock.mockResolvedValue({ accepted: ["alice@example.com"] })
    const body = buildValidBody()
    const templateHtml = `<!DOCTYPE html><html><head><title>{{campaign_name}}</title></head><body><table width="700"><tr><td>Client layout for {{firstName}}</td></tr></table><a href="{{unsubscribe_url}}">Leave</a></body></html>`

    const res = await POST(
      buildRequest({
        ...body,
        content: contentWith([]),
        templateMode: "html",
        templateHtml,
        postalAddress: "1 Main St",
      }),
    )
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    const html = sendMailMock.mock.calls[0][0].html as string
    expect(html).toContain('width="700"')
    expect(html).toContain("Client layout for &lt;Alice&gt;")
    expect(html).toContain('href="mailto:unsubscribe@example.com')
    // The document renderer's wrapper and footer must not be added to an operator's document.
    expect(html).not.toContain("email-wrapper")
    expect(html).not.toContain("click here to send an unsubscribe request")
  })

  it("refuses an HTML campaign that carries nothing to render", async () => {
    const body = buildValidBody()
    const res = await POST(
      buildRequest({ ...body, content: contentWith([]), templateMode: "html", templateHtml: "  " }),
    )
    expect(res.status).toBe(400)
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  it("refuses a document campaign with an empty document", async () => {
    const body = buildValidBody()
    const res = await POST(buildRequest({ ...body, content: contentWith([]) }))
    expect(res.status).toBe(400)
    expect(sendMailMock).not.toHaveBeenCalled()
    expect(campaignContent().document.content.length).toBeGreaterThan(0)
  })
})
