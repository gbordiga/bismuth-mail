import { describe, expect, it } from "vitest"
import { EDITOR_FONTS, editorFontFace, emailFontFamily, editorFontById, matchEditorFont } from "@/lib/editor-fonts"

describe("editor fonts", () => {
  it("exposes email-safe faces and no webfonts", () => {
    expect(EDITOR_FONTS[0]?.id).toBe("default")
    expect(EDITOR_FONTS[0]?.label).toBe("Arial")
    expect(new Set(EDITOR_FONTS.map((font) => font.id)).size).toBe(EDITOR_FONTS.length)
    const labels = EDITOR_FONTS.map((font) => font.label.toLowerCase()).join(" ")
    expect(labels).toMatch(/arial/)
    expect(labels).toMatch(/georgia/)
    expect(labels).toMatch(/courier new/)
    expect(labels).not.toMatch(/inter|plex|fraunces|outfit/)
  })

  it("resolves fonts by id with a safe fallback", () => {
    expect(editorFontById("georgia").label).toBe("Georgia")
    expect(editorFontById("missing").id).toBe("default")
  })

  it("matches face strings back to the stack", () => {
    expect(matchEditorFont("Georgia")?.id).toBe("georgia")
    expect(matchEditorFont("'Times New Roman'")?.id).toBe("times")
    expect(editorFontFace(editorFontById("courier"))).toBe("Courier New")
    expect(matchEditorFont("Comic Sans MS")).toBeNull()
  })

  it("writes the same stack the composer paints, with no CSS variables", () => {
    expect(emailFontFamily(editorFontById("verdana"))).toBe("Verdana, Geneva, sans-serif")
    expect(emailFontFamily(editorFontById("default"))).not.toContain("var(")
  })
})
