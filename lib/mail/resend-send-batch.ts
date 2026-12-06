import { collectMailAttachments } from "@/lib/attachments"
import type { EditorBlock } from "@/lib/email-builder"
import { htmlToPlainText } from "@/lib/html-text"
import { replaceMergeFields } from "@/lib/merge-fields"
import { buildUnsubscribeMailto, renderCampaignHtml } from "@/lib/preview"
import { smtpSendBatchSchema } from "@/lib/validations"
import { serializeUnknownError } from "@/lib/send-error"

export const maxDuration = 60

const BATCH_LIMIT = 100

export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""
  if (!token) return Response.json({ error: "Resend is not connected" }, { status: 401 })

  const body = await req.json().catch(() => null)
  const parsed = smtpSendBatchSchema.omit({ smtp: true }).safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: "Invalid send payload" }, { status: 400 })
  }
  const data = parsed.data
  if (data.contacts.length > BATCH_LIMIT) {
    return Response.json({ error: `Resend accepts at most ${BATCH_LIMIT} emails per request` }, { status: 400 })
  }

  const from = `"${data.from.name.replace(/["\\\r\n]/g, "")}" <${data.from.email}>`
  const attachments = collectMailAttachments(data.blocks as EditorBlock[]).map((item) => ({
    filename: item.filename,
    content: item.content,
    content_type: item.contentType,
    ...(item.cid ? { content_id: item.cid } : {}),
  }))

  const payload = data.contacts.map((contact) => {
    const mailtoHref = buildUnsubscribeMailto(data.unsubscribeEmail, contact.email)
    const html = renderCampaignHtml({
      blocks: data.blocks as EditorBlock[],
      signature: data.signature,
      unsubscribeHref: mailtoHref,
      contact,
      preheader: data.preheader,
      postalAddress: data.postalAddress,
      utmEnabled: data.utmEnabled,
      campaignName: data.campaignName,
      preview: false,
    })
    return {
      from,
      to: [contact.email],
      subject: replaceMergeFields(data.subjectTemplate, contact),
      html,
      text: htmlToPlainText(html),
      reply_to: data.replyTo || data.from.email,
      headers: { "List-Unsubscribe": `<${mailtoHref}>` },
      ...(attachments.length > 0 ? { attachments } : {}),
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
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      const message = json.message || json.error || `Resend returned ${res.status}`
      const detail = serializeUnknownError(json)
      return Response.json({
        results: data.contacts.map((contact) => ({
          email: contact.email,
          status: "failed",
          attempts: 1,
          error: String(message),
          errorDetail: detail,
        })),
      })
    }
    return Response.json({
      results: data.contacts.map((contact) => ({
        email: contact.email,
        status: "sent",
        attempts: 1,
      })),
    })
  } catch (error) {
    const detail = serializeUnknownError(error)
    return Response.json({
      results: data.contacts.map((contact) => ({
        email: contact.email,
        status: "failed",
        attempts: 1,
        error: error instanceof Error ? error.message : "Resend request failed",
        errorDetail: detail,
      })),
    })
  }
}
