import { describe, expect, it } from "vitest"
import { applyUtm, campaignUtmSlug } from "@/lib/utm"

describe("campaignUtmSlug", () => {
  it("slugifies the campaign name and falls back when nothing remains", () => {
    expect(campaignUtmSlug("Spring Sale!")).toBe("spring-sale")
    expect(campaignUtmSlug("Café Launch")).toBe("cafe-launch")
    expect(campaignUtmSlug("   !!!  ")).toBe("campaign")
  })
})

describe("applyUtm", () => {
  const html = [
    '<a href="https://example.com/a">A</a>',
    '<a href="http://example.com/b?x=1">B</a>',
    '<a href="mailto:a@b.c">M</a>',
    '<a href="https://example.com/c?utm_source=keep">C</a>',
    '<a href="https://example.com/d#frag">D</a>',
    '<a href="https://example.com/unsub">U</a>',
    '<a href="/relative">R</a>',
  ].join("")

  it("adds static UTM params only to http(s) links that do not already have them", () => {
    const rewritten = applyUtm(html, "Spring Sale", "https://example.com/unsub")
    expect(rewritten).toContain(
      "https://example.com/a?utm_source=bismuth&amp;utm_medium=email&amp;utm_campaign=spring-sale",
    )
    expect(rewritten).toContain(
      "http://example.com/b?x=1&amp;utm_source=bismuth&amp;utm_medium=email&amp;utm_campaign=spring-sale",
    )
    expect(rewritten).toContain(
      "https://example.com/d?utm_source=bismuth&amp;utm_medium=email&amp;utm_campaign=spring-sale#frag",
    )
    expect(rewritten).toContain('href="mailto:a@b.c"')
    expect(rewritten).toContain('href="https://example.com/c?utm_source=keep"')
    expect(rewritten).toContain('href="https://example.com/unsub"')
    expect(rewritten).toContain('href="/relative"')
    expect(rewritten).not.toMatch(/mailto:[^"]*utm_/)
    expect(rewritten).not.toContain("utm_source=keep&amp;utm_medium")
  })
})
