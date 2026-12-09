"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Highlighter,
  ImageIcon,
  Italic,
  Link2,
  Minus,
  Square,
  Strikethrough,
  Type,
  Underline,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { formatFileSize, IMAGE_MAX_BYTES, isAllowedImageMime } from "@/lib/attachments"
import { EDITOR_FONTS, editorFontFace, emailFontFamily, matchEditorFont } from "@/lib/editor-fonts"
import {
  canonicalDocument,
  createLeafNode,
  newNodeId,
  type Align,
  type ButtonNode,
  type DividerNode,
  type EmailDocument,
  type EmailNode,
  type HeadingNode,
  type InlineNode,
  type LeafNode,
  type Mark,
  type TextNode,
} from "@/lib/email-document"

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"))
    reader.readAsDataURL(file)
  })
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function imageWidth(img: HTMLImageElement): number | undefined {
  const raw = img.style.width.replace(/px$/, "")
  const width = Number(raw)
  if (!Number.isFinite(width) || width < 1) return undefined
  return Math.round(width)
}

function imageAlign(raw: string | null | undefined): Align | undefined {
  if (raw === "center" || raw === "right" || raw === "left") return raw
  return undefined
}

function imageStyle(widthPx: number | undefined, align: Align | undefined): string {
  const parts: string[] = []
  if (widthPx) parts.push(`width: ${Math.round(widthPx)}px`)
  if (align === "center") parts.push("display: block", "margin-left: auto", "margin-right: auto")
  else if (align === "right") parts.push("display: block", "margin-left: auto", "margin-right: 0")
  else if (align === "left") parts.push("display: block", "margin-left: 0", "margin-right: auto")
  return parts.length > 0 ? ` style="${escapeAttr(parts.join("; "))}"` : ""
}

function imageTag(
  id: string,
  src: string,
  alt: string,
  filename: string | undefined,
  size: number | undefined,
  widthPx: number | undefined,
  align: Align | undefined,
): string {
  const placed = align ? ` data-align="${align}"` : ""
  return `<img data-inline-id="${escapeAttr(id)}" src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" data-filename="${escapeAttr(filename ?? "")}" data-size="${size ?? ""}"${placed}${imageStyle(widthPx, align)} />`
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
}

function inlineToEditorHtml(content: InlineNode[]): string {
  return content
    .map((node) => {
      if (node.type === "hardBreak") return "<br>"
      if (node.type === "inlineCode") return escapeText(node.text)
      if (node.type === "image") {
        return imageTag(node.id, node.attrs.src, node.attrs.alt, node.attrs.filename, node.attrs.size, node.attrs.widthPx, node.attrs.align)
      }
      let html = escapeText(node.text)
      for (const mark of [...(node.marks ?? [])].reverse()) {
        if (mark.type === "bold") html = `<strong>${html}</strong>`
        else if (mark.type === "italic") html = `<em>${html}</em>`
        else if (mark.type === "underline") html = `<u>${html}</u>`
        else if (mark.type === "strike") html = `<s>${html}</s>`
        else if (mark.type === "font") {
          const preview = matchEditorFont(mark.attrs.family)?.family ?? mark.attrs.family
          html = `<span style="font-family: ${escapeAttr(preview)}">${html}</span>`
        } else if (mark.type === "color") {
          html = `<span style="color: ${escapeAttr(mark.attrs.color)}">${html}</span>`
        } else if (mark.type === "highlight") {
          html = `<span style="background-color: ${escapeAttr(mark.attrs.color)}">${html}</span>`
        } else html = `<a href="${escapeAttr(mark.attrs.href)}">${html}</a>`
      }
      return html
    })
    .join("")
}

function sameMarks(left: Mark[] | undefined, right: Mark[] | undefined): boolean {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? [])
}

function mergeInline(nodes: InlineNode[]): InlineNode[] {
  const merged: InlineNode[] = []
  for (const node of nodes) {
    if (node.type === "text" && node.text === "") continue
    const previous = merged[merged.length - 1]
    if (node.type === "text" && previous?.type === "text" && sameMarks(previous.marks, node.marks)) {
      previous.text += node.text
      continue
    }
    merged.push(node.type === "text" ? { ...node, marks: node.marks?.length ? node.marks : undefined } : node)
  }
  return merged
}

function readInline(root: HTMLElement): InlineNode[] {
  const nodes: InlineNode[] = []
  const walk = (node: Node, marks: Mark[]) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/\u200b/g, "")
      if (text) nodes.push({ type: "text", text, marks: marks.length > 0 ? marks : undefined })
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (node.tagName === "BR") {
      nodes.push({ type: "hardBreak" })
      return
    }
    if (node.tagName === "IMG") {
      const src = node.getAttribute("src") ?? ""
      if (!src) return
      const size = Number(node.getAttribute("data-size"))
      const width = node instanceof HTMLImageElement ? imageWidth(node) : undefined
      nodes.push({
        type: "image",
        id: node.getAttribute("data-inline-id") || newNodeId("img"),
        attrs: {
          src,
          alt: node.getAttribute("alt") ?? "",
          filename: node.getAttribute("data-filename") || undefined,
          size: Number.isFinite(size) && size > 0 ? size : undefined,
          widthPx: width,
          align: imageAlign(node.getAttribute("data-align")),
        },
      })
      return
    }
    if (isButton(node) || node.tagName === "HR") return
    const next = [...marks]
    if (node.tagName === "STRONG" || node.tagName === "B") next.push({ type: "bold" })
    else if (node.tagName === "EM" || node.tagName === "I") next.push({ type: "italic" })
    else if (node.tagName === "U") next.push({ type: "underline" })
    else if (node.tagName === "S" || node.tagName === "STRIKE" || node.tagName === "DEL") next.push({ type: "strike" })
    else if (node.tagName === "A") {
      const href = node.getAttribute("href") ?? ""
      if (href) next.push({ type: "link", attrs: { href } })
    }
    const family = emailFamily(node.tagName === "FONT" ? node.getAttribute("face") || node.style.fontFamily : node.style.fontFamily)
    if (family) next.push({ type: "font", attrs: { family } })
    const color = cssColor(node.tagName === "FONT" ? node.getAttribute("color") || node.style.color : node.style.color)
    if (color) next.push({ type: "color", attrs: { color } })
    const highlight = cssColor(node.style.backgroundColor)
    if (highlight) next.push({ type: "highlight", attrs: { color: highlight } })
    const block = node.tagName === "DIV" || node.tagName === "P"
    if (block && nodes.length > 0 && nodes[nodes.length - 1]?.type !== "hardBreak") nodes.push({ type: "hardBreak" })
    const onlyBreak =
      block && node.childNodes.length === 1 && node.firstChild instanceof HTMLElement && node.firstChild.tagName === "BR"
    if (onlyBreak) return
    node.childNodes.forEach((child) => walk(child, next))
  }
  root.childNodes.forEach((child) => walk(child, []))
  return mergeInline(nodes)
}

function isButton(node: HTMLElement): boolean {
  return node.tagName === "A" && node.hasAttribute("data-email-button")
}

function cssColor(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined
  const color = raw.trim()
  if (!color || color === "transparent" || color === "inherit") return undefined
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return color
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(color)
  if (!rgb) return undefined
  const channels = rgb.slice(1).map((channel) => Number(channel))
  if (channels.some((channel) => channel > 255)) return undefined
  if (color.startsWith("rgba") && /,\s*0\s*\)$/.test(color)) return undefined
  return `rgb(${channels.join(", ")})`
}

function emailFamily(raw: string | null | undefined): string | undefined {
  const matched = matchEditorFont(raw)
  if (!matched) return undefined
  return emailFontFamily(matched)
}

function readAlign(element: HTMLElement): Align | undefined {
  const value = element.style.textAlign
  if (value === "center" || value === "right" || value === "left") return value
  return undefined
}

function blockStyle(align: Align | undefined, fontFamily: string | undefined): string {
  const parts: string[] = []
  if (align) parts.push(`text-align: ${align}`)
  if (fontFamily) parts.push(`font-family: ${fontFamily}`)
  return parts.length > 0 ? ` style="${escapeAttr(parts.join("; "))}"` : ""
}

function buttonAnchor(node: ButtonNode): string {
  const attrs = node.attrs
  const style = `display:inline-block;padding:${attrs.paddingY}px ${attrs.paddingX}px;background:${attrs.bgColor};color:${attrs.textColor};border-radius:${attrs.radius}px;font-weight:${attrs.fontWeight};font-size:${attrs.fontSize}px;text-decoration:none`
  return `<a data-email-button="1" data-node-id="${escapeAttr(node.id)}" href="${escapeAttr(attrs.href)}" style="${escapeAttr(style)}">${escapeText(attrs.text || "Button")}</a>`
}

function leafHtml(node: LeafNode): string {
  const id = escapeAttr(node.id)
  if (node.type === "text") {
    return `<div data-node-id="${id}"${blockStyle(node.attrs.align, node.attrs.fontFamily)}>${inlineToEditorHtml(node.content) || "<br>"}</div>`
  }
  if (node.type === "heading") {
    const tag = `h${node.attrs.level}`
    return `<${tag} data-node-id="${id}"${blockStyle(node.attrs.align, node.attrs.fontFamily)}>${inlineToEditorHtml(node.content) || "<br>"}</${tag}>`
  }
  if (node.type === "image") {
    const img = imageTag(node.id, node.attrs.src, node.attrs.alt, node.attrs.filename, node.attrs.size, node.attrs.widthPx, node.attrs.align)
    return `<div data-node-id="${id}"${blockStyle(node.attrs.align, undefined)}>${img}</div>`
  }
  if (node.type === "button") {
    return `<div data-node-id="${id}"${blockStyle(node.attrs.align, undefined)}>${buttonAnchor(node)}</div>`
  }
  if (node.type === "divider") return `<hr data-node-id="${id}" data-email-divider="1" />`
  if (node.type === "spacer") return `<div data-node-id="${id}" data-email-spacer="${node.attrs.height}"><br></div>`
  return `<div data-node-id="${id}" data-email-raw="1">${node.attrs.html}</div>`
}

function editorHtml(nodes: EmailNode[]): string {
  const html: string[] = []
  const visit = (node: EmailNode) => {
    if (node.type === "section") {
      node.content.forEach(visit)
      return
    }
    if (node.type === "row") {
      node.content.forEach((column) => column.content.forEach(visit))
      return
    }
    if (node.type === "column") {
      node.content.forEach(visit)
      return
    }
    html.push(leafHtml(node))
  }
  nodes.forEach(visit)
  return html.join("")
}

function keptId(element: HTMLElement, prefix: string): string {
  return element.getAttribute("data-node-id") || newNodeId(prefix)
}

function buttonFrom(anchor: HTMLAnchorElement, id: string, align: Align | undefined): ButtonNode {
  const base = createLeafNode("button") as ButtonNode
  return {
    ...base,
    id,
    attrs: {
      ...base.attrs,
      text: anchor.textContent ?? "",
      href: anchor.getAttribute("href") ?? "",
      bgColor: anchor.style.backgroundColor || base.attrs.bgColor,
      textColor: anchor.style.color || base.attrs.textColor,
      align: align ?? "center",
    },
  }
}

function textBlock(
  id: string,
  align: Align | undefined,
  fontFamily: string | undefined,
  content: InlineNode[],
  level: 1 | 2 | 3 | null,
): TextNode | HeadingNode {
  if (level) return { id, type: "heading", attrs: { level, ...(align ? { align } : {}), ...(fontFamily ? { fontFamily } : {}) }, content }
  return { id, type: "text", attrs: { ...(align ? { align } : {}), ...(fontFamily ? { fontFamily } : {}) }, content }
}

function parseBlock(element: HTMLElement): EmailNode[] {
  if (element.tagName === "HR" || element.hasAttribute("data-email-divider")) {
    const base = createLeafNode("divider") as DividerNode
    return [{ ...base, id: keptId(element, "divider") }]
  }
  if (element.hasAttribute("data-email-raw")) {
    const base = createLeafNode("rawHtml")
    if (base.type !== "rawHtml") return []
    return [{ ...base, id: keptId(element, "raw"), attrs: { html: element.innerHTML } }]
  }
  if (element.hasAttribute("data-email-spacer")) {
    const height = Number(element.getAttribute("data-email-spacer"))
    const base = createLeafNode("spacer")
    if (base.type !== "spacer") return []
    return [{ ...base, id: keptId(element, "spacer"), attrs: { height: Number.isFinite(height) ? height : 24 } }]
  }
  const align = readAlign(element)
  const fontFamily = emailFamily(element.style.fontFamily)
  const level = element.tagName === "H1" ? 1 : element.tagName === "H2" ? 2 : element.tagName === "H3" ? 3 : null
  const out: EmailNode[] = []
  let buffer: Node[] = []
  const flush = () => {
    if (buffer.length === 0) return
    const holder = document.createElement("div")
    for (const node of buffer) holder.appendChild(node.cloneNode(true))
    buffer = []
    const content = readInline(holder)
    out.push(
      textBlock(
        out.length === 0 ? keptId(element, level ? "heading" : "text") : newNodeId("text"),
        align,
        fontFamily,
        content,
        out.length === 0 ? level : null,
      ),
    )
  }
  for (const child of element.childNodes) {
    if (child instanceof HTMLElement && isButton(child)) {
      flush()
      out.push(buttonFrom(child as HTMLAnchorElement, child.getAttribute("data-node-id") || keptId(element, "button"), align))
      continue
    }
    if (child instanceof HTMLElement && (child.tagName === "HR" || child.hasAttribute("data-email-divider"))) {
      flush()
      out.push(...parseBlock(child))
      continue
    }
    buffer.push(child)
  }
  flush()
  if (out.length === 0) {
    out.push(textBlock(keptId(element, level ? "heading" : "text"), align, fontFamily, [], level))
  }
  return out
}

function nodesFromEditor(root: HTMLElement): EmailNode[] {
  const blocks = [...root.childNodes].filter((node): node is HTMLElement => node instanceof HTMLElement)
  if (blocks.length === 0) {
    const content = readInline(root)
    return [textBlock(newNodeId("text"), undefined, undefined, content, null)]
  }
  return blocks.flatMap(parseBlock)
}

function safeHref(value: string): string | null {
  const href = value.trim()
  if (!href) return null
  if (/^\{\{[a-zA-Z0-9_]+\}\}$/.test(href)) return href
  try {
    const url = new URL(href)
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") return href
  } catch {
    return null
  }
  return null
}

function surfaceEmpty(document: EmailDocument): boolean {
  const leaves: LeafNode[] = []
  const visit = (node: EmailNode) => {
    if (node.type === "section") node.content.forEach(visit)
    else if (node.type === "row") node.content.forEach((column) => column.content.forEach((leaf) => leaves.push(leaf)))
    else if (node.type === "column") node.content.forEach((leaf) => leaves.push(leaf))
    else leaves.push(node)
  }
  document.content.forEach(visit)
  return leaves.every((leaf) => {
    if (leaf.type === "text" || leaf.type === "heading") {
      return !leaf.content.some((part) => (part.type === "text" ? part.text.trim() !== "" : part.type === "image"))
    }
    if (leaf.type === "image") return !leaf.attrs.src
    if (leaf.type === "button") return !leaf.attrs.text.trim()
    return leaf.type === "spacer"
  })
}

export interface EmailEditorProps {
  document: EmailDocument
  onChange: (document: EmailDocument) => void
  /** Merge tokens the composer offers, e.g. `firstName`. Inserted as `{{firstName}}`. */
  mergeFields?: string[]
  /** Sanitized sender signature, shown after the body and not part of the document. */
  signatureHtml?: string
  readOnly?: boolean
}

export function EmailEditor({ document, onChange, mergeFields = [], signatureHtml = "", readOnly = false }: EmailEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const rangeRef = useRef<Range | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const buttonIdRef = useRef<string | null>(null)
  const buttonUrlRef = useRef<HTMLInputElement>(null)
  const focusButtonUrl = useRef(false)
  const emitted = useRef("")
  const [fontId, setFontId] = useState(EDITOR_FONTS[0]!.id)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkHref, setLinkHref] = useState("https://")
  const [buttonHref, setButtonHref] = useState<string | null>(null)
  const [block, setBlock] = useState<"p" | "h1" | "h2" | "h3">("p")
  const [marks, setMarks] = useState({ bold: false, italic: false, underline: false, strike: false })
  const [align, setAlign] = useState<Align>("left")
  const [textColor, setTextColor] = useState("#18181b")
  const [highlightColor, setHighlightColor] = useState("#fef08a")

  const publish = useCallback(
    (root: HTMLElement) => {
      const next = canonicalDocument({ type: "doc", content: nodesFromEditor(root) })
      const key = JSON.stringify(next)
      if (key === emitted.current) return
      emitted.current = key
      onChange(next)
    },
    [onChange],
  )

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const key = JSON.stringify(canonicalDocument(document))
    if (key === emitted.current) return
    emitted.current = key
    root.innerHTML = editorHtml(document.content) || "<div><br></div>"
  }, [document])

  useEffect(() => {
    const onSelection = () => {
      const selection = window.getSelection()
      const root = rootRef.current
      if (!selection || selection.rangeCount === 0 || !root) return
      if (!root.contains(selection.anchorNode)) return
      rangeRef.current = selection.getRangeAt(0).cloneRange()
      const element = selection.anchorNode instanceof HTMLElement ? selection.anchorNode : selection.anchorNode?.parentElement
      const selectedImage = element?.closest("img")
      imageRef.current = selectedImage instanceof HTMLImageElement ? selectedImage : null
      const blockEl = element?.closest("h1, h2, h3, p, div")
      const tag = blockEl?.tagName
      setBlock(tag === "H1" ? "h1" : tag === "H2" ? "h2" : tag === "H3" ? "h3" : "p")
      const button = element?.closest("[data-email-button]")
      if (button instanceof HTMLAnchorElement) {
        buttonIdRef.current = button.getAttribute("data-node-id")
        setButtonHref(button.getAttribute("href") ?? "")
      } else {
        buttonIdRef.current = null
        setButtonHref(null)
      }
      setMarks({
        bold: window.document.queryCommandState("bold"),
        italic: window.document.queryCommandState("italic"),
        underline: window.document.queryCommandState("underline"),
        strike: window.document.queryCommandState("strikeThrough"),
      })
      const imageAlignValue = selectedImage instanceof HTMLImageElement ? imageAlign(selectedImage.getAttribute("data-align")) : undefined
      if (imageAlignValue) setAlign(imageAlignValue)
      else if (window.document.queryCommandState("justifyCenter")) setAlign("center")
      else if (window.document.queryCommandState("justifyRight")) setAlign("right")
      else if (window.document.queryCommandState("justifyLeft")) setAlign("left")
      const fore = cssColor(window.document.queryCommandValue("foreColor"))
      if (fore) setTextColor(fore)
      const back = cssColor(window.document.queryCommandValue("backColor"))
      if (back) setHighlightColor(back)
      const face = element?.closest("font")?.getAttribute("face") || (element instanceof HTMLElement ? element.style.fontFamily : "")
      const matched = matchEditorFont(face)
      if (matched) setFontId(matched.id)
      if (blockEl instanceof HTMLElement && blockEl.style.textAlign) {
        /* alignment is read from the block on the next paint via the document */
      }
    }
    window.document.addEventListener("selectionchange", onSelection)
    return () => window.document.removeEventListener("selectionchange", onSelection)
  }, [])

  useEffect(() => {
    const root = rootRef.current
    if (!root || readOnly) return
    let drag: { img: HTMLImageElement; startX: number; startWidth: number } | null = null
    const down = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element) {
        const button = target.closest("[data-email-button]")
        if (button instanceof HTMLAnchorElement && root.contains(button)) {
          buttonIdRef.current = button.getAttribute("data-node-id")
          setButtonHref(button.getAttribute("href") ?? "")
        }
      }
      if (!(target instanceof HTMLImageElement) || !root.contains(target)) return
      event.preventDefault()
      imageRef.current = target
      drag = { img: target, startX: event.clientX, startWidth: target.getBoundingClientRect().width }
    }
    const move = (event: PointerEvent) => {
      if (!drag) return
      const max = Math.max(48, root.clientWidth - 8)
      const next = Math.round(Math.min(max, Math.max(48, drag.startWidth + event.clientX - drag.startX)))
      drag.img.style.width = `${next}px`
    }
    const up = () => {
      if (!drag) return
      drag = null
      publish(root)
    }
    root.addEventListener("pointerdown", down)
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", up)
    return () => {
      root.removeEventListener("pointerdown", down)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", up)
    }
  }, [publish, readOnly])

  function restoreSelection(): HTMLDivElement | null {
    const root = rootRef.current
    if (!root) return null
    root.focus()
    const selection = window.getSelection()
    if (rangeRef.current && selection) {
      selection.removeAllRanges()
      selection.addRange(rangeRef.current)
    }
    return root
  }

  function applyAlign(align: Align) {
    setAlign(align)
    const root = rootRef.current
    const img = imageRef.current
    if (root && img && root.contains(img)) {
      img.setAttribute("data-align", align)
      img.style.display = "block"
      img.style.marginLeft = align === "center" || align === "right" ? "auto" : "0"
      img.style.marginRight = align === "center" || align === "left" ? "auto" : "0"
      publish(root)
      return
    }
    command(align === "center" ? "justifyCenter" : align === "right" ? "justifyRight" : "justifyLeft")
  }

  function command(name: string, value?: string) {
    const root = restoreSelection()
    if (!root) return
    window.document.execCommand(name, false, value)
    publish(root)
  }

  function applyFont(id: string) {
    const font = EDITOR_FONTS.find((item) => item.id === id) ?? EDITOR_FONTS[0]!
    setFontId(font.id)
    command("fontName", editorFontFace(font))
  }

  function applyLink(href: string) {
    const safe = safeHref(href)
    if (!safe) command("unlink")
    else command("createLink", safe)
    setLinkOpen(false)
  }

  function insertHtml(html: string) {
    command("insertHTML", html)
  }

  function insertButton() {
    const button = createLeafNode("button") as ButtonNode
    buttonIdRef.current = button.id
    focusButtonUrl.current = true
    setButtonHref(button.attrs.href)
    insertHtml(`<div>${buttonAnchor(button)}</div>`)
  }

  function insertDivider() {
    insertHtml(`<hr data-email-divider="1" data-node-id="${escapeAttr(newNodeId("divider"))}" />`)
  }

  async function insertImage(file: File) {
    if (!isAllowedImageMime(file.type)) {
      toast.error("Use a JPEG, PNG, GIF, or WebP image")
      return
    }
    if (file.size > IMAGE_MAX_BYTES) {
      toast.error(`Images must be ${formatFileSize(IMAGE_MAX_BYTES)} or smaller`)
      return
    }
    try {
      const src = await readFileAsDataUrl(file)
      const id = newNodeId("img")
      insertHtml(
        imageTag(id, src, "", file.name, file.size, undefined, undefined),
      )
    } catch {
      toast.error("Could not read that image")
    }
  }

  function updateButtonHref(href: string) {
    const root = rootRef.current
    const id = buttonIdRef.current
    if (!root || !id) return
    const button = root.querySelector(`[data-node-id="${CSS.escape(id)}"]`)
    if (!(button instanceof HTMLAnchorElement)) return
    button.setAttribute("href", href)
    setButtonHref(href)
    publish(root)
  }

  useEffect(() => {
    if (buttonHref == null || !focusButtonUrl.current) return
    focusButtonUrl.current = false
    buttonUrlRef.current?.focus()
    buttonUrlRef.current?.select()
  }, [buttonHref])

  const activeFont = EDITOR_FONTS.find((font) => font.id === fontId) ?? EDITOR_FONTS[0]!
  const empty = surfaceEmpty(document)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!readOnly && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b bg-white px-3 py-1.5">
          <div className="flex items-center gap-0.5 rounded-lg border border-border bg-white p-0.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="h-8 w-40 justify-between px-2 font-normal">
                  <span className="truncate" style={{ fontFamily: activeFont.family }}>
                    {activeFont.label}
                  </span>
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-52">
                {EDITOR_FONTS.map((font) => (
                  <DropdownMenuItem key={font.id} onSelect={() => applyFont(font.id)}>
                    <span className="truncate" style={{ fontFamily: font.family }}>
                      {font.label}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="h-8 w-32 justify-between px-2 font-normal">
                  <span className="truncate">{block === "h1" ? "Heading 1" : block === "h2" ? "Heading 2" : block === "h3" ? "Heading 3" : "Paragraph"}</span>
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuItem onSelect={() => command("formatBlock", "p")}>Paragraph</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => command("formatBlock", "h1")}>
                  <span className="text-2xl font-semibold">Heading 1</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => command("formatBlock", "h2")}>
                  <span className="text-xl font-semibold">Heading 2</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => command("formatBlock", "h3")}>
                  <span className="text-lg font-semibold">Heading 3</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex items-center rounded-lg border border-border bg-white p-0.5">
            <ToolbarButton label="Bold" pressed={marks.bold} onClick={() => command("bold")}>
              <Bold className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Italic" pressed={marks.italic} onClick={() => command("italic")}>
              <Italic className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Underline" pressed={marks.underline} onClick={() => command("underline")}>
              <Underline className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Strikethrough" pressed={marks.strike} onClick={() => command("strikeThrough")}>
              <Strikethrough className="size-3.5" />
            </ToolbarButton>
            <ColorMenu
              label="Text color"
              swatch={textColor}
              icon={<Type className="size-3.5" />}
              colors={TEXT_COLORS}
              onPick={(color) => {
                setTextColor(color)
                command("foreColor", color)
              }}
            />
            <ColorMenu
              label="Highlight"
              swatch={highlightColor}
              icon={<Highlighter className="size-3.5" />}
              colors={HIGHLIGHT_COLORS}
              onPick={(color) => {
                setHighlightColor(color)
                command("hiliteColor", color)
              }}
            />
          </div>
          <div className="flex items-center rounded-lg border border-border bg-white p-0.5">
            <ToolbarButton label="Align left" pressed={align === "left"} onClick={() => applyAlign("left")}>
              <AlignLeft className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Align center" pressed={align === "center"} onClick={() => applyAlign("center")}>
              <AlignCenter className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Align right" pressed={align === "right"} onClick={() => applyAlign("right")}>
              <AlignRight className="size-3.5" />
            </ToolbarButton>
          </div>
          <div className="flex items-center rounded-lg border border-border bg-white p-0.5">
            <ToolbarButton
              label="Link"
              pressed={linkOpen}
              onClick={() => {
                setLinkHref("https://")
                setLinkOpen((open) => !open)
              }}
            >
              <Link2 className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Image" onClick={() => fileRef.current?.click()}>
              <ImageIcon className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Button" pressed={buttonHref != null} onClick={insertButton}>
              <Square className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Divider" onClick={insertDivider}>
              <Minus className="size-3.5" />
            </ToolbarButton>
            {mergeFields.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="h-8 px-2 font-normal">
                    Field
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  {mergeFields.map((field) => (
                    <DropdownMenuItem key={field} onSelect={() => command("insertText", `{{${field}}}`)}>
                      {`{{${field}}}`}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      )}
      {!readOnly && (linkOpen || buttonHref != null) && (
        <form
          className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-white px-3 py-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (linkOpen) applyLink(linkHref)
            else buttonUrlRef.current?.blur()
          }}
        >
          {linkOpen && (
            <label className="flex min-w-52 flex-1 items-center gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">Link</span>
              <Input
                value={linkHref}
                onChange={(event) => setLinkHref(event.target.value)}
                aria-label="Link URL"
                placeholder="https://example.com"
                className="h-8"
                autoFocus
              />
            </label>
          )}
          {buttonHref != null && (
            <label className="flex min-w-52 flex-1 items-center gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">Button</span>
              <Input
                ref={buttonUrlRef}
                id="button-url"
                value={buttonHref}
                placeholder="https://example.com"
                onChange={(event) => updateButtonHref(event.target.value)}
                aria-label="Button link"
                className="h-8"
              />
            </label>
          )}
        </form>
      )}
      <div className="relative min-h-0 flex-1 overflow-y-auto bg-white px-8 py-6">
        {empty && !readOnly && (
          <span className="pointer-events-none absolute top-6 left-8 text-muted-foreground">Write the message</span>
        )}
        <div
          ref={rootRef}
          contentEditable={!readOnly}
          role="textbox"
          aria-label="Email body"
          aria-multiline="true"
          spellCheck
          className={cn(
            "letter-editor relative min-h-48 caret-foreground outline-none selection:bg-primary/15",
            "[&_a]:underline [&_a]:underline-offset-2 [&_a[data-email-button]]:no-underline",
            "[&_h1]:text-3xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h3]:text-xl [&_h3]:font-semibold",
            "[&_img]:my-2 [&_img]:max-w-full [&_hr]:my-4 [&_hr]:border-border",
          )}
          onInput={(event) => publish(event.currentTarget)}
          onBlur={(event) => publish(event.currentTarget)}
          onPaste={(event) => {
            event.preventDefault()
            const text = event.clipboardData.getData("text/plain")
            command("insertText", text)
          }}
        />
        {signatureHtml ? (
          <div className="mt-8 border-t pt-4">
            <p className="mb-2 text-xs text-muted-foreground">Signature</p>
            <div
              className="letter-editor"
              contentEditable={false}
              aria-readonly="true"
              dangerouslySetInnerHTML={{ __html: signatureHtml }}
            />
          </div>
        ) : null}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        className="hidden"
        aria-label="Choose image"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void insertImage(file)
        }}
      />
    </div>
  )
}

const TEXT_COLORS = ["#18181b", "#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#2563eb", "#7c3aed", "#db2777"]
const HIGHLIGHT_COLORS = ["#fef08a", "#bbf7d0", "#bfdbfe", "#fecaca", "#e9d5ff", "#fed7aa", "#e7e5e4"]

function ColorMenu({
  label,
  icon,
  swatch,
  colors,
  onPick,
}: {
  label: string
  icon: React.ReactNode
  swatch: string
  colors: string[]
  onPick: (color: string) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 flex-col gap-0.5"
          aria-label={label}
          onMouseDown={(event) => event.preventDefault()}
        >
          {icon}
          <span className="h-0.5 w-3.5 rounded-full" style={{ backgroundColor: swatch }} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto p-2">
        <div className="grid grid-cols-4 gap-1">
          {colors.map((color) => (
            <DropdownMenuItem
              key={color}
              aria-label={color}
              className="size-6 rounded-sm border p-0"
              style={{ backgroundColor: color }}
              onMouseDown={(event) => event.preventDefault()}
              onSelect={() => onPick(color)}
            />
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ToolbarButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string
  pressed?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn("size-8", pressed && "bg-muted text-foreground")}
      aria-label={label}
      aria-pressed={pressed}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
