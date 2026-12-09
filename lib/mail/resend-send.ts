import { collectDocumentAttachments } from "@/lib/attachments"
import { toStoredContent } from "@/lib/email-document"
import { htmlToPlainText } from "@/lib/html-text"
import { replaceMergeFields } from "@/lib/merge-fields"
import { buildUnsubscribeMailto, renderCampaignHtml } from "@/lib/preview"
import { resendSendPayloadSchema } from "@/lib/validations"
import { serializeUnknownError } from "@/lib/send-error"

export const maxDuration = 60

/**
 * One email per request, with the same payload shape as the batch route so the renderer
 * never has to render campaign HTML itself. Resend refuses attachments on its batch
 * endpoint, so this is how campaigns that carry files are delivered.
 */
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
  if (data.contacts.length !== 1) {
    return Response.json({ error: "This endpoint sends exactly one email" }, { status: 400 })
  }

  const contact = data.contacts[0]
  const from = `"${data.from.name.replace(/["\\\r\n]/g, "")}" <${data.from.email}>`
  const content = toStoredContent(data.content)
  const attachments = collectDocumentAttachments(content).map((item) => ({
    filename: item.filename,
    content: item.content,
    content_type: item.contentType,
    ...(item.cid ? { content_id: item.cid } : {}),
  }))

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

  const payload = {
    from,
    to: [contact.email],
    subject: replaceMergeFields(data.subjectTemplate, contact),
    html,
    text: htmlToPlainText(html),
    reply_to: data.replyTo || data.from.email,
    headers: { "List-Unsubscribe": `<${mailtoHref}>` },
    ...(attachments.length > 0 ? { attachments } : {}),
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    })
    const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string }

    if (!res.ok || !json.id) {
      return Response.json({
        retryable: res.status === 429 || res.status >= 500,
        retryAfter: res.headers.get("retry-after"),
        results: [
          {
            email: contact.email,
            status: "failed",
            attempts: 1,
            error: json.message || json.name || `Resend returned ${res.status}`,
            errorDetail: serializeUnknownError(json),
          },
        ],
      })
    }

    return Response.json({
      results: [{ email: contact.email, status: "sent", attempts: 1, providerMessageId: json.id }],
    })
  } catch (error) {
    return Response.json({
      retryable: true,
      results: [
        {
          email: contact.email,
          status: "failed",
          attempts: 1,
          error: error instanceof Error ? error.message : "Resend request failed",
          errorDetail: serializeUnknownError(error),
        },
      ],
    })
  }
}
