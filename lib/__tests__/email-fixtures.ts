import type { EmailDocument, EmailNode, StoredAttachment, StoredContent, TextNode } from "@/lib/email-document"
import { storedContentFrom } from "@/lib/email-document"

export const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

export const TINY_PDF = "data:application/pdf;base64,JVBERi0="

export function textNode(id: string, text: string, extra?: { align?: "left" | "center" | "right" }): TextNode {
  return {
    id,
    type: "text",
    attrs: extra?.align ? { align: extra.align } : {},
    content: text ? [{ type: "text", text }] : [],
  }
}

export function documentWith(...nodes: EmailNode[]): EmailDocument {
  return { type: "doc", content: nodes }
}

export function contentWith(nodes: EmailNode[], attachments: StoredAttachment[] = []): StoredContent {
  return storedContentFrom(documentWith(...nodes), attachments)
}

export function fileAttachment(overrides: Partial<StoredAttachment> = {}): StoredAttachment {
  return {
    id: "file-1",
    filename: "brief.pdf",
    mimeType: "application/pdf",
    size: 8,
    dataUrl: TINY_PDF,
    ...overrides,
  }
}

/** A minimal campaign body every route test can share. */
export function campaignContent(): StoredContent {
  return contentWith([textNode("b1", "Hello {{firstName}}")])
}
