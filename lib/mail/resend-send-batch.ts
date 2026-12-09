import { collectDocumentAttachments } from "@/lib/attachments"
import { toStoredContent } from "@/lib/email-document"
import { htmlToPlainText } from "@/lib/html-text"
import { replaceMergeFields } from "@/lib/merge-fields"
import { buildUnsubscribeMailto, renderCampaignHtml } from "@/lib/preview"
import { resendSendPayloadSchema } from "@/lib/validations"
import { serializeUnknownError } from "@/lib/send-error"

export const maxDuration = 60

const BATCH_LIMIT = 100

interface BatchResult {
  email: string
  status: "sent" | "failed"
  attempts: number
  error?: string
  errorDetail?: string
  providerMessageId?: string
}

function failAll(contacts: { email: string }[], error: string, errorDetail: string): BatchResult[] {
  return contacts.map((contact) => ({
    email: contact.email,
    status: "failed",
    attempts: 1,
    error,
    errorDetail,
  }))
}

export async function POST(req: Request) {
  // A bare "Bearer" with nothing after it must not be treated as a token.
  const token =
    req.headers
      .get("authorization")
      ?.replace(/^Bearer\s*/i, "")
      .trim() ?? ""
  if (!token) return Response.json({ error: "Resend is not connected" }, { status: 401 })

  const body = await req.json().catch(() => null)
  const parsed = resendSendPayloadSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: "Invalid send payload", details: parsed.error.issues }, { status: 400 })
  }
  const data = parsed.data
  if (data.contacts.length > BATCH_LIMIT) {
    return Response.json({ error: `Resend accepts at most ${BATCH_LIMIT} emails per request` }, { status: 400 })
  }

  const from = `"${data.from.name.replace(/["\\\r\n]/g, "")}" <${data.from.email}>`
  const content = toStoredContent(data.content)
  const attachments = collectDocumentAttachments(content).map((item) => ({
    filename: item.filename,
    content: item.content,
    content_type: item.contentType,
    ...(item.cid ? { content_id: item.cid } : {}),
  }))

  // Resend's batch endpoint rejects every email that carries an attachment, and inline CID
  // images count as attachments. Answer with a code the sender can act on instead of
  // letting the provider fail the whole batch per recipient.
  if (attachments.length > 0) {
    return Response.json(
      {
        error: "Resend cannot batch emails with attachments",
        code: "BATCH_ATTACHMENTS_UNSUPPORTED",
        retryable: false,
      },
      { status: 400 },
    )
  }

  const payload = data.contacts.map((contact) => {
    const mailtoHref = buildUnsubscribeMailto(data.unsubscribeEmail, contact.email)
    const html = renderCampaignHtml({
      content,
      signature: data.signature,
      unsubscribeHref: mailtoHref,
      contact,
      preheader: data.preheader,
      postalAddress: data.postalAddress,
      utmEnabled: data.utmEnabled,
      campaignName: data.campaignName,
      preview: false,
      templateMode: data.templateMode,
      templateHtml: data.templateHtml,
    })
    return {
      from,
      to: [contact.email],
      subject: replaceMergeFields(data.subjectTemplate, contact),
      html,
      text: htmlToPlainText(html),
      reply_to: data.replyTo || data.from.email,
      headers: { "List-Unsubscribe": `<${mailtoHref}>` },
    }
  })

  try {
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    })
    const json = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>
      message?: string
      error?: string
      name?: string
    }

    if (!res.ok) {
      const message = json.message || json.error || json.name || `Resend returned ${res.status}`
      return Response.json({
        retryable: res.status === 429 || res.status >= 500,
        retryAfter: res.headers.get("retry-after"),
        results: failAll(data.contacts, String(message), serializeUnknownError(json)),
      })
    }

    // The batch response is positional against the payload: one id per accepted email.
    const ids = Array.isArray(json.data) ? json.data : []
    if (ids.length !== data.contacts.length) {
      const detail = serializeUnknownError({
        expected: data.contacts.length,
        received: ids.length,
        body: json,
      })
      return Response.json({
        results: failAll(data.contacts, "Resend returned a mismatched batch response", detail),
      })
    }

    const results: BatchResult[] = data.contacts.map((contact, index) => ({
      email: contact.email,
      status: "sent",
      attempts: 1,
      providerMessageId: ids[index]?.id,
    }))
    return Response.json({ results })
  } catch (error) {
    return Response.json({
      retryable: true,
      results: failAll(
        data.contacts,
        error instanceof Error ? error.message : "Resend request failed",
        serializeUnknownError(error),
      ),
    })
  }
}
