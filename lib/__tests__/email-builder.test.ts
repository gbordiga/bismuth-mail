import { describe, it, expect } from "vitest"
import { escapeHtmlAttribute, isEmptyEditorHtml, sanitizeEditorHtml, sanitizeEmailHtml } from "@/lib/email-builder"

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

describe("escapeHtmlAttribute", () => {
  it("escapes quotes and angle brackets", () => {
    expect(escapeHtmlAttribute('a"b<c>&')).toBe("a&quot;b&lt;c&gt;&amp;")
  })
})

describe("isEmptyEditorHtml", () => {
  it("treats blank markup and the legacy seed as empty", () => {
    expect(isEmptyEditorHtml("")).toBe(true)
    expect(isEmptyEditorHtml("<p><br></p>")).toBe(true)
    expect(isEmptyEditorHtml("<p>&nbsp;</p>")).toBe(true)
    expect(isEmptyEditorHtml("<p>Write your text here...</p>")).toBe(true)
  })

  it("keeps image-only and table-only markup", () => {
    expect(isEmptyEditorHtml(`<img src="${TINY_PNG}" alt="" />`)).toBe(false)
    expect(isEmptyEditorHtml("<p><img src='https://example.com/a.png'></p>")).toBe(false)
    expect(isEmptyEditorHtml("<table><tr><td></td></tr></table>")).toBe(false)
    expect(isEmptyEditorHtml("<TABLE><TR><TD></TD></TR></TABLE>")).toBe(false)
  })

  it("keeps ordinary visible text", () => {
    expect(isEmptyEditorHtml("<p>Hello</p>")).toBe(false)
  })

  it("collapses nested empty tags without leftover markup", () => {
    expect(isEmptyEditorHtml("<script></script>")).toBe(true)
    expect(isEmptyEditorHtml("<<script></script>")).toBe(true)
    expect(isEmptyEditorHtml("<<p>></p>")).toBe(true)
  })
})

describe("sanitizeEditorHtml", () => {
  it("preserves tables, styles, and base64 images", () => {
    const html = sanitizeEditorHtml(
      `<p>Hi</p><table cellpadding="4" style="width:100%"><tr><td>A</td><td><img src="${TINY_PNG}" alt="dot" /></td></tr></table>`,
    )
    expect(html).toContain("<table")
    expect(html).toContain("cellpadding")
    expect(html).toContain("width:100%")
    expect(html).toContain("data:image/png;base64")
    expect(html).toContain('alt="dot"')
    expect(html).toContain(">A</td>")
  })

  it("still strips scripts and event handlers", () => {
    const html = sanitizeEditorHtml(
      `<p onclick="alert(1)">Safe</p><img src="${TINY_PNG}" onerror="alert(1)" alt="dot" /><script>alert(1)</script>`,
    )
    expect(html).toContain("Safe")
    expect(html).toContain("data:image/png;base64")
    expect(html).not.toContain("onclick")
    expect(html).not.toContain("onerror")
    expect(html).not.toContain("<script")
  })
})

describe("sanitizeEmailHtml", () => {
  it("keeps layout markup and drops scripts", () => {
    const html = sanitizeEmailHtml(`<table><tr><td>pasted</td></tr></table><script>alert(1)</script>`)
    expect(html).toContain("<table>")
    expect(html).not.toContain("<script")
  })
})
