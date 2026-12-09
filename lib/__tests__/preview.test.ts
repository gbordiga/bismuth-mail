import { describe, expect, it } from "vitest"
import {
  buildCampaignPreviewHtml,
  buildCampaignPreviewPreheader,
  buildCampaignPreviewSubject,
  campaignDocumentWarnings,
  renderCampaignHtml,
} from "@/lib/preview"
import { contentWith, documentWith, textNode } from "@/lib/__tests__/email-fixtures"
import type { EmailNode } from "@/lib/email-document"

function buttonNode(id: string, href: string): EmailNode {
  return {
    id,
    type: "button",
    attrs: {
      text: "Go",
      href,
      bgColor: "#3b82f6",
      textColor: "#ffffff",
      radius: 6,
      paddingX: 28,
      paddingY: 12,
      align: "center",
      fontSize: 14,
      fontWeight: 600,
    },
  }
}

describe("buildCampaignPreviewSubject", () => {
  it("resolves merge fields with the sample contact", () => {
    expect(buildCampaignPreviewSubject("Hello {{firstName}}")).toBe("Hello John")
  })

  it("resolves merge fields with a real contact", () => {
    expect(
      buildCampaignPreviewSubject("Hi {{firstName}}", {
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
        customData: {},
      }),
    ).toBe("Hi Ada")
  })
})

describe("renderCampaignHtml", () => {
  it("resolves merge fields in the preheader and then adds UTM parameters", () => {
    const html = renderCampaignHtml({
      content: contentWith([buttonNode("go", "https://example.com/{{firstName}}")]),
      signature: "",
      unsubscribeHref: "mailto:unsub@example.com?subject=UNSUBSCRIBE",
      contact: { email: "ada@example.com", firstName: "Ada", lastName: "Lovelace", customData: {} },
      preheader: "Hello {{firstName}}",
      postalAddress: "1 Main St",
      utmEnabled: true,
      campaignName: "Spring Sale",
    })

    expect(html).toContain("Hello Ada")
    expect(html).toContain("1 Main St")
    expect(html).toContain("https://example.com/Ada?utm_source=bismuth")
    expect(html).toContain("utm_medium=email")
    expect(html).toContain("utm_campaign=spring-sale")
    expect(html).toContain("mailto:unsub@example.com?subject=UNSUBSCRIBE")
    expect(html).not.toMatch(/mailto:[^"]*utm_/)
  })

  it("swaps an uploaded image for its cid part on send and keeps the data URL in preview", () => {
    const content = contentWith([
      {
        id: "hero",
        type: "image",
        attrs: {
          src: "data:image/png;base64,iVBORw0KGgo=",
          alt: "Logo",
          align: "center",
          filename: "logo.png",
        },
      },
    ])
    const send = renderCampaignHtml({
      content,
      signature: "",
      unsubscribeHref: "mailto:unsub@example.com",
      contact: { email: "ada@example.com", firstName: "Ada", lastName: "L", customData: {} },
    })
    const preview = buildCampaignPreviewHtml({
      content,
      signature: "",
      unsubscribeEmail: "unsub@example.com",
    })

    expect(send).toContain('src="cid:img-hero"')
    expect(preview).toContain("data:image/png;base64")
    expect(preview).not.toContain("cid:img-hero")
  })

  it("renders a full HTML document as written in html mode", () => {
    const html = renderCampaignHtml({
      content: contentWith([]),
      signature: "",
      unsubscribeHref: "mailto:unsub@example.com",
      contact: { email: "ada@example.com", firstName: "Ada", lastName: "L", customData: {} },
      templateMode: "html",
      templateHtml:
        '<html><body><table width="700"><tr><td>Own layout</td></tr></table><a href="{{unsubscribe_url}}">Leave</a></body></html>',
    })
    expect(html).toContain("Own layout")
    expect(html).not.toContain("email-wrapper")
  })
})

describe("buildCampaignPreviewPreheader", () => {
  it("shows merge fields as inbox text", () => {
    expect(
      buildCampaignPreviewPreheader("Hello {{firstName}}", {
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).toBe("Hello Ada")
  })
})

describe("campaignDocumentWarnings", () => {
  it("reports a token divided across two nodes", () => {
    const content = documentWith({
      id: "t",
      type: "text",
      attrs: {},
      content: [
        { type: "text", text: "{{first", marks: [{ type: "bold" }] },
        { type: "text", text: "Name}}", marks: [{ type: "bold" }] },
      ],
    })
    expect(campaignDocumentWarnings(content).length).toBeGreaterThan(0)
  })

  it("says nothing about a whole token", () => {
    expect(campaignDocumentWarnings(documentWith(textNode("t", "Hi {{firstName}}")))).toEqual([])
  })
})
