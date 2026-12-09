import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST as sendBatch } from "@/lib/mail/resend-send-batch"
import { POST as sendSingle } from "@/lib/mail/resend-send"
import { campaignContent, contentWith } from "@/lib/__tests__/email-fixtures"
import type { ImageNode } from "@/lib/email-document"

const IMAGE_NODE: ImageNode = {
  id: "img1",
  type: "image",
  attrs: {
    src: "data:image/png;base64,iVBORw0KGgo=",
    alt: "",
    align: "center",
    filename: "photo.png",
    size: 1200,
  },
}

function campaignBody(overrides: Record<string, unknown> = {}) {
  return {
    from: { name: "Team", email: "news@example.com" },
    replyTo: "",
    subjectTemplate: "Hi {{firstName}}",
    content: campaignContent(),
    signature: "",
    unsubscribeEmail: "unsubscribe@example.com",
    preheader: "",
    postalAddress: "",
    utmEnabled: false,
    campaignName: "News",
    contacts: [{ email: "alice@example.com", firstName: "Alice", lastName: "A", customData: {} }],
    delayMs: 0,
    maxRetries: 2,
    maxConnections: 1,
    ...overrides,
  }
}

function post(handler: typeof sendBatch, body: unknown, token = "re_test") {
  return handler(
    new Request("http://127.0.0.1/api", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
  )
}

async function json(res: Response) {
  return (await res.json()) as Record<string, unknown>
}

describe("Resend batch route", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("refuses a batch that carries attachments instead of letting the provider fail it", async () => {
    const res = await post(sendBatch, campaignBody({ content: contentWith([IMAGE_NODE]) }))
    const body = await json(res)

    expect(res.status).toBe(400)
    expect(body.code).toBe("BATCH_ATTACHMENTS_UNSUPPORTED")
    // The provider must not even be called: every recipient in the batch would fail.
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("maps the positional batch response back onto the recipients", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "id-a" }, { id: "id-b" }] }), { status: 200 }),
    )
    const res = await post(
      sendBatch,
      campaignBody({
        contacts: [
          { email: "alice@example.com", firstName: "Alice", lastName: "A", customData: {} },
          { email: "bob@example.com", firstName: "Bob", lastName: "B", customData: {} },
        ],
      }),
    )
    const body = (await json(res)) as { results: Array<{ email: string; providerMessageId?: string }> }

    expect(body.results).toEqual([
      { email: "alice@example.com", status: "sent", attempts: 1, providerMessageId: "id-a" },
      { email: "bob@example.com", status: "sent", attempts: 1, providerMessageId: "id-b" },
    ])
  })

  it("fails the batch when the response does not line up with the recipients", async () => {
    // A short array used to mark everyone delivered regardless.
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "only-one" }] }), { status: 200 }))
    const res = await post(
      sendBatch,
      campaignBody({
        contacts: [
          { email: "alice@example.com", firstName: "Alice", lastName: "A", customData: {} },
          { email: "bob@example.com", firstName: "Bob", lastName: "B", customData: {} },
        ],
      }),
    )
    const body = (await json(res)) as { results: Array<{ status: string; error?: string }> }

    expect(body.results.every((row) => row.status === "failed")).toBe(true)
    expect(body.results[0].error).toMatch(/mismatched/i)
  })

  it("marks a rate limited request as retryable", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: "Too many requests" }), {
        status: 429,
        headers: { "retry-after": "12" },
      }),
    )
    const body = (await json(await post(sendBatch, campaignBody()))) as {
      retryable: boolean
      retryAfter: string
      results: Array<{ status: string }>
    }

    expect(body.retryable).toBe(true)
    expect(body.retryAfter).toBe("12")
    expect(body.results[0].status).toBe("failed")
  })

  it("rejects a request with no token", async () => {
    const res = await post(sendBatch, campaignBody(), "")
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rejects a legacy blocks payload", async () => {
    const { content: _content, ...legacy } = campaignBody()
    const res = await post(sendBatch, { ...legacy, blocks: [{ id: "b1", type: "text", content: "", props: {} }] })
    // Without `content` the body has nothing to render, so it is refused rather than sent blank.
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("Resend single route", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("sends one email with its attachments", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "msg-1" }), { status: 200 }))
    const res = await post(sendSingle, campaignBody({ content: contentWith([IMAGE_NODE]) }))
    const body = (await json(res)) as { results: Array<{ status: string; providerMessageId?: string }> }

    expect(body.results).toEqual([
      { email: "alice@example.com", status: "sent", attempts: 1, providerMessageId: "msg-1" },
    ])

    const sent = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as {
      html: string
      attachments?: Array<{ filename: string; content: string; content_id?: string }>
    }
    expect(sent.attachments).toHaveLength(1)
    expect(sent.attachments?.[0].filename).toBe("photo.png")
    // One inline image ⇒ one cid part and a body that points at it.
    expect(sent.attachments?.[0].content_id).toBe("img-img1")
    expect(sent.html).toContain('src="cid:img-img1"')
  })

  it("omits the attachments key when the message has none", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "msg-2" }), { status: 200 }))
    await post(sendSingle, campaignBody())
    const sent = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>
    expect("attachments" in sent).toBe(false)
  })

  it("refuses more than one contact", async () => {
    const res = await post(
      sendSingle,
      campaignBody({
        contacts: [
          { email: "a@example.com", firstName: "A", lastName: "", customData: {} },
          { email: "b@example.com", firstName: "B", lastName: "", customData: {} },
        ],
      }),
    )
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("reports a provider rejection as a failed result rather than a success", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ message: "Invalid `to` field" }), { status: 422 }))
    const body = (await json(await post(sendSingle, campaignBody()))) as {
      results: Array<{ status: string; error?: string }>
      retryable: boolean
    }

    expect(body.results[0].status).toBe("failed")
    expect(body.results[0].error).toContain("Invalid")
    expect(body.retryable).toBe(false)
  })

  it("treats a 200 without a message id as a failure", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }))
    const body = (await json(await post(sendSingle, campaignBody()))) as {
      results: Array<{ status: string }>
    }
    expect(body.results[0].status).toBe("failed")
  })
})
