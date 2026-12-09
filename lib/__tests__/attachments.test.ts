import { describe, expect, it } from "vitest"
import {
  collectDocumentAttachments,
  formatFileSize,
  imageContentId,
  listDocumentAttachments,
  MAX_CAMPAIGN_ATTACHMENTS,
  parseDataUrl,
  sanitizeFilename,
} from "@/lib/attachments"
import { serializeEmailBody } from "@/lib/email-serialize"
import { contentWith, fileAttachment, textNode, TINY_PNG } from "@/lib/__tests__/email-fixtures"
import type { ImageNode } from "@/lib/email-document"

function imageNode(id: string, src = TINY_PNG, filename?: string, size?: number): ImageNode {
  return {
    id,
    type: "image",
    attrs: {
      src,
      alt: "",
      align: "center",
      ...(filename ? { filename } : {}),
      ...(size != null ? { size } : {}),
    },
  }
}

describe("parseDataUrl", () => {
  it("parses a base64 data URL", () => {
    expect(parseDataUrl(TINY_PNG)).toEqual({
      mime: "image/png",
      base64: TINY_PNG.slice("data:image/png;base64,".length),
    })
  })

  it("rejects remote URLs", () => {
    expect(parseDataUrl("https://example.com/a.png")).toBeNull()
  })
})

describe("sanitizeFilename", () => {
  it("strips path segments and unsafe characters", () => {
    expect(sanitizeFilename("../../invoice/Q2*.pdf")).toBe("Q2_.pdf")
  })

  it("falls back when the name is empty", () => {
    expect(sanitizeFilename("   ")).toBe("attachment")
  })
})

describe("formatFileSize", () => {
  it("formats bytes, kilobytes, and megabytes", () => {
    expect(formatFileSize(512)).toBe("512 B")
    expect(formatFileSize(1536)).toBe("1.5 KB")
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.0 MB")
  })
})

describe("collectDocumentAttachments", () => {
  it("turns inline images into CID parts and stored files into regular attachments", () => {
    const attachments = collectDocumentAttachments(
      contentWith(
        [imageNode("hero", TINY_PNG, "logo.png"), imageNode("remote", "https://example.com/remote.png")],
        [fileAttachment()],
      ),
    )

    expect(attachments).toEqual([
      {
        filename: "logo.png",
        content: TINY_PNG.slice("data:image/png;base64,".length),
        encoding: "base64",
        contentType: "image/png",
        cid: imageContentId("hero"),
      },
      {
        filename: "brief.pdf",
        content: "JVBERi0=",
        encoding: "base64",
        contentType: "application/pdf",
      },
    ])
  })

  it("does not count inline images toward the file attachment cap", () => {
    const images = Array.from({ length: MAX_CAMPAIGN_ATTACHMENTS }, (_, index) =>
      imageNode(`img-${index}`, TINY_PNG, `image-${index}.png`),
    )
    const files = [
      fileAttachment({ id: "doc", filename: "brief.pdf" }),
      fileAttachment({ id: "notes", filename: "notes.txt", mimeType: "text/plain", dataUrl: "data:text/plain;base64,YQ==" }),
    ]

    const attachments = collectDocumentAttachments(contentWith(images, files))

    expect(attachments.filter((item) => item.cid).length).toBe(MAX_CAMPAIGN_ATTACHMENTS)
    expect(attachments.filter((item) => !item.cid).map((item) => item.filename)).toEqual(["brief.pdf", "notes.txt"])
  })

  it("caps stored files independently of inline images", () => {
    const files = Array.from({ length: MAX_CAMPAIGN_ATTACHMENTS + 1 }, (_, index) =>
      fileAttachment({ id: `file-${index}`, filename: `file-${index}.txt`, mimeType: "text/plain", dataUrl: "data:text/plain;base64,YQ==" }),
    )

    const attachments = collectDocumentAttachments(contentWith([imageNode("hero", TINY_PNG, "logo.png")], files))

    expect(attachments.filter((item) => item.cid)).toHaveLength(1)
    expect(attachments.filter((item) => !item.cid)).toHaveLength(MAX_CAMPAIGN_ATTACHMENTS)
  })

  it("finds images nested inside a column", () => {
    const content = contentWith([
      {
        id: "row",
        type: "row",
        attrs: {},
        content: [{ id: "col", type: "column", attrs: { width: 100 }, content: [imageNode("nested", TINY_PNG, "in-column.png")] }],
      },
    ])
    expect(collectDocumentAttachments(content)).toEqual([
      {
        filename: "in-column.png",
        content: TINY_PNG.slice("data:image/png;base64,".length),
        encoding: "base64",
        contentType: "image/png",
        cid: imageContentId("nested"),
      },
    ])
  })

  it("derives the cid and the body reference from the same node id", () => {
    // The two derivations must agree by construction: this is the invariant that makes an
    // uploaded picture actually appear in the delivered email.
    const content = contentWith([imageNode("hero", TINY_PNG, "logo.png")])
    const attachments = collectDocumentAttachments(content)
    const html = serializeEmailBody(content.document, { cidMode: true }).html

    expect(attachments).toHaveLength(1)
    expect(attachments[0].cid).toBe("img-hero")
    expect(html).toContain('src="cid:img-hero"')
  })
})

describe("listDocumentAttachments", () => {
  it("summarizes inline images and stored files for the paperclip list", () => {
    expect(
      listDocumentAttachments(
        contentWith(
          [imageNode("hero", TINY_PNG, "logo.png", 2048), imageNode("remote", "https://example.com/a.png")],
          [fileAttachment({ id: "notes", filename: "notes.txt", size: 1, dataUrl: "data:text/plain;base64,YQ==" })],
        ),
      ),
    ).toEqual([
      { filename: "logo.png", sizeLabel: "2.0 KB", inline: true },
      { filename: "notes.txt", sizeLabel: "1 B", inline: false },
    ])
  })

  it("includes images nested in a column", () => {
    const content = contentWith([
      {
        id: "row",
        type: "row",
        attrs: {},
        content: [
          {
            id: "col",
            type: "column",
            attrs: { width: 100 },
            content: [imageNode("hero", TINY_PNG, "logo.png", 128), textNode("t", "Hi")],
          },
        ],
      },
    ])
    expect(listDocumentAttachments(content)).toEqual([{ filename: "logo.png", sizeLabel: "128 B", inline: true }])
  })

  it("lists nothing for a document with no files", () => {
    expect(listDocumentAttachments(contentWith([textNode("t", "Hi")]))).toEqual([])
  })
})
