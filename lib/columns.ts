export type ColumnChildType = "text" | "image" | "button"

export interface ColumnChildBlock {
  id: string
  type: ColumnChildType
  content: string
  props: Record<string, string>
}

export interface ColumnsContent {
  left: ColumnChildBlock[]
  right: ColumnChildBlock[]
}

const COLUMN_CHILD_TYPES = new Set<string>(["text", "image", "button"])

function isColumnChildType(value: string): value is ColumnChildType {
  return COLUMN_CHILD_TYPES.has(value)
}

function readProps(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {}
  const props: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") props[key] = entry
  }
  return props
}

function sanitizeColumnChildren(value: unknown): ColumnChildBlock[] {
  if (!Array.isArray(value)) return []
  const children: ColumnChildBlock[] = []
  for (const item of value) {
    if (!item || typeof item !== "object") continue
    const record = item as Record<string, unknown>
    if (typeof record.type !== "string" || !isColumnChildType(record.type)) continue
    if (typeof record.id !== "string" || typeof record.content !== "string") continue
    children.push({
      id: record.id,
      type: record.type,
      content: record.content,
      props: readProps(record.props),
    })
  }
  return children
}

export function emptyColumnsContent(): ColumnsContent {
  return { left: [], right: [] }
}

export function parseColumnsContent(content: string): ColumnsContent {
  try {
    const parsed = JSON.parse(content) as { left?: unknown; right?: unknown }
    return {
      left: sanitizeColumnChildren(parsed?.left),
      right: sanitizeColumnChildren(parsed?.right),
    }
  } catch {
    return emptyColumnsContent()
  }
}

export function serializeColumnsContent(content: ColumnsContent): string {
  return JSON.stringify({
    left: sanitizeColumnChildren(content.left),
    right: sanitizeColumnChildren(content.right),
  })
}

export function columnChildBlocks(content: string): ColumnChildBlock[] {
  const parsed = parseColumnsContent(content)
  return [...parsed.left, ...parsed.right]
}
