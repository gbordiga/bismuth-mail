import { parseColumnsContent, serializeColumnsContent } from "@/lib/columns"
import { db } from "@/lib/db"
import { DEFAULT_TEMPLATE_SEEDS, isStandardTemplateContent, missingTemplateSeeds } from "@/lib/default-templates"
import type { EditorBlock } from "@/lib/email-builder"

export function blocksForTemplate(blocks: EditorBlock[]): EditorBlock[] {
  return blocks
    .filter((block) => block.type !== "attachment")
    .map((block) => {
      if (block.type !== "columns") return block
      const columns = parseColumnsContent(block.content)
      return {
        ...block,
        content: serializeColumnsContent(columns),
      }
    })
}

let seeding: Promise<void> | null = null

export async function ensureDefaultTemplates(): Promise<void> {
  if (!seeding) {
    seeding = db
      .transaction("rw", db.templates, async () => {
        const existing = await db.templates.toArray()
        for (const template of existing) {
          if (template.id == null || isStandardTemplateContent(template.htmlContent)) continue
          const seed = DEFAULT_TEMPLATE_SEEDS.find((item) => item.name === template.name)
          if (!seed) continue
          await db.templates.update(template.id, {
            subject: seed.subject,
            preheader: seed.preheader,
            htmlContent: seed.htmlContent,
          })
        }
        const missing = missingTemplateSeeds(existing.map((template) => template.name))
        if (missing.length === 0) return
        const now = Date.now()
        await db.templates.bulkAdd(
          missing.map((template, index) => ({
            ...template,
            createdAt: new Date(now + (missing.length - index)),
          })),
        )
      })
      .finally(() => {
        seeding = null
      })
  }
  await seeding
}
