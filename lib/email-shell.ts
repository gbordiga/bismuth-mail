import { escapeHtmlAttribute, escapeHtmlText, sanitizeEmailHtml } from "@/lib/email-builder"
import { editorFontsStylesheetUrl } from "@/lib/editor-fonts"

/**
 * The wrapper around a serialized body: doctype, fonts, the 600px wrapper, the sender
 * signature and the mailing footer. It is the same document `buildFullHtml` emitted, split out
 * so the body can be serialized once and the shell built per recipient. The preheader is
 * emitted here rather than injected into `<body>` by string replacement.
 */

export interface EmailShellOptions {
  preheader?: string
  signature?: string
  unsubscribeHref: string
  postalAddress?: string
}

function preheaderHtml(preheader: string): string {
  if (!preheader.trim()) return ""
  return `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#ffffff;">${escapeHtmlText(preheader)}</div>`
}

function postalAddressHtml(postalAddress: string): string {
  const trimmed = postalAddress.trim()
  if (!trimmed) return ""
  const html = escapeHtmlText(trimmed).replace(/\r\n|\r|\n/g, "<br />")
  return `<p>${html}</p>`
}

export function buildEmailShell(bodyHtml: string, options: EmailShellOptions): string {
  const hiddenPreheader = preheaderHtml(options.preheader ?? "")
  const address = postalAddressHtml(options.postalAddress ?? "")
  const signature = options.signature ?? ""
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
    ${bodyHtml}
  </div>
  ${signature ? `<div style="padding: 16px 24px; border-top: 1px solid #e5e7eb;">${sanitizeEmailHtml(signature)}</div>` : ""}
  <div class="email-footer">
    ${address}
    <p>To unsubscribe, <a href="${escapeHtmlAttribute(options.unsubscribeHref)}">click here to send an unsubscribe request</a>.</p>
  </div>
</div>
</body>
</html>`
}
