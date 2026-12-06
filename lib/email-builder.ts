import DOMPurify from "isomorphic-dompurify"
import { imageContentId, parseDataUrl } from "@/lib/attachments"
import { parseColumnsContent, type ColumnChildBlock } from "@/lib/columns"
import { editorFontsStylesheetUrl } from "@/lib/editor-fonts"

export type BlockType = "text" | "image" | "button" | "divider" | "html" | "attachment" | "columns"

export function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

const EDITOR_ALLOWED_TAGS = [
  "a",
  "b",
  "blockquote",
  "br",
  "caption",
  "center",
  "code",
  "col",
  "colgroup",
  "del",
  "div",
  "em",
  "figcaption",
  "figure",
  "font",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]

const EDITOR_ALLOWED_ATTR = [
  "align",
  "alt",
  "background",
  "bgcolor",
  "border",
  "cellpadding",
  "cellspacing",
  "color",
  "colspan",
  "face",
  "height",
  "href",
  "rel",
  "role",
  "rowspan",
  "scope",
  "size",
  "src",
  "style",
  "target",
  "title",
  "valign",
  "width",
]

export function sanitizeEmailHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ["style"],
    ADD_ATTR: ["target", "style"],
  })
}

export function sanitizeEditorHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: EDITOR_ALLOWED_TAGS,
    ALLOWED_ATTR: EDITOR_ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
  })
}

export const LEGACY_TEXT_SEED = "Write your text here..."

function editorPlainText(html: string): string {
  let text = html.replace(/<br\s*\/?>/gi, " ").replace(/&nbsp;/gi, " ")

  // Repeat until stable: a single pass of /<[^>]*>/ can splice leftovers
  // into a new tag (e.g. "<scr<script>ipt>" → "<script>").
  let previous: string
  do {
    previous = text
    text = text.replace(/<[^>]*>/g, "")
  } while (text !== previous)

  // Drop stray brackets from unclosed prefixes such as "<script".
  text = text.replace(/[<>]/g, "")

  return text
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function isEmptyEditorHtml(html: string): boolean {
  const text = editorPlainText(html)
  if (text === LEGACY_TEXT_SEED) return true
  return text.length === 0 && !/<img|<table/i.test(html)
}

export interface EditorBlock {
  id: string
  type: BlockType
  content: string
  props: Record<string, string>
}

export function blockToHtml(block: EditorBlock, preview = false): string {
  switch (block.type) {
    case "text": {
      if (isEmptyEditorHtml(block.content)) return ""
      return `<div style="padding: 8px 0;">${sanitizeEditorHtml(block.content)}</div>`
    }
    case "image": {
      if (!block.content)
        return preview
          ? `<div style="padding: 16px 0; text-align: ${block.props.align || "center"}; color: #999;">[ Image placeholder ]</div>`
          : ""
      const uploaded = parseDataUrl(block.content)
      const src = !preview && uploaded ? `cid:${imageContentId(block.id)}` : block.content
      return `<div style="padding: 8px 0; text-align: ${escapeHtmlAttribute(block.props.align || "center")};"><img src="${escapeHtmlAttribute(src)}" alt="${escapeHtmlAttribute(block.props.alt || "")}" style="max-width: ${escapeHtmlAttribute(block.props.width || "100%")}; height: auto;" /></div>`
    }
    case "button":
      return `<div style="padding: 16px 0; text-align: ${escapeHtmlAttribute(block.props.align || "center")};"><a href="${escapeHtmlAttribute(block.props.href || "#")}" style="display: inline-block; padding: 12px 28px; background-color: ${escapeHtmlAttribute(block.props.bgColor || "#3b82f6")}; color: ${escapeHtmlAttribute(block.props.textColor || "#ffffff")}; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px;">${block.content}</a></div>`
    case "divider":
      return `<hr style="border: none; border-top: ${block.props.thickness || "1"}px solid ${block.props.color || "#e5e7eb"}; margin: 16px 0;" />`
    case "html":
      return sanitizeEmailHtml(block.content)
    case "attachment":
      return ""
    case "columns":
      return columnsToHtml(block.content, preview)
  }
}

function columnChildrenHtml(children: ColumnChildBlock[], preview: boolean): string {
  return children
    .map((child) => blockToHtml({ ...child, type: child.type }, preview))
    .filter(Boolean)
    .join("\n")
}

function columnsToHtml(content: string, preview: boolean): string {
  const columns = parseColumnsContent(content)
  const left = columnChildrenHtml(columns.left, preview)
  const right = columnChildrenHtml(columns.right, preview)
  if (!left && !right) return ""
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;"><tr><td width="50%" valign="top" style="width:50%;vertical-align:top;padding-right:8px;">${left}</td><td width="50%" valign="top" style="width:50%;vertical-align:top;padding-left:8px;">${right}</td></tr></table>`
}

export interface FullHtmlOptions {
  preview?: boolean
  preheader?: string
  postalAddress?: string
}

function readFullHtmlOptions(previewOrOptions?: boolean | FullHtmlOptions): {
  preview: boolean
  preheader: string
  postalAddress: string
} {
  if (typeof previewOrOptions === "object" && previewOrOptions) {
    return {
      preview: previewOrOptions.preview ?? false,
      preheader: previewOrOptions.preheader ?? "",
      postalAddress: previewOrOptions.postalAddress ?? "",
    }
  }
  return { preview: previewOrOptions ?? false, preheader: "", postalAddress: "" }
}

function preheaderHtml(preheader: string): string {
  if (!preheader.trim()) return ""
  return `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#ffffff;">${escapeHtmlText(preheader)}</div>`
}

function postalAddressHtml(postalAddress: string): string {
  const trimmed = postalAddress.trim()
  if (!trimmed) return ""
  const html = escapeHtmlText(postalAddress).replace(/\r\n|\r|\n/g, "<br />")
  return `<p>${html}</p>`
}

export function buildFullHtml(
  blocks: EditorBlock[],
  senderSig: string,
  unsubscribeHref: string,
  previewOrOptions: boolean | FullHtmlOptions = false,
): string {
  const options = readFullHtmlOptions(previewOrOptions)
  const body = blocks
    .map((b) => blockToHtml(b, options.preview))
    .filter(Boolean)
    .join("\n")
  const hiddenPreheader = preheaderHtml(options.preheader)
  const address = postalAddressHtml(options.postalAddress)
  const fontsHref = escapeHtmlAttribute(editorFontsStylesheetUrl())
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="${fontsHref}" />
<style>
  body { font-family: 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif; margin: 0; padding: 0; background-color: #f4f4f5; }
  .email-wrapper { max-width: 600px; margin: 0 auto; background-color: #ffffff; }
  .email-body { padding: 32px 24px; }
  .email-footer { padding: 24px; border-top: 1px solid #e5e7eb; text-align: center; font-size: 12px; color: #71717a; }
  .email-footer a { color: #71717a; text-decoration: underline; }
  img { max-width: 100%; height: auto; }
  p { margin: 0 0 12px 0; line-height: 1.6; color: #18181b; }
  h1, h2, h3 { margin: 0 0 12px 0; color: #18181b; }
  a { color: #3b82f6; }
</style>
</head>
<body>
<div class="email-wrapper">
  <div class="email-body">
    ${hiddenPreheader}
    ${body}
  </div>
  ${senderSig ? `<div style="padding: 16px 24px; border-top: 1px solid #e5e7eb;">${sanitizeEmailHtml(senderSig)}</div>` : ""}
  <div class="email-footer">
    ${address}
    <p>To unsubscribe, <a href="${escapeHtmlAttribute(unsubscribeHref)}">click here to send an unsubscribe request</a>.</p>
  </div>
</div>
</body>
</html>`
}
