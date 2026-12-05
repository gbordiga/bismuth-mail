import { escapeHtmlAttribute } from "@/lib/email-builder"

export function campaignUtmSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
  return slug || "campaign"
}

function decodeHtmlAttribute(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

function hasUtmParam(url: URL): boolean {
  for (const key of url.searchParams.keys()) {
    if (key.toLowerCase().startsWith("utm_")) return true
  }
  return false
}

export function applyUtm(html: string, campaignName: string, unsubscribeHref?: string): string {
  const campaign = campaignUtmSlug(campaignName)
  const unsubscribe = unsubscribeHref ? decodeHtmlAttribute(unsubscribeHref).trim() : ""

  return html.replace(/href\s*=\s*(["'])([\s\S]*?)\1/gi, (full, quote: string, rawHref: string) => {
    const href = decodeHtmlAttribute(rawHref).trim()
    if (!/^https?:\/\//i.test(href)) return full
    if (unsubscribe && href === unsubscribe) return full

    let url: URL
    try {
      url = new URL(href)
    } catch {
      return full
    }
    if (hasUtmParam(url)) return full

    url.searchParams.set("utm_source", "bismuth")
    url.searchParams.set("utm_medium", "email")
    url.searchParams.set("utm_campaign", campaign)
    return `href=${quote}${escapeHtmlAttribute(url.toString())}${quote}`
  })
}
