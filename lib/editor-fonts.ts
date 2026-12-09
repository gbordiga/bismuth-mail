/** Faces that ship with mail clients. No webfonts: the composer and the sent HTML use the same stack. */
export type EditorFont = {
  id: string
  label: string
  /** CSS font-family for the picker and the message */
  family: string
  kind: "default" | "sans" | "serif" | "mono"
}

export const EDITOR_FONTS: readonly EditorFont[] = [
  { id: "default", label: "Arial", family: "Arial, Helvetica, sans-serif", kind: "default" },
  { id: "helvetica", label: "Helvetica", family: "Helvetica, Arial, sans-serif", kind: "sans" },
  { id: "verdana", label: "Verdana", family: "Verdana, Geneva, sans-serif", kind: "sans" },
  { id: "tahoma", label: "Tahoma", family: "Tahoma, Verdana, sans-serif", kind: "sans" },
  { id: "trebuchet", label: "Trebuchet MS", family: "'Trebuchet MS', Helvetica, sans-serif", kind: "sans" },
  { id: "georgia", label: "Georgia", family: "Georgia, serif", kind: "serif" },
  { id: "times", label: "Times New Roman", family: "'Times New Roman', Times, serif", kind: "serif" },
  { id: "courier", label: "Courier New", family: "'Courier New', Courier, monospace", kind: "mono" },
] as const

/** Stack written into outbound HTML. Same string the composer paints. */
export function emailFontFamily(font: EditorFont): string {
  return font.family
}

/** Face name execCommand('fontName') understands. */
export function editorFontFace(font: EditorFont): string {
  return font.label
}

export function editorFontById(id: string): EditorFont {
  return EDITOR_FONTS.find((font) => font.id === id) ?? EDITOR_FONTS[0]!
}

export function matchEditorFont(raw: string | null | undefined): EditorFont | null {
  if (!raw) return null
  const normalized = raw.replace(/['"]/g, "").toLowerCase()
  for (const font of EDITOR_FONTS) {
    const primary = font.family.split(",")[0]?.replace(/['"]/g, "").trim().toLowerCase()
    if (primary && normalized.includes(primary)) return font
    if (normalized.includes(font.label.toLowerCase())) return font
  }
  return null
}
