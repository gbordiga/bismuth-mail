import { useMemo } from "react"
import { isEmptyEditorHtml, sanitizeEmailHtml } from "@/lib/email-builder"
import { serializeEmailBody } from "@/lib/email-serialize"
import { DEFAULT_HTML_TEMPLATE } from "@/lib/html-template"
import type { EmailDocument, StoredContent } from "@/lib/email-document"
import { EmailEditor } from "@/components/email-editor"

/**
 * The body surface. The send path appends the sender signature after the body, so it is shown
 * here exactly as the recipient gets it — read-only, because it belongs to the sender.
 */
export function BodyEditor({
  document,
  onChange,
  mergeFields,
  signature,
  readOnly = false,
}: {
  document: EmailDocument
  onChange: (document: EmailDocument) => void
  mergeFields: string[]
  /** The sender's signature, shown under the message exactly as the recipient gets it. */
  signature?: string
  readOnly?: boolean
}) {
  const safeSignature = useMemo(
    () => (signature && !isEmptyEditorHtml(signature) ? sanitizeEmailHtml(signature) : ""),
    [signature],
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <EmailEditor
        document={document}
        onChange={onChange}
        mergeFields={mergeFields}
        signatureHtml={safeSignature}
        readOnly={readOnly}
      />
    </div>
  )
}

/**
 * Switching a document campaign into HTML mode should keep the writing the operator already
 * did, so the body is serialized once into a starter document instead of an empty file.
 * Serializing with `cidMode: false` inlines uploaded images as data URLs: an HTML template is
 * sent without CID parts, so copying a `cid:` reference across would produce a broken image.
 */
export function templateDocumentFromContent(content: StoredContent): string {
  const body = serializeEmailBody(content.document, { cidMode: false }).html
  const marker = "<p>Write your message here.</p>"
  if (!body || !DEFAULT_HTML_TEMPLATE.includes(marker)) return DEFAULT_HTML_TEMPLATE
  return DEFAULT_HTML_TEMPLATE.replace(marker, body)
}
