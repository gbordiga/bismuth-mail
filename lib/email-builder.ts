import DOMPurify from "isomorphic-dompurify"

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

/**
 * The signature editor and the raw-HTML node both admit a small tag set. Kept as a named
 * sanitiser because the composer uses it for pasted content, which is not a document node.
 */
export function sanitizeEditorHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: EDITOR_ALLOWED_TAGS,
    ALLOWED_ATTR: EDITOR_ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
  })
}

export function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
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
