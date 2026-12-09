import { sanitizeEmailHtml } from "@/lib/email-builder"
import { imageContentId, parseDataUrl } from "@/lib/attachments"
import { inlineText, type EmailNode, type InlineNode, type LeafNode, type Mark, type StoredContent } from "@/lib/email-document"

/**
 * document → email-safe HTML. The markup is the dialect `blockToHtml` already emitted: inline
 * styles only, `<table role="presentation">` for rows, no flex or grid, so the change is
 * "same HTML, better source model" rather than a fresh rendering guess.
 */

export interface SerializeOptions {
  /**
   * `true` (send) points a `data:` image at `cid:img-<nodeId>`; `false` (canvas, preview)
   * emits the data URL so the picture shows without any MIME parts.
   */
  cidMode: boolean
}

export interface SerializedBody {
  html: string
  /** A `{{` with no closing `}}` before the next tag: usually a token split across marks. */
  warnings: string[]
}

export function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function style(pairs: Array<[string, string | number | undefined]>): string {
  return pairs
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([name, value]) => `${name}: ${value};`)
    .join(" ")
}

function textAlign(align: string | undefined): string {
  return `text-align: ${align ?? "left"};`
}

function safeFontFamily(value: string | undefined): string | undefined {
  if (!value) return undefined
  const cleaned = value.replace(/[<>;{}]/g, "").trim()
  return cleaned || undefined
}

function inlineHtml(content: InlineNode[], options: SerializeOptions): string {
  return content.map((node) => inlineNodeHtml(node, options)).join("")
}

function markOrder(): Mark["type"][] {
  return ["font", "color", "highlight", "link", "bold", "italic", "underline", "strike"]
}

function safeColor(value: string | undefined): string | undefined {
  if (!value) return undefined
  const color = value.trim()
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return color
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(color)
  if (!rgb) return undefined
  const channels = rgb.slice(1).map((channel) => Number(channel))
  if (channels.some((channel) => channel > 255)) return undefined
  return `rgb(${channels.join(", ")})`
}

function wrapMarks(html: string, marks: Mark[] | undefined): string {
  if (!marks || marks.length === 0) return html
  const ordered = [...marks].sort((a, b) => markOrder().indexOf(a.type) - markOrder().indexOf(b.type))
  let result = html
  // Applied innermost-last so the emitted order is stable: link, strong, em, u, s.
  for (const mark of [...ordered].reverse()) {
    switch (mark.type) {
      case "bold":
        result = `<strong>${result}</strong>`
        break
      case "italic":
        result = `<em>${result}</em>`
        break
      case "underline":
        result = `<u>${result}</u>`
        break
      case "strike":
        result = `<s>${result}</s>`
        break
      case "link":
        result = `<a href="${escapeHtmlAttribute(mark.attrs.href)}">${result}</a>`
        break
      case "font": {
        const family = safeFontFamily(mark.attrs.family)
        if (family) result = `<span style="font-family: ${family};">${result}</span>`
        break
      }
      case "color": {
        const color = safeColor(mark.attrs.color)
        if (color) result = `<span style="color: ${color};">${result}</span>`
        break
      }
      case "highlight": {
        const color = safeColor(mark.attrs.color)
        if (color) result = `<span style="background-color: ${color};">${result}</span>`
        break
      }
    }
  }
  return result
}

function inlineNodeHtml(node: InlineNode, options: SerializeOptions): string {
  if (node.type === "hardBreak") return "<br />"
  if (node.type === "inlineCode") return `<code>${escapeHtmlText(node.text)}</code>`
  if (node.type === "image") {
    if (!node.attrs.src.trim()) return ""
    const src = imageSrc(node.attrs.src, node.id, options)
    const width = node.attrs.widthPx ? `width: ${node.attrs.widthPx}px; ` : ""
    const img = `<img src="${escapeHtmlAttribute(src)}" alt="${escapeHtmlAttribute(node.attrs.alt)}" style="${width}max-width: 100%; height: auto;" />`
    if (!node.attrs.align) return img
    return `<div style="text-align: ${node.attrs.align};">${img}</div>`
  }
  return wrapMarks(escapeHtmlText(node.text), node.marks)
}

function imageSrc(source: string, nodeId: string, options: SerializeOptions): string {
  if (options.cidMode && parseDataUrl(source)) return `cid:${imageContentId(nodeId)}`
  return source
}

function imageHtml(node: Extract<LeafNode, { type: "image" }>, options: SerializeOptions): string {
  if (!node.attrs.src.trim()) return ""
  const src = imageSrc(node.attrs.src, node.id, options)
  const width = node.attrs.widthPx ? `${node.attrs.widthPx}px` : "100%"
  const img = `<img src="${escapeHtmlAttribute(src)}" alt="${escapeHtmlAttribute(node.attrs.alt)}" style="max-width: ${escapeHtmlAttribute(width)}; height: auto;" />`
  const linked = node.attrs.href
    ? `<a href="${escapeHtmlAttribute(node.attrs.href)}" style="text-decoration: none;">${img}</a>`
    : img
  return `<div style="padding: 8px 0; ${textAlign(node.attrs.align)}">${linked}</div>`
}

function buttonHtml(node: Extract<LeafNode, { type: "button" }>): string {
  const attrs = node.attrs
  const link = style([
    ["display", "inline-block"],
    ["padding", `${attrs.paddingY}px ${attrs.paddingX}px`],
    ["background-color", attrs.bgColor],
    ["color", attrs.textColor],
    ["text-decoration", "none"],
    ["border-radius", `${attrs.radius}px`],
    ["font-weight", attrs.fontWeight],
    ["font-size", `${attrs.fontSize}px`],
  ])
  return `<div style="padding: 16px 0; ${textAlign(attrs.align)}"><a href="${escapeHtmlAttribute(attrs.href || "#")}" style="${link}">${escapeHtmlText(attrs.text)}</a></div>`
}

function dividerHtml(node: Extract<LeafNode, { type: "divider" }>): string {
  const attrs = node.attrs
  const width = attrs.widthPercent < 100 ? ` width: ${attrs.widthPercent}%;` : ""
  const margin = attrs.widthPercent < 100 ? "margin: 16px auto;" : "margin: 16px 0;"
  const align = attrs.widthPercent < 100 && attrs.align !== "center" ? ` margin-${attrs.align === "left" ? "right" : "left"}: auto; margin-${attrs.align}: 0;` : ""
  return `<hr style="border: none; border-top: ${attrs.thickness}px solid ${escapeHtmlAttribute(attrs.color)}; ${margin}${width}${align}" />`
}

function spacerHtml(node: Extract<LeafNode, { type: "spacer" }>): string {
  const height = node.attrs.height
  return `<div style="height: ${height}px; line-height: ${height}px; font-size: 0;">&nbsp;</div>`
}

function textHtml(node: Extract<LeafNode, { type: "text" }>, options: SerializeOptions): string {
  const body = inlineHtml(node.content, options)
  if (!body.trim()) return ""
  const attrs = node.attrs
  const css = style([
    ["padding", "8px 0"],
    ["text-align", attrs.align],
    ["font-family", safeFontFamily(attrs.fontFamily)],
    ["font-size", attrs.fontSize ? `${attrs.fontSize}px` : undefined],
    ["color", attrs.color],
    ["line-height", attrs.lineHeight],
  ])
  return `<div style="${css}">${body}</div>`
}

function headingHtml(node: Extract<LeafNode, { type: "heading" }>, options: SerializeOptions): string {
  const attrs = node.attrs
  const body = inlineHtml(node.content, options)
  if (!body.trim()) return ""
  const tag = `h${attrs.level}`
  const font = safeFontFamily(attrs.fontFamily)
  const css = style([
    ["padding", "8px 0"],
    ["text-align", attrs.align],
    ["font-family", font],
    ["color", attrs.color],
  ])
  const headingStyle = style([
    ["margin", "0 0 12px 0"],
    ["font-family", font],
  ])
  return `<div style="${css}"><${tag} style="${headingStyle}">${body}</${tag}></div>`
}

function leafHtml(node: LeafNode, options: SerializeOptions): string {
  switch (node.type) {
    case "text":
      return textHtml(node, options)
    case "heading":
      return headingHtml(node, options)
    case "image":
      return imageHtml(node, options)
    case "button":
      return buttonHtml(node)
    case "divider":
      return dividerHtml(node)
    case "spacer":
      return spacerHtml(node)
    case "rawHtml":
      return node.attrs.html.trim() ? sanitizeEmailHtml(node.attrs.html) : ""
  }
}

function columnsHtml(node: Extract<EmailNode, { type: "row" }>, options: SerializeOptions): string {
  const gap = node.attrs.gap ?? 16
  const half = Math.max(0, Math.round(gap / 2))
  const rendered = node.content.map((column, index) => ({
    width: column.attrs.width,
    html: column.content
      .map((leaf) => leafHtml(leaf, options))
      .filter(Boolean)
      .join("\n"),
    first: index === 0,
    last: index === node.content.length - 1,
  }))
  if (rendered.every((column) => !column.html)) return ""

  const cells = rendered
    .map((column) => {
      const padding = style([
        ["padding-right", column.last ? undefined : `${half}px`],
        ["padding-left", column.first ? undefined : `${half}px`],
      ])
      const width = Math.round(column.width * 100) / 100
      return `<td width="${width}%" valign="top" style="width:${width}%;vertical-align:top;${padding}">${column.html}</td>`
    })
    .join("")

  const background = node.attrs.backgroundColor
    ? `background-color: ${escapeHtmlAttribute(node.attrs.backgroundColor)};`
    : ""
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;${background}"><tr>${cells}</tr></table>`
}

function sectionHtml(node: Extract<EmailNode, { type: "section" }>, options: SerializeOptions): string {
  const children = node.content
    .map((child) => nodeHtml(child, options))
    .filter(Boolean)
    .join("\n")
  if (!children) return ""
  const attrs = node.attrs
  const css = style([
    ["padding", attrs.paddingX != null || attrs.paddingY != null ? `${attrs.paddingY ?? 0}px ${attrs.paddingX ?? 0}px` : undefined],
    ["background-color", attrs.backgroundColor],
    ["max-width", attrs.maxWidth ? `${attrs.maxWidth}px` : undefined],
    ["margin", attrs.maxWidth ? "0 auto" : undefined],
  ])
  return css ? `<div style="${css}">${children}</div>` : children
}

function nodeHtml(node: EmailNode, options: SerializeOptions): string {
  switch (node.type) {
    case "section":
      return sectionHtml(node, options)
    case "row":
      return columnsHtml(node, options)
    case "column": {
      // A bare column only appears if a document is malformed; render its children inline.
      return node.content
        .map((leaf) => leafHtml(leaf, options))
        .filter(Boolean)
        .join("\n")
    }
    default:
      return leafHtml(node, options)
  }
}

/**
 * A `{{` that never closes before the next tag means a merge token was split in two — by a
 * mark boundary, or by two adjacent text nodes. It is a warning, not a failure: a user may
 * legitimately type `{{` in prose.
 */
export function findSplitMergeTokens(html: string): string[] {
  const warnings: string[] = []
  const pattern = /\{\{(?:(?!\}\})[^<])*?(?=<|$)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(html)) !== null) {
    const tail = html.slice(match.index, match.index + 60).split("<")[0]
    warnings.push(`Unclosed merge field near "${tail.trim()}"`)
  }
  return warnings
}

export function serializeEmailBody(document: StoredContent["document"], options: SerializeOptions): SerializedBody {
  const html = document.content
    .map((node) => nodeHtml(node, options))
    .filter(Boolean)
    .join("\n")
  return { html, warnings: findSplitMergeTokens(html) }
}

export function serializeEmailDocument(content: StoredContent, options: SerializeOptions): SerializedBody {
  return serializeEmailBody(content.document, options)
}

/** Plain-text rendering of one leaf, for the text/plain alternative. */
export function leafPlainText(node: LeafNode): string {
  switch (node.type) {
    case "text":
    case "heading":
      return inlineText(node.content)
    case "button":
      return node.attrs.text
    case "image":
      return node.attrs.alt
    case "divider":
    case "spacer":
    case "rawHtml":
      return ""
  }
}
