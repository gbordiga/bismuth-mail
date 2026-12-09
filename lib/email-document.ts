import { z } from "zod"
import { parseDataUrl } from "@/lib/attachments"
import { ATTACHMENT_TOTAL_MAX_BASE64_BYTES, IMAGE_MAX_BYTES, isAllowedImageMime } from "@/lib/email-limits"

/**
 * The canonical email content model. A campaign stores exactly one envelope: a versioned
 * document plus the files that travel with it. Nothing in the model is HTML except
 * `rawHtml.attrs.html`, which exists only so a pasted table still survives.
 */

export const DOC_VERSION = 1

/** doc → section → row → column → leaf, so a leaf sits at depth 4. */
export const MAX_DOCUMENT_DEPTH = 4
export const MAX_DOCUMENT_NODES = 2000
/** Stored envelope, attachments included. Above the 25 MB attachment budget, under the 40 MB email cap. */
export const MAX_STORED_CONTENT_BYTES = 36 * 1024 * 1024

export type Align = "left" | "center" | "right"

export interface StoredAttachment {
  id: string
  filename: string
  mimeType: string
  size: number
  /** `data:<mime>;base64,...` */
  dataUrl: string
}

export interface StoredContent {
  docVersion: number
  document: EmailDocument
  attachments: StoredAttachment[]
}

export interface EmailDocument {
  type: "doc"
  content: EmailNode[]
}

interface NodeBase {
  id: string
}

export type Mark =
  | { type: "bold" }
  | { type: "italic" }
  | { type: "underline" }
  | { type: "strike" }
  | { type: "link"; attrs: { href: string } }
  | { type: "font"; attrs: { family: string } }
  | { type: "color"; attrs: { color: string } }
  | { type: "highlight"; attrs: { color: string } }

export interface InlineImage {
  type: "image"
  id: string
  attrs: { src: string; alt: string; filename?: string; size?: number; widthPx?: number; align?: Align }
}

export type InlineNode =
  | { type: "text"; text: string; marks?: Mark[] }
  | { type: "hardBreak" }
  | { type: "inlineCode"; text: string }
  | InlineImage

export interface TextNode extends NodeBase {
  type: "text"
  attrs: { align?: Align; fontFamily?: string; fontSize?: number; color?: string; lineHeight?: number }
  content: InlineNode[]
}

export interface HeadingNode extends NodeBase {
  type: "heading"
  attrs: { level: 1 | 2 | 3; align?: Align; fontFamily?: string; color?: string }
  content: InlineNode[]
}

export interface ImageNode extends NodeBase {
  type: "image"
  attrs: {
    src: string
    alt: string
    widthPx?: number
    align: Align
    href?: string
    filename?: string
    size?: number
  }
}

export interface ButtonNode extends NodeBase {
  type: "button"
  attrs: {
    text: string
    href: string
    bgColor: string
    textColor: string
    radius: number
    paddingX: number
    paddingY: number
    align: Align
    fontSize: number
    fontWeight: 400 | 600 | 700
  }
}

export interface DividerNode extends NodeBase {
  type: "divider"
  attrs: { thickness: number; color: string; widthPercent: number; align: Align }
}

export interface SpacerNode extends NodeBase {
  type: "spacer"
  attrs: { height: number }
}

export interface RawHtmlNode extends NodeBase {
  type: "rawHtml"
  attrs: { html: string }
}

export type LeafNode = TextNode | HeadingNode | ImageNode | ButtonNode | DividerNode | SpacerNode | RawHtmlNode

export interface ColumnNode extends NodeBase {
  type: "column"
  attrs: { width: number }
  content: LeafNode[]
}

export interface RowNode extends NodeBase {
  type: "row"
  attrs: { gap?: number; backgroundColor?: string; stackOnMobile?: boolean }
  content: ColumnNode[]
}

export interface SectionNode extends NodeBase {
  type: "section"
  attrs: { paddingX?: number; paddingY?: number; backgroundColor?: string; maxWidth?: number }
  content: Array<RowNode | LeafNode>
}

export type EmailNode = SectionNode | RowNode | ColumnNode | LeafNode

// --- Schema ---

const alignSchema = z.enum(["left", "center", "right"])

const markSchema = z.union([
  z.object({ type: z.literal("bold") }),
  z.object({ type: z.literal("italic") }),
  z.object({ type: z.literal("underline") }),
  z.object({ type: z.literal("strike") }),
  z.object({ type: z.literal("link"), attrs: z.object({ href: z.string().max(2048) }) }),
  z.object({ type: z.literal("font"), attrs: z.object({ family: z.string().max(200) }) }),
  z.object({ type: z.literal("color"), attrs: z.object({ color: z.string().max(64) }) }),
  z.object({ type: z.literal("highlight"), attrs: z.object({ color: z.string().max(64) }) }),
])

const idSchema = z.string().min(1).max(64)

const inlineImageSchema = z.object({
  type: z.literal("image"),
  id: idSchema,
  attrs: z.object({
    src: z.string().max(ATTACHMENT_TOTAL_MAX_BASE64_BYTES + 256).default(""),
    alt: z.string().max(1000).default(""),
    filename: z.string().max(255).optional(),
    size: z.number().min(0).optional(),
    widthPx: z.number().min(1).max(2000).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
  }),
})

const inlineSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string().max(200_000), marks: z.array(markSchema).optional() }),
  z.object({ type: z.literal("hardBreak") }),
  z.object({ type: z.literal("inlineCode"), text: z.string().max(20_000) }),
  inlineImageSchema,
])

const textAttrsSchema = z.object({
  align: alignSchema.optional(),
  fontFamily: z.string().max(200).optional(),
  fontSize: z.number().min(1).max(96).optional(),
  color: z.string().max(64).optional(),
  lineHeight: z.number().min(0.5).max(4).optional(),
})

const headingAttrsSchema = z.object({
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
  align: alignSchema.optional(),
  fontFamily: z.string().max(200).optional(),
  color: z.string().max(64).optional(),
})

const imageAttrsSchema = z.object({
  src: z.string().max(ATTACHMENT_TOTAL_MAX_BASE64_BYTES + 256).default(""),
  alt: z.string().max(1000).default(""),
  widthPx: z.number().min(1).max(2000).optional(),
  align: alignSchema.default("center"),
  href: z.string().max(2048).optional(),
  filename: z.string().max(255).optional(),
  size: z.number().min(0).optional(),
})

const buttonAttrsSchema = z.object({
  text: z.string().max(2000).default(""),
  href: z.string().max(2048).default(""),
  bgColor: z.string().max(64).default("#3b82f6"),
  textColor: z.string().max(64).default("#ffffff"),
  radius: z.number().min(0).max(48).default(6),
  paddingX: z.number().min(0).max(120).default(28),
  paddingY: z.number().min(0).max(120).default(12),
  align: alignSchema.default("center"),
  fontSize: z.number().min(8).max(40).default(14),
  fontWeight: z.union([z.literal(400), z.literal(600), z.literal(700)]).default(600),
})

const dividerAttrsSchema = z.object({
  thickness: z.number().min(1).max(24).default(1),
  color: z.string().max(64).default("#e5e7eb"),
  widthPercent: z.number().min(1).max(100).default(100),
  align: alignSchema.default("center"),
})

const spacerAttrsSchema = z.object({ height: z.number().min(1).max(400).default(24) })

const rawHtmlAttrsSchema = z.object({ html: z.string().max(8_000_000).default("") })

const textNodeSchema = z.object({
  id: idSchema,
  type: z.literal("text"),
  attrs: textAttrsSchema.default({}),
  content: z.array(inlineSchema).default([]),
})

const headingNodeSchema = z.object({
  id: idSchema,
  type: z.literal("heading"),
  attrs: headingAttrsSchema,
  content: z.array(inlineSchema).default([]),
})

const imageNodeSchema = z.object({ id: idSchema, type: z.literal("image"), attrs: imageAttrsSchema })

const buttonNodeSchema = z.object({ id: idSchema, type: z.literal("button"), attrs: buttonAttrsSchema })

const dividerNodeSchema = z.object({ id: idSchema, type: z.literal("divider"), attrs: dividerAttrsSchema })

const spacerNodeSchema = z.object({ id: idSchema, type: z.literal("spacer"), attrs: spacerAttrsSchema })

const rawHtmlNodeSchema = z.object({ id: idSchema, type: z.literal("rawHtml"), attrs: rawHtmlAttrsSchema })

export const leafNodeSchema = z.discriminatedUnion("type", [
  textNodeSchema,
  headingNodeSchema,
  imageNodeSchema,
  buttonNodeSchema,
  dividerNodeSchema,
  spacerNodeSchema,
  rawHtmlNodeSchema,
])

export const columnNodeSchema = z.object({
  id: idSchema,
  type: z.literal("column"),
  attrs: z.object({ width: z.number().min(1).max(100).default(100) }),
  content: z.array(leafNodeSchema).max(MAX_DOCUMENT_NODES).default([]),
})

export const rowNodeSchema = z.object({
  id: idSchema,
  type: z.literal("row"),
  attrs: z.object({
    gap: z.number().min(0).max(48).optional(),
    backgroundColor: z.string().max(64).optional(),
    stackOnMobile: z.boolean().optional(),
  }).default({}),
  content: z.array(columnNodeSchema).min(1).max(4),
})

const sectionContentSchema = z.union([rowNodeSchema, leafNodeSchema])

export const sectionNodeSchema = z.object({
  id: idSchema,
  type: z.literal("section"),
  attrs: z
    .object({
      paddingX: z.number().min(0).max(120).optional(),
      paddingY: z.number().min(0).max(120).optional(),
      backgroundColor: z.string().max(64).optional(),
      maxWidth: z.number().min(200).max(1200).optional(),
    })
    .default({}),
  content: z.array(sectionContentSchema).max(MAX_DOCUMENT_NODES).default([]),
})

const documentContentSchema = z.union([sectionNodeSchema, rowNodeSchema, leafNodeSchema])

export const emailDocumentSchema = z.object({
  type: z.literal("doc"),
  // The node cap is enforced by `validateDocument`, which counts every nested node; a per-array
  // cap here would fire first and report a schema error instead of the real reason.
  content: z.array(documentContentSchema).default([]),
})

const storedAttachmentSchema = z.object({
  id: idSchema,
  filename: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(200),
  size: z.number().min(0),
  dataUrl: z.string().min(1).max(ATTACHMENT_TOTAL_MAX_BASE64_BYTES + 256),
})

/** The zod mirror of the envelope: stored rows and request bodies share it. */
export const storedContentSchema = z.object({
  docVersion: z.number().int().min(1).max(DOC_VERSION),
  document: emailDocumentSchema,
  attachments: z.array(storedAttachmentSchema).max(200).default([]),
})

// --- Constructors ---

let idCounter = 0

/** Node ids are minted once, persisted, and never regenerated: they are the CID source. */
export function newNodeId(prefix = "n"): string {
  idCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`
}

export function createEmptyDocument(): EmailDocument {
  return { type: "doc", content: [] }
}

/** A new campaign opens on a text block rather than a document nothing can be typed into. */
export function withTypingSurface(document: EmailDocument): EmailDocument {
  if (document.content.length > 0) return document
  return { type: "doc", content: [createTextNode()] }
}

export function createTextNode(text = ""): TextNode {
  return {
    id: newNodeId("text"),
    type: "text",
    attrs: {},
    content: text ? [{ type: "text", text }] : [],
  }
}

export function createSectionNode(): SectionNode {
  return { id: newNodeId("section"), type: "section", attrs: {}, content: [] }
}

export function createRowNode(columnCount = 2, gap = 16): RowNode {
  const widths = equalWidths(columnCount)
  return {
    id: newNodeId("row"),
    type: "row",
    attrs: { gap },
    content: widths.map((width) => createColumnNode(width)),
  }
}

export function createColumnNode(width = 100): ColumnNode {
  return { id: newNodeId("col"), type: "column", attrs: { width }, content: [] }
}

export function createLeafNode(type: LeafNode["type"]): LeafNode {
  const id = newNodeId(type)
  switch (type) {
    case "text":
      return { id, type: "text", attrs: {}, content: [] }
    case "heading":
      return { id, type: "heading", attrs: { level: 2 }, content: [] }
    case "image":
      return { id, type: "image", attrs: { src: "", alt: "", align: "center" } }
    case "button":
      return {
        id,
        type: "button",
        attrs: {
          text: "Click here",
          href: "https://",
          bgColor: "#3b82f6",
          textColor: "#ffffff",
          radius: 6,
          paddingX: 28,
          paddingY: 12,
          align: "center",
          fontSize: 14,
          fontWeight: 600,
        },
      }
    case "divider":
      return { id, type: "divider", attrs: { thickness: 1, color: "#e5e7eb", widthPercent: 100, align: "center" } }
    case "spacer":
      return { id, type: "spacer", attrs: { height: 24 } }
    case "rawHtml":
      return { id, type: "rawHtml", attrs: { html: "" } }
  }
}

export function equalWidths(count: number): number[] {
  const clamped = Math.max(1, Math.min(4, Math.round(count)))
  const base = Math.floor((1000 / clamped)) / 10
  return Array.from({ length: clamped }, () => base)
}

export function createStoredAttachment(input: {
  filename: string
  mimeType: string
  size: number
  dataUrl: string
}): StoredAttachment {
  return {
    id: newNodeId("file"),
    filename: input.filename,
    mimeType: input.mimeType,
    size: input.size,
    dataUrl: input.dataUrl,
  }
}

/**
 * Rebuilds the envelope with our own key order. Every stored write goes through here, so
 * `JSON.stringify` is deterministic and the dirty check can compare strings.
 */
export function storedContentFrom(document: EmailDocument, attachments: StoredAttachment[] = []): StoredContent {
  return {
    docVersion: DOC_VERSION,
    document: canonicalDocument(document),
    attachments: attachments.map((attachment) => ({
      id: attachment.id,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      size: attachment.size,
      dataUrl: attachment.dataUrl,
    })),
  }
}

export function serializeStoredContent(content: StoredContent): string {
  return JSON.stringify(storedContentFrom(content.document, content.attachments))
}

/**
 * The route-side entry point: takes whatever zod accepted and rebuilds the envelope from our
 * own fields, so nothing is carried over by spreading a request body.
 */
export function toStoredContent(content: {
  document: EmailDocument
  attachments: StoredAttachment[]
}): StoredContent {
  return storedContentFrom(content.document, content.attachments)
}

/** A template carries the layout only: the file list is always emptied. */
export function templateContentFrom(document: EmailDocument): StoredContent {
  return storedContentFrom(document, [])
}

function canonicalInline(node: InlineNode): InlineNode {
  if (node.type === "text") {
    const marks = node.marks
      ? node.marks.map((mark) => {
          if (mark.type === "link") return { type: "link" as const, attrs: { href: mark.attrs.href } }
          if (mark.type === "font") return { type: "font" as const, attrs: { family: mark.attrs.family } }
          if (mark.type === "color") return { type: "color" as const, attrs: { color: mark.attrs.color } }
          if (mark.type === "highlight") return { type: "highlight" as const, attrs: { color: mark.attrs.color } }
          return { type: mark.type }
        })
      : undefined
    return marks && marks.length > 0 ? { type: "text", text: node.text, marks } : { type: "text", text: node.text }
  }
  if (node.type === "inlineCode") return { type: "inlineCode", text: node.text }
  if (node.type === "image") {
    const attrs: InlineImage["attrs"] = { src: node.attrs.src, alt: node.attrs.alt ?? "" }
    if (node.attrs.filename) attrs.filename = node.attrs.filename
    if (node.attrs.size != null) attrs.size = node.attrs.size
    if (node.attrs.widthPx != null) attrs.widthPx = node.attrs.widthPx
    if (node.attrs.align) attrs.align = node.attrs.align
    return { type: "image", id: node.id, attrs }
  }
  return { type: "hardBreak" }
}

function canonicalLeaf(node: LeafNode): LeafNode {
  switch (node.type) {
    case "text": {
      const attrs: TextNode["attrs"] = {}
      if (node.attrs.align) attrs.align = node.attrs.align
      if (node.attrs.fontFamily) attrs.fontFamily = node.attrs.fontFamily
      if (node.attrs.fontSize != null) attrs.fontSize = node.attrs.fontSize
      if (node.attrs.color) attrs.color = node.attrs.color
      if (node.attrs.lineHeight != null) attrs.lineHeight = node.attrs.lineHeight
      return { id: node.id, type: "text", attrs, content: node.content.map(canonicalInline) }
    }
    case "heading": {
      const attrs: HeadingNode["attrs"] = { level: node.attrs.level }
      if (node.attrs.align) attrs.align = node.attrs.align
      if (node.attrs.fontFamily) attrs.fontFamily = node.attrs.fontFamily
      if (node.attrs.color) attrs.color = node.attrs.color
      return { id: node.id, type: "heading", attrs, content: node.content.map(canonicalInline) }
    }
    case "image": {
      const attrs: ImageNode["attrs"] = { src: node.attrs.src, alt: node.attrs.alt ?? "", align: node.attrs.align }
      if (node.attrs.widthPx != null) attrs.widthPx = node.attrs.widthPx
      if (node.attrs.href) attrs.href = node.attrs.href
      if (node.attrs.filename) attrs.filename = node.attrs.filename
      if (node.attrs.size != null) attrs.size = node.attrs.size
      return { id: node.id, type: "image", attrs }
    }
    case "button":
      return {
        id: node.id,
        type: "button",
        attrs: {
          text: node.attrs.text,
          href: node.attrs.href,
          bgColor: node.attrs.bgColor,
          textColor: node.attrs.textColor,
          radius: node.attrs.radius,
          paddingX: node.attrs.paddingX,
          paddingY: node.attrs.paddingY,
          align: node.attrs.align,
          fontSize: node.attrs.fontSize,
          fontWeight: node.attrs.fontWeight,
        },
      }
    case "divider":
      return {
        id: node.id,
        type: "divider",
        attrs: {
          thickness: node.attrs.thickness,
          color: node.attrs.color,
          widthPercent: node.attrs.widthPercent,
          align: node.attrs.align,
        },
      }
    case "spacer":
      return { id: node.id, type: "spacer", attrs: { height: node.attrs.height } }
    case "rawHtml":
      return { id: node.id, type: "rawHtml", attrs: { html: node.attrs.html } }
  }
}

function canonicalNode(node: EmailNode): EmailNode {
  if (node.type === "column") {
    return { id: node.id, type: "column", attrs: { width: node.attrs.width }, content: node.content.map(canonicalLeaf) }
  }
  if (node.type === "row") {
    const attrs: RowNode["attrs"] = {}
    if (node.attrs.gap != null) attrs.gap = node.attrs.gap
    if (node.attrs.backgroundColor) attrs.backgroundColor = node.attrs.backgroundColor
    if (node.attrs.stackOnMobile != null) attrs.stackOnMobile = node.attrs.stackOnMobile
    return {
      id: node.id,
      type: "row",
      attrs,
      content: node.content.map((column) => canonicalNode(column) as ColumnNode),
    }
  }
  if (node.type === "section") {
    const attrs: SectionNode["attrs"] = {}
    if (node.attrs.paddingX != null) attrs.paddingX = node.attrs.paddingX
    if (node.attrs.paddingY != null) attrs.paddingY = node.attrs.paddingY
    if (node.attrs.backgroundColor) attrs.backgroundColor = node.attrs.backgroundColor
    if (node.attrs.maxWidth != null) attrs.maxWidth = node.attrs.maxWidth
    return {
      id: node.id,
      type: "section",
      attrs,
      content: node.content.map((child) => canonicalNode(child) as RowNode | LeafNode),
    }
  }
  return canonicalLeaf(node)
}

export function canonicalDocument(document: EmailDocument): EmailDocument {
  return { type: "doc", content: document.content.map(canonicalNode) }
}

// --- Walking ---

export function walkDocument(
  document: EmailDocument,
  visitor: (node: EmailNode, depth: number) => void,
): void {
  const visit = (node: EmailNode, depth: number) => {
    visitor(node, depth)
    if (node.type === "section" || node.type === "row" || node.type === "column") {
      for (const child of node.content) visit(child as EmailNode, depth + 1)
    }
  }
  for (const node of document.content) visit(node, 1)
}

export function walkLeaves(document: EmailDocument, visitor: (node: LeafNode, depth: number) => void): void {
  walkDocument(document, (node, depth) => {
    if (isLeafNode(node)) visitor(node, depth)
  })
}

export function isLeafNode(node: EmailNode): node is LeafNode {
  return node.type !== "section" && node.type !== "row" && node.type !== "column"
}

export function inlineText(content: InlineNode[]): string {
  return content
    .map((node) => {
      if (node.type === "hardBreak") return "\n"
      if (node.type === "text" || node.type === "inlineCode") return node.text
      return ""
    })
    .join("")
}

export function inlineFromText(text: string): InlineNode[] {
  return text ? [{ type: "text", text }] : []
}

/** True when at least one leaf would put something in the email body. */
export function documentHasContent(document: EmailDocument): boolean {
  let has = false
  walkLeaves(document, (leaf) => {
    if (has) return
    switch (leaf.type) {
      case "text":
      case "heading":
        if (inlineText(leaf.content).trim().length > 0) has = true
        if (leaf.content.some((node) => node.type === "image" && node.attrs.src.trim().length > 0)) has = true
        break
      case "image":
        if (leaf.attrs.src.trim().length > 0) has = true
        break
      case "button":
        if (leaf.attrs.text.trim().length > 0) has = true
        break
      case "rawHtml":
        if (leaf.attrs.html.trim().length > 0) has = true
        break
      case "divider":
      case "spacer":
        break
    }
  })
  return has
}

/** The same question asked of an unvalidated value, for request-body refinements. */
export function rawDocumentHasContent(raw: unknown): boolean {
  const validation = validateDocument(raw)
  return validation.ok ? documentHasContent(validation.document) : false
}

// --- Validation ---

export type DocumentProblemKind =
  | "schema"
  | "depth"
  | "nodes"
  | "ids"
  | "widths"
  | "image"
  | "size"
  | "version"

export interface DocumentProblem {
  kind: DocumentProblemKind
  message: string
}

export type DocumentValidation = { ok: true; document: EmailDocument } | { ok: false; problem: DocumentProblem }

function fail(kind: DocumentProblemKind, message: string): DocumentValidation {
  return { ok: false, problem: { kind, message } }
}

export function validateDocument(input: unknown): DocumentValidation {
  const parsed = emailDocumentSchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return fail("schema", first ? `${first.path.join(".") || "document"}: ${first.message}` : "Unreadable document")
  }
  const document = parsed.data as unknown as EmailDocument

  const ids = new Set<string>()
  let nodeCount = 0
  let problem: DocumentProblem | null = null

  walkDocument(document, (node, depth) => {
    if (problem) return
    nodeCount += 1
    if (depth > MAX_DOCUMENT_DEPTH) {
      problem = { kind: "depth", message: "This content is nested too deeply to render" }
      return
    }
    if (ids.has(node.id)) {
      problem = { kind: "ids", message: `Duplicate node id "${node.id}"` }
      return
    }
    ids.add(node.id)

    if (node.type === "row") {
      const total = node.content.reduce((sum, column) => sum + column.attrs.width, 0)
      if (Math.abs(total - 100) > 0.5) {
        problem = { kind: "widths", message: `Row columns add up to ${Math.round(total)}%, not 100%` }
        return
      }
    }

    if (node.type === "image" && node.attrs.src) {
      const uploaded = parseDataUrl(node.attrs.src)
      if (uploaded) {
        if (!isAllowedImageMime(uploaded.mime)) {
          problem = { kind: "image", message: `Unsupported image type ${uploaded.mime}` }
          return
        }
        if (uploaded.base64.length * 0.75 > IMAGE_MAX_BYTES) {
          problem = { kind: "image", message: "An inline image is larger than the 25 MB attachment limit" }
        }
      }
    }
  })

  if (problem) return { ok: false, problem }
  if (nodeCount > MAX_DOCUMENT_NODES) {
    return fail("nodes", `This content has more than ${MAX_DOCUMENT_NODES} blocks`)
  }
  return { ok: true, document: canonicalDocument(document) }
}

export function validateStoredContent(input: unknown): DocumentValidation {
  const parsed = storedContentSchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return fail("schema", first ? `${first.path.join(".") || "content"}: ${first.message}` : "Unreadable content")
  }
  return validateDocument(parsed.data.document)
}

/**
 * Forward migration ladder for our own format. A newer document than this build understands
 * fails closed: the editor refuses to open it and the send path refuses to render it.
 */
export function migrateDocument(raw: unknown, storedVersion?: number): EmailDocument | null {
  const version = storedVersion ?? readDocVersion(raw)
  // A bare document without an envelope is the current format; a versioned envelope must be
  // one this build knows. A newer document fails closed instead of being read as if it were v1.
  if (version != null && (!Number.isInteger(version) || version < 1 || version > DOC_VERSION)) return null
  const candidate = isRecord(raw) && "document" in raw ? raw.document : raw
  // v1 is current; each future bump adds one step here, never a Dexie version.
  const migrated = candidate
  const validation = validateDocument(migrated)
  return validation.ok ? validation.document : null
}

function readDocVersion(raw: unknown): number | null {
  if (!isRecord(raw)) return null
  const value = raw.docVersion
  return typeof value === "number" ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export function isStoredContent(value: unknown): value is StoredContent {
  if (!isRecord(value)) return false
  if (typeof value.docVersion !== "number") return false
  if (!Array.isArray(value.attachments)) return false
  return validateDocument(value.document).ok
}

/**
 * The only reader of a stored envelope. Old block arrays are not converted and not read:
 * they parse to `null`, and the editor opens them as unreadable rather than rendering junk.
 */
export function parseStoredContent(raw: string | null | undefined): StoredContent | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null
  if (byteLength(raw) > MAX_STORED_CONTENT_BYTES) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const version = readDocVersion(parsed)
  const document = migrateDocument(parsed, version ?? undefined)
  if (!document) return null

  const attachments = Array.isArray(parsed.attachments) ? parsed.attachments : []
  const envelope = storedContentSchema.safeParse({
    docVersion: DOC_VERSION,
    document,
    attachments,
  })
  if (!envelope.success) return null
  return storedContentFrom(envelope.data.document as unknown as EmailDocument, envelope.data.attachments)
}
