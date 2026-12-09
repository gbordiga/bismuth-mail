import { describe, expect, it } from "vitest"
import { buildEmailShell } from "@/lib/email-shell"
import { findSplitMergeTokens, serializeEmailBody, serializeEmailDocument } from "@/lib/email-serialize"
import { contentWith, documentWith, fileAttachment, textNode, TINY_PNG } from "@/lib/__tests__/email-fixtures"
import type { ButtonNode, EmailNode, ImageNode } from "@/lib/email-document"

function imageNode(id: string, src = TINY_PNG): ImageNode {
  return { id, type: "image", attrs: { src, alt: "Logo", align: "center" } }
}

function buttonNode(id: string, text = "Go", href = "https://example.com"): ButtonNode {
  return {
    id,
    type: "button",
    attrs: {
      text,
      href,
      bgColor: "#ff0000",
      textColor: "#000000",
      radius: 6,
      paddingX: 28,
      paddingY: 12,
      align: "center",
      fontSize: 14,
      fontWeight: 600,
    },
  }
}

function body(nodes: EmailNode[], cidMode = false) {
  return serializeEmailBody(documentWith(...nodes), { cidMode }).html
}

describe("serializeEmailBody", () => {
  it("renders text inside the same padded div the block renderer emitted", () => {
    expect(body([textNode("t", "Hello world")])).toBe('<div style="padding: 8px 0;">Hello world</div>')
  })

  it("only adds alignment when the node asks for it, so the default markup does not drift", () => {
    expect(body([textNode("t", "Hi", { align: "center" })])).toContain("text-align: center")
    expect(body([textNode("t", "Hi")])).not.toContain("text-align")
  })

  it("omits a text node with nothing in it", () => {
    expect(body([textNode("t", "")])).toBe("")
  })

  it("escapes &, < and > in text and never touches braces", () => {
    expect(body([textNode("t", "A & B < C > D {{firstName}}")])).toContain(
      "A &amp; B &lt; C &gt; D {{firstName}}",
    )
  })

  it("keeps a merge token inside the mark it was typed in", () => {
    const html = body([
      {
        id: "t",
        type: "text",
        attrs: {},
        content: [{ type: "text", text: "{{firstName}}", marks: [{ type: "bold" }] }],
      },
    ])
    expect(html).toContain("<strong>{{firstName}}</strong>")
    expect(html).not.toContain("<strong>{{first</strong>")
  })

  it("nests marks in a stable order", () => {
    const html = body([
      {
        id: "t",
        type: "text",
        attrs: {},
        content: [
          {
            type: "text",
            text: "both",
            marks: [{ type: "italic" }, { type: "bold" }],
          },
        ],
      },
    ])
    expect(html).toContain("<strong><em>both</em></strong>")
  })

  it("keeps a link mark and its token intact", () => {
    const html = body([
      {
        id: "t",
        type: "text",
        attrs: {},
        content: [
          {
            type: "text",
            text: "Hi",
            marks: [{ type: "link", attrs: { href: "https://example.com/{{firstName}}" } }],
          },
        ],
      },
    ])
    expect(html).toContain('<a href="https://example.com/{{firstName}}">Hi</a>')
  })

  it("renders a heading with the tag the sanitizer already allows", () => {
    const html = body([
      {
        id: "h",
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Title" }],
      },
    ])
    expect(html).toContain("<h2")
    expect(html).toContain("Title")
  })

  it("renders an image with alt text and a data URL when not sending", () => {
    const html = body([imageNode("hero")])
    expect(html).toContain(`src="${TINY_PNG}"`)
    expect(html).toContain('alt="Logo"')
    expect(html).toContain("text-align: center")
    expect(html).toContain("max-width: 100%")
  })

  it("points an uploaded image at its cid part when sending", () => {
    const html = body([imageNode("hero")], true)
    expect(html).toContain('src="cid:img-hero"')
    expect(html).not.toContain("data:image/png")
  })

  it("leaves a remote image URL alone even when sending", () => {
    const html = body([imageNode("remote", "https://example.com/a.png")], true)
    expect(html).toContain('src="https://example.com/a.png"')
  })

  it("renders a button with its colours and padding inline", () => {
    const html = body([buttonNode("go")])
    expect(html).toContain('<a href="https://example.com"')
    expect(html).toContain("padding: 12px 28px")
    expect(html).toContain("#ff0000")
    expect(html).toContain("#000000")
    expect(html).toContain("display: inline-block")
  })

  it("escapes a quote in a button href so it cannot break out of the attribute", () => {
    const html = body([buttonNode("go", "Click", 'https://example.com/" onclick="alert(1)')])
    expect(html).toContain("&quot; onclick=&quot;alert(1)")
    expect(html).not.toContain('onclick="alert')
  })

  it("renders an <hr> divider", () => {
    const html = body([
      { id: "d", type: "divider", attrs: { thickness: 3, color: "#000", widthPercent: 100, align: "center" } },
    ])
    expect(html).toContain("<hr")
    expect(html).toContain("3px solid #000")
  })

  it("renders a spacer as a fixed-height row", () => {
    const html = body([{ id: "s", type: "spacer", attrs: { height: 32 } }])
    expect(html).toContain("height: 32px")
    expect(html).toContain("&nbsp;")
  })

  it("sanitizes a raw HTML node instead of trusting it", () => {
    const html = body([{ id: "raw", type: "rawHtml", attrs: { html: "<p>Safe</p><script>alert(1)</script>" } }])
    expect(html).toContain("Safe")
    expect(html).not.toContain("<script")
  })

  it("does not render an empty image node", () => {
    expect(body([{ id: "empty", type: "image", attrs: { src: "", alt: "", align: "center" } }])).toBe("")
  })
})

describe("rows and columns", () => {
  it("uses a presentation table with percentage cells, not flex or grid", () => {
    const html = body([
      {
        id: "row",
        type: "row",
        attrs: { gap: 16 },
        content: [
          { id: "left", type: "column", attrs: { width: 50 }, content: [textNode("l", "Left")] },
          { id: "right", type: "column", attrs: { width: 50 }, content: [textNode("r", "Right")] },
        ],
      },
    ])
    expect(html).toContain('<table role="presentation"')
    expect(html).toContain('width="50%"')
    expect(html).toContain("width:50%")
    expect(html).toContain("vertical-align:top")
    expect(html).toContain("Left")
    expect(html).toContain("Right")
    expect(html).not.toMatch(/display:\s*flex/)
    expect(html).not.toMatch(/display:\s*grid/)
    expect(html.match(/<table/g)?.length).toBe(1)
  })

  it("expresses unequal widths, which the old 50/50 block could not", () => {
    const html = body([
      {
        id: "row",
        type: "row",
        attrs: {},
        content: [
          { id: "left", type: "column", attrs: { width: 30 }, content: [textNode("l", "Left")] },
          { id: "right", type: "column", attrs: { width: 70 }, content: [textNode("r", "Right")] },
        ],
      },
    ])
    expect(html).toContain('width="30%"')
    expect(html).toContain('width="70%"')
  })

  it("drops a row whose columns are all empty", () => {
    const html = body([
      {
        id: "row",
        type: "row",
        attrs: {},
        content: [
          { id: "left", type: "column", attrs: { width: 50 }, content: [textNode("l", "")] },
          { id: "right", type: "column", attrs: { width: 50 }, content: [] },
        ],
      },
    ])
    expect(html).toBe("")
  })

  it("wraps a section's children in one padded div", () => {
    const html = body([
      {
        id: "section",
        type: "section",
        attrs: { paddingX: 10, paddingY: 20, backgroundColor: "#ffffff" },
        content: [textNode("t", "Inside")],
      },
    ])
    expect(html).toContain("padding: 20px 10px")
    expect(html).toContain("background-color: #ffffff")
    expect(html).toContain("Inside")
  })

  it("finds images nested inside a column", () => {
    const content = contentWith([
      {
        id: "row",
        type: "row",
        attrs: {},
        content: [{ id: "col", type: "column", attrs: { width: 100 }, content: [imageNode("nested")] }],
      },
    ])
    expect(serializeEmailDocument(content, { cidMode: true }).html).toContain('src="cid:img-nested"')
  })

  it("never emits attachment files into the body", () => {
    const content = contentWith([textNode("t", "Hi")], [fileAttachment()])
    expect(serializeEmailDocument(content, { cidMode: true }).html).not.toContain("data:application/pdf")
  })
})

describe("split merge tokens", () => {
  it("warns when a token is cut off before the next tag", () => {
    const content = documentWith({
      id: "t",
      type: "text",
      attrs: {},
      content: [
        { type: "text", text: "{{first", marks: [{ type: "bold" }] },
        { type: "text", text: "Name}}", marks: [{ type: "bold" }] },
      ],
    })
    const result = serializeEmailBody(content, { cidMode: false })
    // The typed model lets this happen, so the serializer is the cheap detector for it.
    expect(result.warnings.length).toBeGreaterThan(0)
    expect(result.warnings[0]).toContain("{{")
  })

  it("stays quiet for a whole token and warns about one that never closes", () => {
    expect(findSplitMergeTokens("Hi {{firstName}}")).toEqual([])
    // An open brace in prose is exactly what the warning exists for: it may be a typo, so it
    // is reported rather than refused.
    expect(findSplitMergeTokens("A {{ brace in prose")).toHaveLength(1)
  })
})

describe("buildEmailShell", () => {
  const options = { unsubscribeHref: "mailto:unsub@test.com", preheader: "See {{firstName}}" }

  it("produces a complete document", () => {
    const html = buildEmailShell("<p>Body</p>", options)
    expect(html).toContain("<!DOCTYPE html>")
    expect(html).toContain("</html>")
    expect(html).toContain("email-wrapper")
    expect(html).toContain("<p>Body</p>")
  })

  it("emits the hidden preheader inside the body, before the content", () => {
    const html = buildEmailShell("<p>Body</p>", options)
    expect(html).toContain("display:none")
    expect(html).toContain("See {{firstName}}")
    expect(html.indexOf("See {{firstName}}")).toBeLessThan(html.indexOf("<p>Body</p>"))
  })

  it("escapes markup in the preheader", () => {
    const html = buildEmailShell("<p>Body</p>", { ...options, preheader: "<script>alert(1)</script>" })
    expect(html).toContain("&lt;script&gt;")
    expect(html).not.toContain("<script>")
  })

  it("shows the postal address above the unsubscribe link", () => {
    const html = buildEmailShell("<p>Body</p>", { ...options, postalAddress: "1 Main St\nTown" })
    expect(html).toContain("1 Main St<br />Town")
    expect(html.indexOf("1 Main St")).toBeLessThan(html.indexOf("unsubscribe"))
  })

  it("omits a blank preheader and postal address", () => {
    const html = buildEmailShell("<p>Body</p>", { unsubscribeHref: "mailto:unsub@test.com", preheader: "  ", postalAddress: " " })
    expect(html).not.toContain("display:none")
    expect(html).not.toContain("1 Main")
  })

  it("includes the sender signature only when there is one", () => {
    expect(buildEmailShell("<p>Body</p>", { ...options, signature: "<p>Best, Team</p>" })).toContain("Best, Team")
    expect(buildEmailShell("<p>Body</p>", options)).not.toContain("Best, Team")
  })

  it("keeps the wrapper, footer, and inline style block the previous renderer emitted", () => {
    const html = buildEmailShell("<p>Body</p>", options)
    expect(html).toContain(".email-wrapper { max-width: 600px;")
    expect(html).toContain("To unsubscribe, <a href=\"mailto:unsub@test.com\">")
    expect(html).toContain("Arial, Helvetica, sans-serif")
    expect(html).not.toContain("fonts.googleapis.com")
  })
})
