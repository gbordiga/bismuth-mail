import DOMPurify from "isomorphic-dompurify"

/**
 * Full-document HTML mode. A client template arrives as one complete document with its own
 * wrapper, tables and doctype, so this renderer must never wrap or restyle it — it only
 * substitutes the placeholders the operator chose to leave in.
 */
export const HTML_TEMPLATE_PLACEHOLDERS = ["unsubscribe_url", "preheader", "postal_address", "campaign_name"] as const

export type HtmlTemplatePlaceholder = (typeof HTML_TEMPLATE_PLACEHOLDERS)[number]

export const HTML_TEMPLATE_PLACEHOLDER_HELP: Record<HtmlTemplatePlaceholder, string> = {
  unsubscribe_url: "Unsubscribe link, filled with this recipient's mailto address.",
  preheader: "Inbox preview text from the campaign's Options.",
  postal_address: "Postal address from the sender profile.",
  campaign_name: "This campaign's name.",
}

export const DEFAULT_HTML_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{{campaign_name}}</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f5;">
  <div style="display:none;max-height:0;overflow:hidden;">{{preheader}}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#ffffff;">
          <tr>
            <td style="padding:32px 24px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;color:#18181b;">
              <p>Hello {{firstName}},</p>
              <p>Write your message here.</p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px 24px;font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#71717a;text-align:center;">
              <p style="margin:0;">{{postal_address}}</p>
              <p style="margin:8px 0 0;"><a href="{{unsubscribe_url}}" style="color:#71717a;">Unsubscribe</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

export interface HtmlTemplateValues {
  unsubscribeUrl: string
  preheader?: string
  postalAddress?: string
  campaignName?: string
}

/**
 * A substituted value has to be safe in both text and attribute position, because the
 * operator may have written `href="{{unsubscribe_url}}"` or `<p>{{postal_address}}</p>` and
 * there is no template compiler to tell us which. One pass covering both quote styles and the
 * angle brackets is safe in either; escaping twice would turn `&` into `&amp;amp;`.
 */
function escapeForBothContexts(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function replaceAll(source: string, token: string, value: string): string {
  return source.split(token).join(value)
}

/**
 * Placeholders are replaced before sanitizing, and always with an escaped value: a naive
 * `replace` straight into an attribute is how a campaign name turns into an `onerror`.
 */
export function applyTemplatePlaceholders(source: string, values: HtmlTemplateValues): string {
  let html = source
  const unsubscribe = escapeForBothContexts(values.unsubscribeUrl)
  html = replaceAll(html, "{{unsubscribe_url}}", unsubscribe)

  const preheader = (values.preheader ?? "").trim()
  html = replaceAll(html, "{{preheader}}", preheader ? escapeForBothContexts(preheader) : "")

  const address = (values.postalAddress ?? "").trim()
  const addressHtml = address ? escapeForBothContexts(address).replace(/\r\n|\r|\n/g, "<br />") : ""
  // The address markup is produced here rather than escaped as a value, so its own line
  // breaks survive; the text inside it already has no angle brackets left.
  html = replaceAll(html, "{{postal_address}}", addressHtml)

  html = replaceAll(html, "{{campaign_name}}", escapeForBothContexts(values.campaignName ?? ""))
  return html
}

const TEMPLATE_ALLOWED_TAGS = [
  "a",
  "abbr",
  "address",
  "b",
  "big",
  "blockquote",
  "body",
  "br",
  "caption",
  "center",
  "cite",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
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
  "head",
  "hr",
  "html",
  "i",
  "img",
  "ins",
  "li",
  "link",
  "main",
  "meta",
  "ol",
  "p",
  "pre",
  "s",
  "section",
  "small",
  "span",
  "strike",
  "strong",
  "style",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "title",
  "tr",
  "u",
  "ul",
]

const TEMPLATE_ALLOWED_ATTR = [
  "align",
  "alt",
  "background",
  "bgcolor",
  "border",
  "cellpadding",
  "cellspacing",
  "charset",
  "class",
  "color",
  "colspan",
  "content",
  "face",
  "height",
  "href",
  "http-equiv",
  "id",
  "lang",
  "name",
  "rel",
  "role",
  "rowspan",
  "scope",
  "size",
  "src",
  "style",
  "target",
  "title",
  "type",
  "valign",
  "width",
  "xmlns",
]

/**
 * Permissive enough for a real client template (layout tables, inline CSS, `<style>`, MSO
 * conditional comments) and still script-free: this list has no event attributes, no
 * `<script>`, no `<iframe>` and no `<object>`.
 */
export function sanitizeTemplateDocument(html: string): string {
  return DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    ALLOWED_TAGS: TEMPLATE_ALLOWED_TAGS,
    ALLOWED_ATTR: TEMPLATE_ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "button", "textarea"],
  })
}

/**
 * Renders a full-document template. Nothing is wrapped and no footer is appended: the
 * document is the operator's, and the placeholders are how the required unsubscribe link and
 * postal address get in.
 */
export function buildTemplateHtml(source: string, values: HtmlTemplateValues): string {
  return sanitizeTemplateDocument(applyTemplatePlaceholders(source, values))
}

/** Which placeholders a document actually uses, so the editor can warn about the ones that matter. */
export function missingTemplatePlaceholders(source: string): HtmlTemplatePlaceholder[] {
  return HTML_TEMPLATE_PLACEHOLDERS.filter((name) => !source.includes(`{{${name}}}`))
}
