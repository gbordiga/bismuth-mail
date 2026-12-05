import { parseColumnsContent, serializeColumnsContent } from "@/lib/columns"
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
