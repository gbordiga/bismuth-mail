import { describe, expect, it } from "vitest"
import {
  DOC_VERSION,
  MAX_DOCUMENT_DEPTH,
  MAX_DOCUMENT_NODES,
  canonicalDocument,
  createEmptyDocument,
  documentHasContent,
  migrateDocument,
  parseStoredContent,
  serializeStoredContent,
  storedContentFrom,
  validateDocument,
  walkDocument,
  withTypingSurface,
  type EmailDocument,
} from "@/lib/email-document"
import { TINY_PNG, contentWith, documentWith, fileAttachment, textNode } from "@/lib/__tests__/email-fixtures"
import { ATTACHMENT_TOTAL_MAX_BASE64_BYTES } from "@/lib/attachments"
import type { ColumnNode, ImageNode, RowNode } from "@/lib/email-document"

function imageNode(id: string, src = TINY_PNG): ImageNode {
  return { id, type: "image", attrs: { src, alt: "", align: "center" } }
}

function row(id: string, widths: number[]): RowNode {
  return {
    id,
    type: "row",
    attrs: {},
    content: widths.map(
      (width, index): ColumnNode => ({
        id: `${id}-col-${index}`,
        type: "column",
        attrs: { width },
        content: [textNode(`${id}-text-${index}`, `Column ${index}`)],
      }),
    ),
  }
}

describe("validateDocument", () => {
  it("accepts one document per node type", () => {
    const document: EmailDocument = documentWith(
      {
        id: "section",
        type: "section",
        attrs: { paddingX: 12, backgroundColor: "#ffffff" },
        content: [row("row", [50, 50]), textNode("sec-text", "After the row")],
      },
      { id: "heading", type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] },
      imageNode("image"),
      {
        id: "button",
        type: "button",
        attrs: {
          text: "Go",
          href: "https://example.com",
          bgColor: "#3b82f6",
          textColor: "#ffffff",
          radius: 6,
          paddingX: 28,
          paddingY: 12,
          align: "center",
          fontSize: 14,
          fontWeight: 600,
        },
      },
      { id: "divider", type: "divider", attrs: { thickness: 1, color: "#e5e7eb", widthPercent: 100, align: "center" } },
      { id: "spacer", type: "spacer", attrs: { height: 24 } },
      { id: "raw", type: "rawHtml", attrs: { html: "<table><tr><td>pasted</td></tr></table>" } },
      row("three", [25, 25, 50]),
    )

    const result = validateDocument(document)
    expect(result.ok).toBe(true)
  })

  it("rejects duplicate node ids instead of renaming them", () => {
    const result = validateDocument(documentWith(textNode("same", "One"), textNode("same", "Two")))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problem.kind).toBe("ids")
  })

  it("rejects column widths that do not add up to 100%", () => {
    const result = validateDocument(documentWith(row("row", [50, 30])))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problem.kind).toBe("widths")
  })

  it("refuses a container nested below a leaf, which is the depth rail", () => {
    // doc → section → row → column → leaf is the whole hierarchy; a section inside a column
    // would be a fifth level, and the schema refuses it before any depth walk runs.
    const tooDeep = documentWith({
      id: "outside",
      type: "section",
      attrs: {},
      content: [
        {
          id: "inner-row",
          type: "row",
          attrs: {},
          content: [
            {
              id: "inner-col",
              type: "column",
              attrs: { width: 100 },
              content: [{ id: "too-deep", type: "section", attrs: {}, content: [] }] as never,
            },
          ],
        },
      ],
    })
    const result = validateDocument(tooDeep)
    expect(result.ok).toBe(false)
    expect(MAX_DOCUMENT_DEPTH).toBe(4)
  })

  it("rejects a row with more than four columns", () => {
    const result = validateDocument(documentWith(row("wide", [25, 25, 25, 25, 25])))
    expect(result.ok).toBe(false)
  })

  it("rejects an unsupported inline image type", () => {
    const result = validateDocument(documentWith(imageNode("svg", "data:image/svg+xml;base64,PHN2Zz4=")))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problem.kind).toBe("image")
  })

  it("rejects an inline image larger than the attachment budget", () => {
    const big = `data:image/png;base64,${"A".repeat(ATTACHMENT_TOTAL_MAX_BASE64_BYTES + 1)}`
    const result = validateDocument(documentWith(imageNode("big", big)))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problem.kind).toBe("image")
  })

  it("refuses a document with more than the node cap", () => {
    const nodes = Array.from({ length: MAX_DOCUMENT_NODES + 1 }, (_, index) => textNode(`t-${index}`, "x"))
    const result = validateDocument(documentWith(...nodes))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problem.kind).toBe("nodes")
  })

  it("rejects a value that is not a document", () => {
    expect(validateDocument({ type: "paragraph" }).ok).toBe(false)
    expect(validateDocument(null).ok).toBe(false)
  })
})

describe("walkDocument", () => {
  it("visits every node depth-first with its depth", () => {
    const document = documentWith(row("row", [50, 50]))
    const seen: Array<[string, number]> = []
    walkDocument(document, (node, depth) => seen.push([node.type, depth]))
    expect(seen).toEqual([
      ["row", 1],
      ["column", 2],
      ["text", 3],
      ["column", 2],
      ["text", 3],
    ])
  })
})

describe("documentHasContent", () => {
  it("needs a visible leaf, not just structure", () => {
    expect(documentHasContent(createEmptyDocument())).toBe(false)
    expect(documentHasContent(documentWith({ id: "s", type: "spacer", attrs: { height: 8 } }))).toBe(false)
    expect(documentHasContent(documentWith(textNode("t", "Hi")))).toBe(true)
    expect(documentHasContent(documentWith(imageNode("i")))).toBe(true)
  })
})

describe("stored content", () => {
  it("serializes deterministically so a dirty check can compare strings", () => {
    const first = contentWith([textNode("a", "One")], [fileAttachment()])
    const second = contentWith([textNode("a", "One")], [fileAttachment()])
    expect(serializeStoredContent(first)).toBe(serializeStoredContent(second))
  })

  it("rebuilds the envelope from our own fields rather than spreading the input", () => {
    const document = documentWith(textNode("a", "One"))
    const content = storedContentFrom(document, [fileAttachment({ id: "f", filename: "a.pdf" })])
    const serialized = JSON.parse(serializeStoredContent(content)) as Record<string, unknown>
    expect(Object.keys(serialized)).toEqual(["docVersion", "document", "attachments"])
    expect(serialized.docVersion).toBe(DOC_VERSION)
  })

  it("round-trips through parseStoredContent", () => {
    const content = contentWith([textNode("a", "One", { align: "center" })], [fileAttachment()])
    const parsed = parseStoredContent(serializeStoredContent(content))
    expect(parsed).not.toBeNull()
    expect(parsed?.document).toEqual(canonicalDocument(content.document))
    expect(parsed?.attachments).toEqual(content.attachments)
  })

  it("returns null for a legacy block array rather than converting it", () => {
    const legacy = JSON.stringify([{ id: "1", type: "text", content: "<p>Hi</p>", props: {} }])
    expect(parseStoredContent(legacy)).toBeNull()
  })

  it("returns null for a document from a newer build", () => {
    const future = JSON.stringify({
      docVersion: DOC_VERSION + 1,
      document: { type: "doc", content: [] },
      attachments: [],
    })
    expect(parseStoredContent(future)).toBeNull()
  })

  it("returns null for junk and for missing content", () => {
    expect(parseStoredContent("not json")).toBeNull()
    expect(parseStoredContent("")).toBeNull()
    expect(parseStoredContent(undefined)).toBeNull()
  })
})

describe("withTypingSurface", () => {
  it("opens an empty document on a text block and leaves a written one untouched", () => {
    const opened = withTypingSurface(createEmptyDocument())
    expect(opened.content).toHaveLength(1)
    expect(opened.content[0]?.type).toBe("text")
    const written = documentWith(textNode("a", "Hello"))
    expect(withTypingSurface(written)).toBe(written)
  })
})

describe("migrateDocument", () => {
  it("passes a v1 document through unchanged", () => {
    const document = documentWith(textNode("a", "One"))
    expect(migrateDocument(document)).toEqual(document)
  })

  it("fails closed on an unknown version", () => {
    expect(migrateDocument(documentWith(textNode("a", "One")), DOC_VERSION + 1)).toBeNull()
    expect(migrateDocument(documentWith(textNode("a", "One")), 0)).toBeNull()
  })
})
