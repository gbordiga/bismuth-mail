import nodemailer, { type Transporter } from "nodemailer"
import { smtpSendBatchSchema } from "@/lib/validations"
import { collectDocumentAttachments } from "@/lib/attachments"
import { toStoredContent, type StoredContent } from "@/lib/email-document"
import { htmlToPlainText } from "@/lib/html-text"
import { replaceMergeFields, type MergeContact } from "@/lib/merge-fields"
import { buildUnsubscribeMailto, renderCampaignHtml } from "@/lib/preview"
import {
  classifyDeliveryFailure,
  classifySmtpError,
  smtpErrorResponse,
  smtpSuccessResponse,
  smtpValidationError,
  trimErrorMessage,
} from "@/lib/api/smtp-response"
import { serializeUnknownError } from "@/lib/send-error"

export const maxDuration = 300

let sendAborted = false

export function abortActiveSend() {
  sendAborted = true
}

export function resetSendAbort() {
  sendAborted = false
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

type ContactData = MergeContact

type SendResult = {
  email: string
  status: "sent" | "failed"
  attempts: number
  error?: string
  errorDetail?: string
  providerMessageId?: string
  /**
   * The server refused this recipient for good (5xx). The recipient should be suppressed
   * rather than retried on the next run.
   */
  permanent?: boolean
}

async function sendWithRetry(
  transporter: Transporter,
  mail: {
    from: string
    replyTo: string
    to: string
    subject: string
    html: string
    text: string
    headers?: Record<string, string>
    attachments?: ReturnType<typeof collectDocumentAttachments>
  },
  maxRetries: number,
): Promise<SendResult> {
  let lastError = ""
  let lastErrorDetail = ""
  let permanent = false
  let attempts = 0
  for (attempts = 1; attempts <= maxRetries + 1; attempts++) {
    try {
      const info = await transporter.sendMail(mail)
      const messageId = typeof info?.messageId === "string" ? info.messageId : ""
      return {
        email: mail.to,
        status: "sent",
        attempts,
        ...(messageId ? { providerMessageId: messageId } : {}),
      }
    } catch (err: unknown) {
      const failure = classifyDeliveryFailure(err)
      lastError = trimErrorMessage(err, "Unknown error")
      lastErrorDetail = serializeUnknownError(err)
      permanent = failure.kind === "permanent"
      if (!permanent && attempts <= maxRetries && failure.kind === "transient") {
        await sleep(Math.pow(2, attempts - 1) * 1000)
      } else {
        break
      }
    }
  }
  return {
    email: mail.to,
    status: "failed",
    attempts: Math.min(attempts, maxRetries + 1),
    error: lastError,
    errorDetail: lastErrorDetail,
    ...(permanent ? { permanent } : {}),
  }
}

async function processBatchWithWorkerPool(args: {
  contacts: ContactData[]
  delayMs: number
  maxConnections: number
  subjectTemplate: string
  content: StoredContent
  templateMode: "document" | "html"
  templateHtml: string
  signature: string
  unsubscribeEmail: string
  preheader: string
  postalAddress: string
  utmEnabled: boolean
  campaignName: string
  transporter: Transporter
  maxRetries: number
  fromHeader: string
  replyToHeader: string
  attachments: ReturnType<typeof collectDocumentAttachments>
}): Promise<SendResult[]> {
  const {
    contacts,
    delayMs,
    maxConnections,
    subjectTemplate,
    content,
    templateMode,
    templateHtml,
    signature,
    unsubscribeEmail,
    preheader,
    postalAddress,
    utmEnabled,
    campaignName,
    transporter,
    maxRetries,
    fromHeader,
    replyToHeader,
    attachments,
  } = args

  const results: SendResult[] = new Array(contacts.length)
  let nextIndex = 0

  const workerCount = Math.max(1, Math.min(maxConnections, contacts.length))

  async function worker() {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= contacts.length) {
        return
      }

      const contact = contacts[index]
      if (sendAborted) {
        results[index] = {
          email: contact.email,
          status: "failed",
          attempts: 0,
          error: "Send aborted",
        }
        continue
      }

      if (delayMs > 0 && index > 0) {
        await sleep(delayMs)
      }

      const mailtoHref = buildUnsubscribeMailto(unsubscribeEmail, contact.email)
      const subject = replaceMergeFields(subjectTemplate, contact)
      const html = renderCampaignHtml({
        content,
        signature,
        unsubscribeHref: mailtoHref,
        contact,
        preheader,
        postalAddress,
        utmEnabled,
        campaignName,
        preview: false,
        templateMode,
        templateHtml,
      })

      results[index] = await sendWithRetry(
        transporter,
        {
          from: fromHeader,
          replyTo: replyToHeader,
          to: contact.email,
          subject,
          html,
          text: htmlToPlainText(html),
          headers: {
            "List-Unsubscribe": `<${mailtoHref}>`,
          },
          attachments,
        },
        maxRetries,
      )
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  return results
}

export async function POST(req: Request) {
  let transporter: Transporter | null = null

  resetSendAbort()

  try {
    const body = await req.json()
    const parsed = smtpSendBatchSchema.safeParse(body)
    if (!parsed.success) {
      return smtpValidationError(parsed.error.issues)
    }

    const {
      smtp,
      from,
      replyTo,
      subjectTemplate,
      content,
      templateMode,
      templateHtml,
      signature,
      unsubscribeEmail,
      preheader,
      postalAddress,
      utmEnabled,
      campaignName,
      contacts,
      delayMs,
      maxRetries,
      maxConnections,
    } = parsed.data
    const safeName = from.name.replace(/["\\\r\n]/g, "")
    const fromHeader = `"${safeName}" <${from.email}>`
    const replyToHeader = replyTo || from.email

    transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.auth,
      pool: true,
      maxConnections,
      maxMessages: Infinity,
      disableFileAccess: true,
      disableUrlAccess: true,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
    })

    const storedContent = toStoredContent(content)

    const results = await processBatchWithWorkerPool({
      contacts,
      delayMs,
      maxConnections,
      subjectTemplate,
      content: storedContent,
      templateMode,
      templateHtml,
      signature,
      unsubscribeEmail,
      preheader,
      postalAddress,
      utmEnabled,
      campaignName,
      transporter,
      maxRetries,
      fromHeader,
      replyToHeader,
      attachments: collectDocumentAttachments(storedContent),
    })

    return smtpSuccessResponse({ results })
  } catch (error: unknown) {
    const classified = classifySmtpError(error)
    return smtpErrorResponse({ ...classified, details: { results: [] } })
  } finally {
    transporter?.close()
  }
}
