import { z } from "zod"
import { MAX_CAMPAIGN_ATTACHMENTS } from "@/lib/attachments"
import { DOC_VERSION, emailDocumentSchema, rawDocumentHasContent, storedContentSchema } from "@/lib/email-document"

export const SIGNATURE_MAX_CHARS = 5_000_000

/** The stored envelope doubles as the request body: one validator for reads and for sends. */
export { storedContentSchema }

export const smtpTestSchema = z.object({
  host: z.string().min(1),
  port: z.coerce.number().int().min(1).max(65535),
  secure: z.coerce.boolean(),
  username: z.string().min(1),
  password: z.string(),
})

export const smtpSendSchema = z.object({
  smtp: z.object({
    host: z.string().min(1),
    port: z.coerce.number().int().min(1).max(65535),
    secure: z.coerce.boolean(),
    auth: z.object({
      user: z.string().min(1),
      pass: z.string(),
    }),
  }),
  from: z.object({
    name: z.string().min(1),
    email: z.email(),
  }),
  replyTo: z.email().optional().or(z.literal("")),
  to: z.email(),
  subject: z.string().min(1).max(998),
  html: z.string().min(1).max(5_000_000),
  headers: z.record(z.string(), z.string()).optional(),
  attachments: z
    .array(
      z.object({
        filename: z.string().min(1).max(255),
        content: z.string().min(1).max(8_000_000),
        encoding: z.literal("base64"),
        contentType: z.string().min(1).max(200),
        cid: z.string().max(200).optional(),
      }),
    )
    .refine(
      (items) => items.filter((item) => !item.cid).length <= MAX_CAMPAIGN_ATTACHMENTS,
      { message: `You can attach up to ${MAX_CAMPAIGN_ATTACHMENTS} files` },
    )
    .optional(),
})

/**
 * The email payload shared by every channel. It is a plain object so a channel route can
 * `.omit()` the fields it does not take (Resend has no `smtp` block), which Zod refuses once a
 * refinement is attached to the schema.
 */
const emailSendPayloadSchema = z.object({
  from: z.object({
    name: z.string().min(1),
    email: z.email(),
  }),
  replyTo: z.email().optional().or(z.literal("")),
  subjectTemplate: z.string().min(1).max(998),
  content: z
    .object({
      docVersion: z.number().int().min(1).max(DOC_VERSION),
      document: emailDocumentSchema,
      attachments: storedContentSchema.shape.attachments,
    })
    .prefault({ docVersion: DOC_VERSION, document: { type: "doc", content: [] }, attachments: [] }),
  /** `html` renders `templateHtml` as a whole document instead of the authored content. */
  templateMode: z.enum(["document", "html"]).prefault("document"),
  templateHtml: z.string().max(5_000_000).prefault(""),
  signature: z.string().max(SIGNATURE_MAX_CHARS).prefault(""),
  unsubscribeEmail: z.email(),
  preheader: z.string().max(5_000).prefault(""),
  postalAddress: z.string().max(2_000).prefault(""),
  utmEnabled: z.boolean().prefault(false),
  campaignName: z.string().max(500).prefault(""),
  contacts: z.array(
    z.object({
      email: z.email(),
      firstName: z.string(),
      lastName: z.string(),
      customData: z.record(z.string(), z.string()).optional(),
    })
  ).min(1).max(500),
  delayMs: z.coerce.number().int().min(0).max(10_000).prefault(0),
  maxRetries: z.coerce.number().int().min(0).max(5).prefault(2),
  maxConnections: z.coerce.number().int().min(1).max(20).prefault(5),
})

/** A campaign must carry something to render: a full document, or at least one visible node. */
function hasRenderableContent(value: {
  templateMode: "document" | "html"
  templateHtml: string
  content: { docVersion: number; document: unknown }
}) {
  if (value.templateMode === "html") return value.templateHtml.trim().length > 0
  return rawDocumentHasContent(value.content.document)
}

export const resendSendPayloadSchema = emailSendPayloadSchema.refine(hasRenderableContent, {
  message: "A campaign without a full HTML template needs some content to send",
  path: ["content"],
})

export const smtpSendBatchSchema = emailSendPayloadSchema
  .extend({
    smtp: z.object({
      host: z.string().min(1),
      port: z.coerce.number().int().min(1).max(65535),
      secure: z.coerce.boolean(),
      auth: z.object({
        user: z.string().min(1),
        pass: z.string(),
      }),
    }),
  })
  .refine(hasRenderableContent, {
    message: "A campaign without a full HTML template needs some content to send",
    path: ["content"],
  })
