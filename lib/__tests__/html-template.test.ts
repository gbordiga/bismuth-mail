import { describe, expect, it } from "vitest"
import {
  DEFAULT_HTML_TEMPLATE,
  applyTemplatePlaceholders,
  buildTemplateHtml,
  missingTemplatePlaceholders,
  sanitizeTemplateDocument,
} from "@/lib/html-template"
import { buildCampaignPreviewHtml, renderCampaignHtml } from "@/lib/preview"
import { contentWith, textNode } from "@/lib/__tests__/email-fixtures"

const values = {
  unsubscribeUrl: "mailto:unsub@example.com?subject=UNSUBSCRIBE",
  preheader: "Spring sale inside",
  postalAddress: "1 Main St\nTown",
  campaignName: "Spring <launch>",
}

describe("applyTemplatePlaceholders", () => {
  it("substitutes all four placeholders", () => {
    const html = applyTemplatePlaceholders(
      `<p>{{campaign_name}}</p><a href="{{unsubscribe_url}}">x</a><p>{{postal_address}}</p>{{preheader}}`,
      values,
    )
    expect(html).toContain("Spring &lt;launch&gt;")
    expect(html).toContain('href="mailto:unsub@example.com?subject=UNSUBSCRIBE"')
    expect(html).toContain("1 Main St<br />Town")
    expect(html).toContain("Spring sale inside")
  })

  it("escapes a value that would otherwise break out of an attribute", () => {
    const html = applyTemplatePlaceholders(`<a href="{{unsubscribe_url}}">x</a>`, {
      ...values,
      unsubscribeUrl: 'mailto:x@y.com" onmouseover="alert(1)',
    })
    expect(html).not.toContain('onmouseover="alert')
    expect(html).toContain("&quot; onmouseover=&quot;alert(1)")
  })

  it("escapes markup in a name instead of rendering it", () => {
    const html = applyTemplatePlaceholders("<p>{{campaign_name}}</p>", {
      ...values,
      campaignName: "<script>alert(1)</script>",
    })
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")
  })

  it("replaces every occurrence, not just the first", () => {
    const html = applyTemplatePlaceholders("{{campaign_name}}/{{campaign_name}}", {
      ...values,
      campaignName: "X",
    })
    expect(html).toBe("X/X")
  })

  it("leaves an empty preheader and address blank rather than inserting markup", () => {
    const html = applyTemplatePlaceholders("<p>{{preheader}}</p><p>{{postal_address}}</p>", {
      unsubscribeUrl: "mailto:u@example.com",
      preheader: "   ",
      postalAddress: "",
      campaignName: "",
    })
    expect(html).toBe("<p></p><p></p>")
  })
})

describe("sanitizeTemplateDocument", () => {
  it("keeps layout tables, inline styles and a <style> block", () => {
    const html = sanitizeTemplateDocument(
      `<!DOCTYPE html><html><head><style>.a{color:#000}</style></head><body><table width="600" style="width:600px"><tr><td align="center" bgcolor="#fff">Hi</td></tr></table></body></html>`,
    )
    expect(html).toContain("<style>")
    expect(html).toContain("<table")
    expect(html).toContain('width="600"')
    expect(html).toContain("bgcolor")
  })

  it("strips scripts, event handlers, iframes and forms", () => {
    const html = sanitizeTemplateDocument(
      `<body><p onclick="alert(1)">Safe</p><script>alert(1)</script><iframe src="https://x"></iframe><form><input name="a"></form></body>`,
    )
    expect(html).toContain("Safe")
    expect(html).not.toContain("<script")
    expect(html).not.toContain("onclick")
    expect(html).not.toContain("<iframe")
    expect(html).not.toContain("<form")
  })
})

describe("buildTemplateHtml", () => {
  it("returns the operator's document instead of a 600px wrapper", () => {
    const source = `<html><body><table width="700"><tr><td>Own layout</td></tr></table><a href="{{unsubscribe_url}}">Leave</a></body></html>`
    const html = buildTemplateHtml(source, values)
    expect(html).toContain("Own layout")
    expect(html).toContain('width="700"')
    // No injected footer or wrapper from the block renderer.
    expect(html).not.toContain("email-wrapper")
    expect(html).not.toContain("click here to send an unsubscribe request")
  })

  it("exposes the placeholders a document is missing", () => {
    expect(missingTemplatePlaceholders(DEFAULT_HTML_TEMPLATE)).toEqual([])
    expect(missingTemplatePlaceholders("<p>No placeholders</p>")).toEqual([
      "unsubscribe_url",
      "preheader",
      "postal_address",
      "campaign_name",
    ])
  })
})

describe("renderCampaignHtml in html mode", () => {
  it("uses the template and still resolves per-contact merge fields", () => {
    const html = renderCampaignHtml({
      content: contentWith([]),
      signature: "",
      unsubscribeHref: "mailto:unsub@example.com",
      contact: { email: "ada@example.com", firstName: "Ada", lastName: "L", customData: {} },
      templateMode: "html",
      templateHtml: `<html><body><p>Hello {{firstName}}</p><a href="{{unsubscribe_url}}">Leave</a></body></html>`,
      campaignName: "Spring",
    })
    expect(html).toContain("Hello Ada")
    expect(html).toContain('href="mailto:unsub@example.com"')
    expect(html).not.toContain("{{firstName}}")
  })

  it("escapes a contact's own data so a name cannot inject markup", () => {
    const html = renderCampaignHtml({
      content: contentWith([]),
      signature: "",
      unsubscribeHref: "mailto:unsub@example.com",
      contact: { email: "x@example.com", firstName: "<img src=x onerror=alert(1)>", lastName: "", customData: {} },
      templateMode: "html",
      templateHtml: "<html><body><p>{{firstName}}</p></body></html>",
    })
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
  })

  it("still builds a wrapped document in document mode", () => {
    const html = renderCampaignHtml({
      content: contentWith([textNode("1", "Block body")]),
      signature: "Best, Team",
      unsubscribeHref: "mailto:unsub@example.com",
      contact: { email: "ada@example.com", firstName: "Ada", lastName: "L", customData: {} },
    })
    expect(html).toContain("Block body")
    expect(html).toContain("email-wrapper")
    expect(html).toContain("Best, Team")
  })

  it("renders a preview from an html template", () => {
    const html = buildCampaignPreviewHtml({
      content: contentWith([]),
      signature: "",
      unsubscribeEmail: "unsub@example.com",
      templateMode: "html",
      templateHtml: "<html><body><p>{{campaign_name}} for {{firstName}}</p></body></html>",
      campaignName: "Spring",
    })
    expect(html).toContain("Spring for John")
  })
})
