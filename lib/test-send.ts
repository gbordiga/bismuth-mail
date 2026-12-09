import { collectDocumentAttachments, measureAttachmentBudget, attachmentProblems } from "@/lib/attachments"
import { type DeliveryKind, inferDeliveryKind } from "@/lib/delivery-channel"
import { desktopFetch } from "@/lib/desktop"
import { toStoredContent, type StoredContent } from "@/lib/email-document"
import { normalizeEmail } from "@/lib/email"
import type { MergeContact } from "@/lib/merge-fields"
import { buildUnsubscribeMailto, renderCampaignHtml } from "@/lib/preview"
import type { SmtpConfig } from "@/lib/db"

export interface TestSendInput {
  config: SmtpConfig
  /** Resend access token, when the channel needs one. */
  token?: string
  from: { name: string; email: string }
  replyTo: string
  to: string
  subject: string
  content: StoredContent
  /** `html` renders `templateHtml` as a whole document instead of the authored content. */
  templateMode?: "document" | "html"
  templateHtml?: string
  signature: string
  unsubscribeEmail: string
  preheader: string
  postalAddress: string
  utmEnabled: boolean
  campaignName: string
  contact: MergeContact
}

export interface TestSendResult {
  ok: boolean
  message: string
}

export function testSubject(subject: string): string {
  return `[TEST] ${subject}`.trim()
}

/**
 * A test send must never be logged: it is not a delivery to the audience, and recording it
 * would mark the real contact as already sent.
 */
export async function sendTestEmail(input: TestSendInput): Promise<TestSendResult> {
  const to = normalizeEmail(input.to)
  const kind: DeliveryKind = inferDeliveryKind(input.config)
  const unsubHref = buildUnsubscribeMailto(input.unsubscribeEmail, to)
  const contact: MergeContact = { ...input.contact, email: to }
  const content = toStoredContent(input.content)

  const html = renderCampaignHtml({
    content,
    signature: input.signature,
    unsubscribeHref: unsubHref,
    contact,
    preheader: input.preheader,
    postalAddress: input.postalAddress,
    utmEnabled: input.utmEnabled,
    campaignName: input.campaignName,
    preview: false,
    templateMode: input.templateMode,
    templateHtml: input.templateHtml,
  })

  // The same limits that would reject the real send; failing here is far cheaper. In `html`
  // mode the body is the operator's whole document and nothing travels with it.
  const budgetContent: StoredContent =
    input.templateMode === "html" ? toStoredContent({ document: { type: "doc", content: [] }, attachments: [] }) : content
  const budget = measureAttachmentBudget(budgetContent, html)
  const problems = attachmentProblems(budget)
  if (problems.length > 0) {
    return { ok: false, message: problems.map((problem) => problem.message).join(" ") }
  }

  if (kind === "resend") {
    if (!input.token) return { ok: false, message: "Connect Resend or paste an API key first" }
    const res = await desktopFetch("/api/resend/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${input.token}` },
      body: JSON.stringify({
        from: input.from,
        replyTo: input.replyTo,
        subjectTemplate: testSubject(input.subject),
        content,
        templateMode: input.templateMode,
        templateHtml: input.templateHtml,
        signature: input.signature,
        unsubscribeEmail: input.unsubscribeEmail,
        preheader: input.preheader,
        postalAddress: input.postalAddress,
        utmEnabled: input.utmEnabled,
        campaignName: input.campaignName,
        contacts: [{ email: to, firstName: contact.firstName, lastName: contact.lastName, customData: contact.customData ?? {} }],
        delayMs: 0,
        maxRetries: 0,
        maxConnections: 1,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { results?: Array<{ status?: string; error?: string }>; error?: string }
    const first = data.results?.[0]
    if (first?.status === "sent") return { ok: true, message: "" }
    return { ok: false, message: first?.error || data.error || `Resend returned ${res.status}` }
  }

  const res = await desktopFetch("/api/smtp/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      smtp: {
        host: input.config.host,
        port: input.config.port,
        secure: input.config.secure,
        auth: { user: input.config.username, pass: input.config.password },
      },
      from: input.from,
      replyTo: input.replyTo,
      to,
      subject: testSubject(input.subject),
      html,
      headers: { "List-Unsubscribe": `<${unsubHref}>` },
      attachments: collectDocumentAttachments(content),
    }),
  })
  const data = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; error?: string }
  if (data.success) return { ok: true, message: "" }
  return { ok: false, message: data.message || data.error || "Test send failed" }
}
