import { walkLeaves, type StoredContent } from "@/lib/email-document"

export { IMAGE_MAX_BYTES, ALLOWED_IMAGE_TYPES, isAllowedImageMime } from "@/lib/email-limits"

export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024
export const MAX_CAMPAIGN_ATTACHMENTS = 20

/**
 * Extensions every major provider refuses to carry, and that Resend rejects outright. Kept
 * here so the compose screen can warn before an hour of writing is thrown away at send time.
 */
export const BLOCKED_ATTACHMENT_EXTENSIONS = [
  "adp", "app", "asp", "bas", "bat", "cer", "chm", "cmd", "com", "cpl", "crt", "csh", "der",
  "exe", "fxp", "gadget", "hlp", "hta", "inf", "ins", "isp", "its", "js", "jse", "ksh", "lib",
  "lnk", "mad", "maf", "mag", "mam", "maq", "mar", "mas", "mat", "mau", "mav", "maw", "mda",
  "mdb", "mde", "mdt", "mdw", "mdz", "msc", "msh", "msh1", "msh2", "mshxml", "msh1xml",
  "msh2xml", "msi", "msp", "mst", "ops", "pcd", "pif", "plg", "prf", "prg", "reg", "scf",
  "scr", "sct", "shb", "shs", "sys", "ps1", "ps1xml", "ps2", "ps2xml", "psc1", "psc2", "tmp",
  "url", "vb", "vbe", "vbs", "vps", "vsmacros", "vss", "vst", "vsw", "vxd", "ws", "wsc", "wsf",
  "wsh", "xnk",
] as const

const BLOCKED_ATTACHMENT_SET = new Set<string>(BLOCKED_ATTACHMENT_EXTENSIONS)

export interface MailAttachment {
  filename: string
  content: string
  encoding: "base64"
  contentType: string
  cid?: string
}

export interface AttachmentSummary {
  filename: string
  sizeLabel: string
  inline: boolean
}

export function parseDataUrl(value: string): { mime: string; base64: string } | null {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(value.trim())
  if (!match) return null
  return { mime: match[1], base64: match[2] }
}

export function sanitizeFilename(name: string): string {
  const trimmed = name.trim().split(/[/\\]/).pop() ?? ""
  const cleaned = trimmed.replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 180)
  return cleaned || "attachment"
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * The inline-part name for an image node. The serializer and the attachment collector both
 * derive it from the node id, so the `cid:` reference and the MIME part agree by construction.
 */
export function imageContentId(nodeId: string): string {
  const safe = nodeId.replace(/[^a-zA-Z0-9_-]/g, "")
  return `img-${safe || "image"}`
}

function eachEmbeddedImage(
  content: StoredContent,
  visit: (image: { id: string; src: string; filename?: string; size?: number }) => void,
): void {
  walkLeaves(content.document, (node) => {
    if (node.type === "image") {
      visit({ id: node.id, src: node.attrs.src, filename: node.attrs.filename, size: node.attrs.size })
      return
    }
    if (node.type !== "text" && node.type !== "heading") return
    for (const inline of node.content) {
      if (inline.type !== "image") continue
      visit({ id: inline.id, src: inline.attrs.src, filename: inline.attrs.filename, size: inline.attrs.size })
    }
  })
}

/**
 * Inline images become `cid:` parts; stored files travel as plain attachments. Both are found
 * by one walk of the document, so a new nesting rule can never make the serializer and the
 * collector disagree about what exists.
 */
export function collectDocumentAttachments(content: StoredContent): MailAttachment[] {
  const attachments: MailAttachment[] = []

  eachEmbeddedImage(content, (image) => {
    const parsed = parseDataUrl(image.src)
    if (!parsed) return
    const ext = parsed.mime.split("/")[1] || "png"
    attachments.push({
      filename: sanitizeFilename(image.filename || `image.${ext}`),
      content: parsed.base64,
      encoding: "base64",
      contentType: parsed.mime,
      cid: imageContentId(image.id),
    })
  })

  for (const file of content.attachments.slice(0, MAX_CAMPAIGN_ATTACHMENTS)) {
    const parsed = parseDataUrl(file.dataUrl)
    if (!parsed) continue
    attachments.push({
      filename: sanitizeFilename(file.filename || "attachment"),
      content: parsed.base64,
      encoding: "base64",
      contentType: file.mimeType || parsed.mime || "application/octet-stream",
    })
  }

  return attachments
}

/** What the composer's paperclip list shows, inline images included. */
export function listDocumentAttachments(content: StoredContent): AttachmentSummary[] {
  const items: AttachmentSummary[] = []

  eachEmbeddedImage(content, (image) => {
    if (!parseDataUrl(image.src)) return
    const size = image.size ?? 0
    items.push({
      filename: sanitizeFilename(image.filename || "image"),
      sizeLabel: size > 0 ? formatFileSize(size) : "",
      inline: true,
    })
  })

  for (const file of content.attachments) {
    items.push({
      filename: sanitizeFilename(file.filename || "attachment"),
      sizeLabel: file.size > 0 ? formatFileSize(file.size) : "",
      inline: false,
    })
  }

  return items
}

/** Resend caps the base64 `content` of every file together at 25 MB, and the whole email at 40 MB. */
export const ATTACHMENT_TOTAL_MAX_BASE64_BYTES = 25 * 1024 * 1024
export const EMAIL_TOTAL_MAX_ENCODED_BYTES = 40 * 1024 * 1024

export interface AttachmentBudget {
  attachmentCount: number
  /** Bytes of base64 payload the attachments add up to. */
  attachmentBase64Bytes: number
  /** Bytes of the rendered HTML body. */
  htmlBytes: number
  /** Attachment base64 plus body, which is what the provider counts towards 40 MB. */
  encodedBytes: number
  /** Files whose extension the provider refuses to carry. */
  blockedFiles: string[]
}

export function attachmentExtension(filename: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(filename.trim())
  return match ? match[1].toLowerCase() : ""
}

export function isBlockedAttachment(filename: string): boolean {
  return BLOCKED_ATTACHMENT_SET.has(attachmentExtension(filename))
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

/**
 * Measures a campaign against the provider limits. The base64 strings are already the encoded
 * size, so their length is what the request body carries.
 */
export function measureAttachmentBudget(content: StoredContent, html: string): AttachmentBudget {
  const attachments = collectDocumentAttachments(content)
  let attachmentBase64Bytes = 0
  const blockedFiles: string[] = []

  // Both inline image nodes and stored files are named by the operator, and the provider
  // judges the extension, not the declared MIME. Dropping the image half of this check would
  // silently loosen it.
  eachEmbeddedImage(content, (image) => {
    const parsed = parseDataUrl(image.src)
    if (!parsed) return
    attachmentBase64Bytes += parsed.base64.length
    const name = image.filename || ""
    if (name && isBlockedAttachment(name)) blockedFiles.push(sanitizeFilename(name))
  })

  for (const file of content.attachments) {
    const parsed = parseDataUrl(file.dataUrl)
    if (!parsed) continue
    attachmentBase64Bytes += parsed.base64.length
    const name = file.filename || ""
    if (name && isBlockedAttachment(name)) blockedFiles.push(sanitizeFilename(name))
  }

  const htmlBytes = utf8ByteLength(html)
  return {
    attachmentCount: attachments.length,
    attachmentBase64Bytes,
    htmlBytes,
    encodedBytes: attachmentBase64Bytes + htmlBytes,
    blockedFiles,
  }
}

export interface AttachmentProblem {
  kind: "too-many" | "blocked-type" | "over-attachment-limit" | "over-email-limit"
  message: string
}

export function attachmentProblems(budget: AttachmentBudget): AttachmentProblem[] {
  const problems: AttachmentProblem[] = []

  if (budget.attachmentCount > MAX_CAMPAIGN_ATTACHMENTS) {
    problems.push({
      kind: "too-many",
      message: `A message can carry at most ${MAX_CAMPAIGN_ATTACHMENTS} files.`,
    })
  }
  if (budget.blockedFiles.length > 0) {
    problems.push({
      kind: "blocked-type",
      message: `Email providers block these file types: ${budget.blockedFiles.join(", ")}. Host the file and link to it instead.`,
    })
  }
  if (budget.attachmentBase64Bytes > ATTACHMENT_TOTAL_MAX_BASE64_BYTES) {
    problems.push({
      kind: "over-attachment-limit",
      message: `Attachments total ${formatFileSize(budget.attachmentBase64Bytes)}; the limit is ${formatFileSize(ATTACHMENT_TOTAL_MAX_BASE64_BYTES)}.`,
    })
  }
  if (budget.encodedBytes > EMAIL_TOTAL_MAX_ENCODED_BYTES) {
    problems.push({
      kind: "over-email-limit",
      message: `This message encodes to ${formatFileSize(budget.encodedBytes)}; the limit is ${formatFileSize(EMAIL_TOTAL_MAX_ENCODED_BYTES)}.`,
    })
  }

  return problems
}
