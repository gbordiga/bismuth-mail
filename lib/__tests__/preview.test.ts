import { describe, expect, it } from "vitest"
import { buildCampaignPreviewPreheader, buildCampaignPreviewSubject, renderCampaignHtml } from "@/lib/preview"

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
      blocks: [
        {
          id: "go",
          type: "button",
          content: "Go",
          props: { href: "https://example.com/{{firstName}}" },
        },
      ],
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
