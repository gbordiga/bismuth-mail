import { describe, expect, it } from "vitest"
import {
  ATTACHMENT_TOTAL_MAX_BASE64_BYTES,
  EMAIL_TOTAL_MAX_ENCODED_BYTES,
  MAX_CAMPAIGN_ATTACHMENTS,
  attachmentExtension,
  attachmentProblems,
  isBlockedAttachment,
  measureAttachmentBudget,
} from "@/lib/attachments"
import { contentWith, fileAttachment, textNode } from "@/lib/__tests__/email-fixtures"
import type { ImageNode, StoredAttachment } from "@/lib/email-document"

function dataUrl(mime: string, base64Length: number): string {
  return `data:${mime};base64,${"A".repeat(base64Length)}`
}

function file(id: string, filename: string, bytes: number, mime = "application/pdf"): StoredAttachment {
  return fileAttachment({ id, filename, mimeType: mime, size: bytes, dataUrl: dataUrl(mime, bytes) })
}

function image(id: string, filename: string, bytes: number): ImageNode {
  return {
    id,
    type: "image",
    attrs: { src: dataUrl("image/png", bytes), alt: "", align: "center", filename, size: bytes },
  }
}

describe("attachmentExtension", () => {
  it("reads the extension regardless of case", () => {
    expect(attachmentExtension("Invoice.PDF")).toBe("pdf")
    expect(attachmentExtension("archive.tar.gz")).toBe("gz")
  })

  it("returns an empty string when there is no extension", () => {
    expect(attachmentExtension("README")).toBe("")
    expect(attachmentExtension("")).toBe("")
  })
})

describe("isBlockedAttachment", () => {
  it("blocks the executable and script types providers refuse", () => {
    for (const name of ["setup.exe", "run.BAT", "macro.vbs", "installer.msi", "script.ps1", "shortcut.lnk"]) {
      expect(isBlockedAttachment(name)).toBe(true)
    }
  })

  it("allows the types a campaign actually sends", () => {
    for (const name of ["report.pdf", "photo.png", "flyer.docx", "data.csv", "sheet.xlsx"]) {
      expect(isBlockedAttachment(name)).toBe(false)
    }
  })

  it("is not fooled by a leading dot or a trailing space", () => {
    expect(isBlockedAttachment(".exe")).toBe(true)
    expect(isBlockedAttachment("  setup.exe  ")).toBe(true)
  })
})

describe("measureAttachmentBudget", () => {
  it("adds up the base64 payload of files and inline images", () => {
    const budget = measureAttachmentBudget(
      contentWith([image("b", "logo.png", 500)], [file("a", "report.pdf", 1000)]),
      "<p>hello</p>",
    )
    expect(budget.attachmentCount).toBe(2)
    expect(budget.attachmentBase64Bytes).toBe(1500)
    expect(budget.htmlBytes).toBe(new TextEncoder().encode("<p>hello</p>").length)
    expect(budget.encodedBytes).toBe(1500 + budget.htmlBytes)
  })

  it("counts images inside a column, since they ship as attachments too", () => {
    const content = contentWith([
      {
        id: "row",
        type: "row",
        attrs: {},
        content: [{ id: "col", type: "column", attrs: { width: 100 }, content: [image("img1", "a.png", 400)] }],
      },
    ])
    expect(measureAttachmentBudget(content, "").attachmentBase64Bytes).toBe(400)
  })

  it("ignores nodes that carry no data url", () => {
    const budget = measureAttachmentBudget(contentWith([textNode("t", "hi")]), "")
    expect(budget.attachmentCount).toBe(0)
    expect(budget.attachmentBase64Bytes).toBe(0)
  })

  it("reports which stored files the provider would refuse", () => {
    const budget = measureAttachmentBudget(
      contentWith([], [file("a", "tool.exe", 10), file("b", "ok.pdf", 10)]),
      "",
    )
    expect(budget.blockedFiles).toEqual(["tool.exe"])
  })

  it("checks an inline image's filename too, not only stored files", () => {
    // `isAllowedImageMime` validates the declared MIME, not the extension the user typed, so
    // dropping this half of the check would be a silent loosening.
    const budget = measureAttachmentBudget(contentWith([image("i", "payload.exe", 10)]), "")
    expect(budget.blockedFiles).toEqual(["payload.exe"])
  })
})

describe("attachmentProblems", () => {
  const empty = { attachmentCount: 0, attachmentBase64Bytes: 0, htmlBytes: 0, encodedBytes: 0, blockedFiles: [] }

  it("accepts a message that fits", () => {
    expect(attachmentProblems({ ...empty, attachmentCount: 1, attachmentBase64Bytes: 1000 })).toEqual([])
  })

  it("rejects too many files", () => {
    const problems = attachmentProblems({ ...empty, attachmentCount: MAX_CAMPAIGN_ATTACHMENTS + 1 })
    expect(problems.map((problem) => problem.kind)).toContain("too-many")
  })

  it("rejects attachments over the provider total", () => {
    const problems = attachmentProblems({
      ...empty,
      attachmentCount: 5,
      attachmentBase64Bytes: ATTACHMENT_TOTAL_MAX_BASE64_BYTES + 1,
    })
    expect(problems.map((problem) => problem.kind)).toContain("over-attachment-limit")
  })

  it("rejects a message whose encoded body is too large", () => {
    const problems = attachmentProblems({
      ...empty,
      attachmentCount: 1,
      attachmentBase64Bytes: 1000,
      encodedBytes: EMAIL_TOTAL_MAX_ENCODED_BYTES + 1,
    })
    expect(problems.map((problem) => problem.kind)).toContain("over-email-limit")
  })

  it("names the blocked files so the message can be acted on", () => {
    const problems = attachmentProblems({ ...empty, blockedFiles: ["tool.exe"] })
    expect(problems[0].message).toContain("tool.exe")
  })

  it("reports every problem at once instead of one at a time", () => {
    const problems = attachmentProblems({
      ...empty,
      attachmentCount: MAX_CAMPAIGN_ATTACHMENTS + 1,
      blockedFiles: ["a.exe"],
      attachmentBase64Bytes: ATTACHMENT_TOTAL_MAX_BASE64_BYTES + 1,
      encodedBytes: EMAIL_TOTAL_MAX_ENCODED_BYTES + 1,
    })
    expect(problems).toHaveLength(4)
  })
})
