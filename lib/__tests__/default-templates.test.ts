import { describe, expect, it } from "vitest"
import { parseColumnsContent } from "@/lib/columns"
import { DEFAULT_TEMPLATE_SEEDS, isStandardTemplateContent, missingTemplateSeeds } from "@/lib/default-templates"
import { parseCampaignBlocks, renderCampaignHtml } from "@/lib/preview"

const NAMES = ["Evening note", "Field notebook", "North room", "Week's margin"]
const STANDARD_TYPES = new Set(["text", "image", "button", "divider", "columns"])

describe("default template seeds", () => {
  it("keeps a stable list of standard blocks and inserts only missing names", () => {
    expect(DEFAULT_TEMPLATE_SEEDS.map((seed) => seed.name)).toEqual(NAMES)
    expect(missingTemplateSeeds(NAMES)).toEqual([])
    expect(missingTemplateSeeds(["Evening note", "North room"]).map((seed) => seed.name)).toEqual([
      "Field notebook",
      "Week's margin",
    ])
    expect(missingTemplateSeeds([])).toEqual(DEFAULT_TEMPLATE_SEEDS)

    for (const seed of DEFAULT_TEMPLATE_SEEDS) {
      expect(seed.subject.trim()).not.toBe("")
      expect(seed.preheader.trim()).not.toBe("")
      expect(isStandardTemplateContent(seed.htmlContent)).toBe(true)
      const blocks = parseCampaignBlocks(seed.htmlContent)
      expect(blocks.every((block) => STANDARD_TYPES.has(block.type))).toBe(true)
      expect(seed.htmlContent).not.toContain('"attachment"')
      expect(seed.htmlContent).not.toContain('"html"')
      expect(seed.htmlContent).not.toContain('"section"')
    }
  })

  it("renders the invitation image as an image block", () => {
    const invite = DEFAULT_TEMPLATE_SEEDS.find((seed) => seed.name === "North room")
    expect(invite).toBeDefined()
    const blocks = parseCampaignBlocks(invite!.htmlContent)
    expect(blocks.map((block) => block.type)).toEqual(["image", "text", "button"])
    const html = renderCampaignHtml({
      blocks,
      signature: "",
      unsubscribeHref: "mailto:unsub@example.com",
      contact: { email: "ada@example.com", firstName: "Ada", lastName: "Lovelace", customData: {} },
      preheader: invite!.preheader,
      preview: true,
    })

    expect(html).toContain('src="/templates/north-room.png"')
    expect(html).not.toContain("background-image")
    expect(html).not.toContain('background="')
    expect(html).toContain("Save a seat")
    expect(html).toContain("Twenty chairs")
    expect(html).toContain("Twenty seats")
  })

  it("keeps the other three layouts as editable blocks", () => {
    const byName = Object.fromEntries(DEFAULT_TEMPLATE_SEEDS.map((seed) => [seed.name, seed]))

    const note = parseCampaignBlocks(byName["Evening note"].htmlContent)
    expect(note.map((block) => block.type)).toEqual(["image", "text"])
    expect(note[0].content).toBe("/templates/paper-grain.png")

    const product = parseCampaignBlocks(byName["Field notebook"].htmlContent)
    expect(product.map((block) => block.type)).toEqual(["columns"])
    const columns = parseColumnsContent(product[0].content)
    expect(columns.left.map((child) => child.type)).toEqual(["text", "button"])
    expect(columns.right.map((child) => child.type)).toEqual(["image"])
    expect(columns.right[0].content).toBe("/templates/field-mark.png")

    const digest = parseCampaignBlocks(byName["Week's margin"].htmlContent)
    expect(digest.map((block) => block.type)).toEqual(["text", "divider", "button"])
    const digestHtml = renderCampaignHtml(renderInput(digest, byName["Week's margin"].preheader))
    expect(digestHtml).toContain("<hr")
    expect(digestHtml).toContain("Read the archive")
  })
})

function renderInput(blocks: ReturnType<typeof parseCampaignBlocks>, preheader: string) {
  return {
    blocks,
    signature: "",
    unsubscribeHref: "mailto:unsub@example.com",
    contact: { email: "ada@example.com", firstName: "Ada", lastName: "Lovelace", customData: {} },
    preheader,
    preview: true,
  }
}
