import { describe, expect, it } from "vitest"
import {
  EDITOR_FONTS,
  editorFontFace,
  emailFontFamily,
  editorFontById,
  editorFontsStylesheetUrl,
  matchEditorFont,
} from "@/lib/editor-fonts"

describe("editor fonts", () => {
  it("exposes a dedicated modern free set without legacy faces", () => {
    expect(EDITOR_FONTS).toHaveLength(10)
    expect(EDITOR_FONTS[0]?.id).toBe("default")
    expect(new Set(EDITOR_FONTS.map((font) => font.id)).size).toBe(EDITOR_FONTS.length)
    const labels = EDITOR_FONTS.map((font) => font.label.toLowerCase()).join(" ")
    expect(labels).not.toMatch(/arial|helvetica|verdana|times|courier|georgia|trebuchet|tahoma|garamond|palatino/)
  })

  it("resolves fonts by id with a safe fallback", () => {
    expect(editorFontById("inter").label).toBe("Inter")
    expect(editorFontById("missing").id).toBe("default")
  })

  it("matches face / computed font strings back to curated fonts", () => {
    expect(matchEditorFont("Inter")?.id).toBe("inter")
    expect(matchEditorFont("Inter Variable")?.id).toBe("inter")
    expect(editorFontFace(editorFontById("inter"))).toBe("Inter Variable")
    expect(editorFontFace(editorFontById("default"))).toBe("IBM Plex Sans")
    expect(matchEditorFont(`"JetBrains Mono"`)?.id).toBe("jetbrains-mono")
    expect(matchEditorFont("Comic Sans MS")).toBeNull()
  })

  it("emits email stacks without CSS variables and a Google Fonts stylesheet", () => {
    expect(emailFontFamily(editorFontById("inter"))).toContain("Inter")
    expect(emailFontFamily(editorFontById("inter"))).not.toContain("var(")
    expect(editorFontsStylesheetUrl()).toContain("fonts.googleapis.com")
    expect(editorFontsStylesheetUrl()).toContain("Inter")
  })
})
