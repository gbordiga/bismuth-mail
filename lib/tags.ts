export function normalizeTag(value: string): string {
  return value.trim().replace(/\s+/g, " ")
}

export function parseTagsCell(value: string | undefined | null): string[] {
  if (!value) return []
  const seen = new Set<string>()
  const tags: string[] = []
  for (const part of value.split(";")) {
    const tag = normalizeTag(part)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  return tags
}

export function formatTagsCell(tags: readonly string[]): string {
  return parseTagsCell(tags.join(";")).join("; ")
}

export function mergeTagLists(existing: readonly string[], incoming: readonly string[]): string[] {
  return parseTagsCell([...existing, ...incoming].join(";"))
}

export function parseTagList(value: string): string[] {
  return parseTagsCell(value.replace(/,/g, ";"))
}
