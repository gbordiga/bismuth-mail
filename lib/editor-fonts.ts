/** Curated modern free fonts (OFL / Google Fonts) for the compose editor. */
export type EditorFont = {
  id: string
  label: string
  /** CSS font-family written into message HTML and the picker */
  family: string
  kind: "default" | "sans" | "serif" | "mono"
  /** Google Fonts family name — omit for system default */
  google?: string
  /** next/font CSS variable set on <body> for in-app preview */
  cssVar?: string
}

export const EDITOR_FONTS: readonly EditorFont[] = [
  {
    id: "default",
    label: "System",
    family: "var(--font-plex-sans), 'IBM Plex Sans', system-ui, sans-serif",
    kind: "default",
  },
  {
    id: "inter",
    label: "Inter",
    family: "var(--font-editor-inter), Inter, system-ui, sans-serif",
    kind: "sans",
    google: "Inter",
    cssVar: "--font-editor-inter",
  },
  {
    id: "dm-sans",
    label: "DM Sans",
    family: "var(--font-editor-dm-sans), 'DM Sans', system-ui, sans-serif",
    kind: "sans",
    google: "DM Sans",
    cssVar: "--font-editor-dm-sans",
  },
  {
    id: "outfit",
    label: "Outfit",
    family: "var(--font-editor-outfit), Outfit, system-ui, sans-serif",
    kind: "sans",
    google: "Outfit",
    cssVar: "--font-editor-outfit",
  },
  {
    id: "space-grotesk",
    label: "Space Grotesk",
    family: "var(--font-editor-space-grotesk), 'Space Grotesk', system-ui, sans-serif",
    kind: "sans",
    google: "Space Grotesk",
    cssVar: "--font-editor-space-grotesk",
  },
  {
    id: "source-serif",
    label: "Source Serif",
    family: "var(--font-editor-source-serif), 'Source Serif 4', Georgia, serif",
    kind: "serif",
    google: "Source Serif 4",
    cssVar: "--font-editor-source-serif",
  },
  {
    id: "lora",
    label: "Lora",
    family: "var(--font-editor-lora), Lora, Georgia, serif",
    kind: "serif",
    google: "Lora",
    cssVar: "--font-editor-lora",
  },
  {
    id: "literata",
    label: "Literata",
    family: "var(--font-editor-literata), Literata, Georgia, serif",
    kind: "serif",
    google: "Literata",
    cssVar: "--font-editor-literata",
  },
  {
    id: "fraunces",
    label: "Fraunces",
    family: "var(--font-fraunces), Fraunces, Georgia, serif",
    kind: "serif",
    google: "Fraunces",
    cssVar: "--font-fraunces",
  },
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    family: "var(--font-editor-jetbrains), 'JetBrains Mono', ui-monospace, monospace",
    kind: "mono",
    google: "JetBrains Mono",
    cssVar: "--font-editor-jetbrains",
  },
  {
    id: "source-code",
    label: "Source Code",
    family: "var(--font-editor-source-code), 'Source Code Pro', ui-monospace, monospace",
    kind: "mono",
    google: "Source Code Pro",
    cssVar: "--font-editor-source-code",
  },
] as const

/** Stacks safe for outbound email HTML (no CSS variables). */
export function emailFontFamily(font: EditorFont): string {
  switch (font.id) {
    case "default":
      return "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
    case "inter":
      return "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif"
    case "dm-sans":
      return "'DM Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
    case "outfit":
      return "Outfit, system-ui, -apple-system, 'Segoe UI', sans-serif"
    case "space-grotesk":
      return "'Space Grotesk', system-ui, -apple-system, 'Segoe UI', sans-serif"
    case "source-serif":
      return "'Source Serif 4', Georgia, 'Times New Roman', serif"
    case "lora":
      return "Lora, Georgia, 'Times New Roman', serif"
    case "literata":
      return "Literata, Georgia, 'Times New Roman', serif"
    case "fraunces":
      return "Fraunces, Georgia, 'Times New Roman', serif"
    case "jetbrains-mono":
      return "'JetBrains Mono', ui-monospace, Consolas, monospace"
    case "source-code":
      return "'Source Code Pro', ui-monospace, Consolas, monospace"
    default:
      return font.family
  }
}

/** Google Fonts CSS2 URL covering every curated webfont. */
export function editorFontsStylesheetUrl(): string {
  const families = [
    "IBM Plex Sans",
    ...new Set(
      EDITOR_FONTS.map((font) => font.google).filter((name): name is string => Boolean(name)),
    ),
  ]
  const query = families
    .map((name) => {
      const encoded = name.replace(/ /g, "+")
      if (name === "Lora" || name === "Literata" || name === "Source Serif 4" || name === "Fraunces") {
        return `family=${encoded}:ital,wght@0,400;0,600;1,400`
      }
      if (name.includes("Mono") || name === "Source Code Pro") {
        return `family=${encoded}:wght@400;600`
      }
      return `family=${encoded}:wght@400;500;600`
    })
    .join("&")
  return `https://fonts.googleapis.com/css2?${query}&display=swap`
}

export function editorFontById(id: string): EditorFont {
  return EDITOR_FONTS.find((font) => font.id === id) ?? EDITOR_FONTS[0]!
}

/** Match a computed or face value back to a curated font when possible. */
export function matchEditorFont(raw: string | null | undefined): EditorFont | null {
  if (!raw) return null
  const normalized = raw.replace(/['"]/g, "").toLowerCase()
  for (const font of EDITOR_FONTS) {
    if (font.google && normalized.includes(font.google.toLowerCase())) return font
    const primary = emailFontFamily(font).split(",")[0]?.replace(/['"]/g, "").trim().toLowerCase()
    if (primary && normalized.includes(primary)) return font
    if (normalized.includes(font.label.toLowerCase())) return font
  }
  return null
}
