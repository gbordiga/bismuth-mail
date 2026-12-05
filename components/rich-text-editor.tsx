"use client"

import { useState, useEffect, useRef, type ReactNode } from "react"
import DOMPurify from "isomorphic-dompurify"
import { isEmptyEditorHtml, sanitizeEditorHtml as purifyEditorHtml } from "@/lib/email-builder"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Link2,
  List as ListIcon,
  Pilcrow,
  RemoveFormatting,
  Code,
  FileCode2,
  Eye,
} from "lucide-react"

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function markdownToHtml(markdown: string): string {
  let html = escapeHtml(markdown)

  html = html.replace(/\r\n/g, "\n")

  html = html.replace(/^### (.+)$/gm, "<h3>$1</h3>")
  html = html.replace(/^## (.+)$/gm, "<h2>$1</h2>")
  html = html.replace(/^# (.+)$/gm, "<h1>$1</h1>")

  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
  html = html.replace(/__(.+?)__/g, "<strong>$1</strong>")
  html = html.replace(/(^|[^\*])\*(?!\*)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
  html = html.replace(/(^|[^_])_(.+?)_/g, "$1<em>$2</em>")
  html = html.replace(/~~(.+?)~~/g, "<s>$1</s>")
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')

  const lines = html.split("\n")
  const output: string[] = []
  let inList = false

  for (const line of lines) {
    const listMatch = line.match(/^\s*[-*]\s+(.+)$/)
    if (listMatch) {
      if (!inList) {
        output.push("<ul>")
        inList = true
      }
      output.push(`<li>${listMatch[1]}</li>`)
      continue
    }
    if (inList) {
      output.push("</ul>")
      inList = false
    }
    if (!line.trim()) {
      output.push("")
      continue
    }
    if (/^<h[1-3]>.*<\/h[1-3]>$/.test(line) || /^<ul>$/.test(line) || /^<\/ul>$/.test(line)) {
      output.push(line)
    } else {
      output.push(`<p>${line}</p>`)
    }
  }
  if (inList) output.push("</ul>")

  return output.join("\n").replace(/\n{3,}/g, "\n\n")
}

export function htmlToMarkdown(html: string): string {
  let md = html.replace(/\r\n/g, "\n")

  md = md.replace(/<(strong|b)>([\s\S]*?)<\/(strong|b)>/gi, "**$2**")
  md = md.replace(/<(em|i)>([\s\S]*?)<\/(em|i)>/gi, "*$2*")
  md = md.replace(/<(s|del|strike)>([\s\S]*?)<\/(s|del|strike)>/gi, "~~$2~~")
  md = md.replace(/<u>([\s\S]*?)<\/u>/gi, "$1")
  md = md.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)")

  md = md.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "# $1\n")
  md = md.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "## $1\n")
  md = md.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "### $1\n")
  md = md.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n")
  md = md.replace(/<br\s*\/?>/gi, "\n")
  md = md.replace(/<\/(p|div)>/gi, "\n")
  md = md.replace(/<\/(ul|ol)>/gi, "\n")

  md = DOMPurify.sanitize(md, {
    ALLOWED_TAGS: [],
    ALLOWED_ATTR: [],
    KEEP_CONTENT: true,
  })
    .replace(/&nbsp;/gi, " ")
    .replace(/\u00a0/g, " ")

  return md.replace(/\n{3,}/g, "\n\n").trim()
}

function sanitizeLinkHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed, window.location.origin)
    if (
      url.protocol === "http:" ||
      url.protocol === "https:" ||
      url.protocol === "mailto:" ||
      url.protocol === "tel:"
    ) {
      return url.href
    }
  } catch {
    return null
  }

  return null
}

function sanitizeEditorHtml(rawHtml: string): string {
  const purified = purifyEditorHtml(rawHtml)

  const parser = new DOMParser()
  const doc = parser.parseFromString(purified, "text/html")
  for (const anchor of Array.from(doc.querySelectorAll("a[href]"))) {
    const safeHref = sanitizeLinkHref(anchor.getAttribute("href") || "")
    if (!safeHref) {
      anchor.removeAttribute("href")
      continue
    }
    anchor.setAttribute("href", safeHref)

    if (anchor.getAttribute("target") === "_blank") {
      const rel = new Set((anchor.getAttribute("rel") || "").split(/\s+/).filter(Boolean))
      rel.add("noopener")
      rel.add("noreferrer")
      anchor.setAttribute("rel", Array.from(rel).join(" "))
    }
  }
  return doc.body.innerHTML
}

function setEditorHtml(target: HTMLDivElement, html: string) {
  const parser = new DOMParser()
  const doc = parser.parseFromString(html, "text/html")
  target.replaceChildren(...Array.from(doc.body.childNodes))
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = "Write your text here...",
  minHeight = "160px",
  maxHeight,
  toolbarEnd,
}: {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  minHeight?: string
  maxHeight?: string
  toolbarEnd?: ReactNode
}) {
  const constrainHeight = Boolean(maxHeight)
  const editableRef = useRef<HTMLDivElement>(null)
  const savedSelectionRef = useRef<Range | null>(null)
  const [mode, setMode] = useState<"visual" | "source" | "html">("visual")
  const [mdSource, setMdSource] = useState(() => htmlToMarkdown(value))
  const [htmlSource, setHtmlSource] = useState(value)
  const [hasLocalDraft, setHasLocalDraft] = useState(false)

  const [linkDialogOpen, setLinkDialogOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState("https://")
  const [linkText, setLinkText] = useState("")

  const displayValue = isEmptyEditorHtml(value) ? "" : value
  const currentMdSource = hasLocalDraft ? mdSource : htmlToMarkdown(displayValue)
  const currentHtmlSource = hasLocalDraft ? htmlSource : displayValue
  const showPlaceholder = mode === "visual" && isEmptyEditorHtml(hasLocalDraft ? htmlSource : value)

  useEffect(() => {
    if (mode !== "visual" || !editableRef.current) return
    if (document.activeElement === editableRef.current) return
    const safeHtml = sanitizeEditorHtml(displayValue)
    if (editableRef.current.innerHTML !== safeHtml) {
      setEditorHtml(editableRef.current, safeHtml)
    }
  }, [mode, displayValue])

  function saveSelection() {
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0) {
      savedSelectionRef.current = sel.getRangeAt(0).cloneRange()
    }
  }

  function restoreSelection() {
    const sel = window.getSelection()
    if (sel && savedSelectionRef.current) {
      sel.removeAllRanges()
      sel.addRange(savedSelectionRef.current)
    }
  }

  function exec(command: string, commandValue?: string) {
    restoreSelection()
    editableRef.current?.focus()
    document.execCommand(command, false, commandValue)
    saveSelection()
    emitChange()
  }

  function emitChange() {
    const rawHtml = editableRef.current?.innerHTML || ""
    const html = isEmptyEditorHtml(rawHtml) ? "" : sanitizeEditorHtml(rawHtml)
    if (html === value && !hasLocalDraft) return
    onChange(html)
    setMdSource(htmlToMarkdown(html))
    setHtmlSource(html)
    setHasLocalDraft(false)
  }

  function openLinkDialog(e: React.MouseEvent) {
    e.preventDefault()
    saveSelection()
    const sel = window.getSelection()
    const selected = sel?.toString() || ""
    setLinkText(selected)
    setLinkUrl("https://")
    setLinkDialogOpen(true)
  }

  function confirmLink() {
    setLinkDialogOpen(false)
    const safeHref = sanitizeLinkHref(linkUrl)
    if (!safeHref) return
    restoreSelection()
    editableRef.current?.focus()

    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0)
      range.deleteContents()
      const anchor = document.createElement("a")
      anchor.href = safeHref
      anchor.textContent = linkText || safeHref
      range.insertNode(anchor)
      range.setStartAfter(anchor)
      range.collapse(true)
      sel.removeAllRanges()
      sel.addRange(range)
    }

    saveSelection()
    emitChange()
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key === "b") {
      e.preventDefault()
      exec("bold")
    }
    if (mod && e.key === "i") {
      e.preventDefault()
      exec("italic")
    }
    if (mod && e.key === "u") {
      e.preventDefault()
      exec("underline")
    }
    if (mod && e.key === "k") {
      e.preventDefault()
      saveSelection()
      const sel = window.getSelection()
      setLinkText(sel?.toString() || "")
      setLinkUrl("https://")
      setLinkDialogOpen(true)
    }
  }

  function switchToSource() {
    const currentHtml =
      mode === "visual"
        ? editableRef.current?.innerHTML || value
        : mode === "html"
          ? currentHtmlSource
          : markdownToHtml(currentMdSource)
    setMdSource(htmlToMarkdown(currentHtml))
    setHtmlSource(currentHtml)
    setHasLocalDraft(true)
    setMode("source")
  }

  function switchToVisual() {
    const rawHtml = mode === "html" ? currentHtmlSource : markdownToHtml(currentMdSource)
    const html = isEmptyEditorHtml(rawHtml) ? "" : sanitizeEditorHtml(rawHtml)
    onChange(html)
    setHtmlSource(html)
    setMdSource(htmlToMarkdown(html))
    setHasLocalDraft(false)
    setMode("visual")
  }

  function switchToHtml() {
    const currentHtml =
      mode === "visual"
        ? editableRef.current?.innerHTML || value
        : mode === "source"
          ? markdownToHtml(currentMdSource)
          : currentHtmlSource
    setHtmlSource(currentHtml)
    setMdSource(htmlToMarkdown(currentHtml))
    setHasLocalDraft(true)
    setMode("html")
  }

  function handleSourceChange(nextMd: string) {
    setMdSource(nextMd)
    const converted = markdownToHtml(nextMd)
    const html = isEmptyEditorHtml(converted) ? "" : sanitizeEditorHtml(converted)
    setHtmlSource(html)
    setHasLocalDraft(true)
    onChange(html)
  }

  function handleHtmlChange(nextHtml: string) {
    const safeHtml = isEmptyEditorHtml(nextHtml) ? "" : sanitizeEditorHtml(nextHtml)
    setHtmlSource(nextHtml)
    setMdSource(htmlToMarkdown(safeHtml))
    setHasLocalDraft(true)
    onChange(safeHtml)
  }

  const tb = "h-7 w-7 p-0"
  const sep = <div className="mx-0.5 h-5 w-px bg-border" />

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {mode === "visual" && (
          <div className="flex flex-wrap items-center gap-0.5 rounded-md border bg-muted/30 p-0.5">
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Bold"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("bold")
                    }}
                  >
                    <Bold className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Bold (Ctrl+B)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Italic"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("italic")
                    }}
                  >
                    <Italic className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Italic (Ctrl+I)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Underline"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("underline")
                    }}
                  >
                    <Underline className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Underline (Ctrl+U)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Strikethrough"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("strikeThrough")
                    }}
                  >
                    <Strikethrough className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Strikethrough</TooltipContent>
              </Tooltip>

              {sep}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Insert link"
                    onMouseDown={openLinkDialog}
                  >
                    <Link2 className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Insert link (Ctrl+K)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Bullet list"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("insertUnorderedList")
                    }}
                  >
                    <ListIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Bullet list</TooltipContent>
              </Tooltip>

              {sep}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-1.5 text-xs font-bold"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("formatBlock", "h1")
                    }}
                  >
                    H1
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Heading 1</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-1.5 text-xs font-bold"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("formatBlock", "h2")
                    }}
                  >
                    H2
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Heading 2</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-1.5 text-xs font-bold"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("formatBlock", "h3")
                    }}
                  >
                    H3
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Heading 3</TooltipContent>
              </Tooltip>

              {sep}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Normal text"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("formatBlock", "p")
                    }}
                  >
                    <Pilcrow className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Normal text</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Clear formatting"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("removeFormat")
                    }}
                  >
                    <RemoveFormatting className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Clear formatting</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        )}
        <div className="min-w-0 flex-1" />
        <TooltipProvider delayDuration={300}>
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border bg-muted/30 p-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "visual" ? "secondary" : "ghost"}
                  className="h-7 w-7 p-0"
                  aria-label="Visual mode"
                  onClick={switchToVisual}
                >
                  <Eye className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Visual mode</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "source" ? "secondary" : "ghost"}
                  className="h-7 w-7 p-0"
                  aria-label="Markdown mode"
                  onClick={switchToSource}
                >
                  <Code className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Markdown mode</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "html" ? "secondary" : "ghost"}
                  className="h-7 w-7 p-0"
                  aria-label="Raw HTML mode"
                  onClick={switchToHtml}
                >
                  <FileCode2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Raw HTML mode</TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
        {toolbarEnd}
      </div>

      {mode === "visual" ? (
        <div className="relative">
          <div
            ref={editableRef}
            contentEditable
            suppressContentEditableWarning
            className={cn(
              "rounded-md border bg-card p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_ul]:ml-4 [&_ul]:list-disc [&_ol]:ml-4 [&_ol]:list-decimal [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mb-1 [&_a]:text-blue-600 [&_a]:underline [&_p]:mb-1 [&_img]:max-w-full [&_img]:h-auto [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1",
              constrainHeight ? "overflow-y-auto" : "overflow-visible",
            )}
            aria-label="Email body editor"
            aria-placeholder={placeholder}
            style={{ minHeight, maxHeight }}
            onInput={() => {
              saveSelection()
              emitChange()
            }}
            onKeyDown={handleKeyDown}
            onMouseUp={saveSelection}
            onKeyUp={saveSelection}
          />
          {showPlaceholder && (
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden p-3 text-sm text-muted-foreground"
              aria-hidden="true"
            >
              {placeholder}
            </div>
          )}
        </div>
      ) : mode === "source" ? (
        <Textarea
          className={cn(
            "max-h-none bg-card font-mono text-xs dark:bg-card",
            constrainHeight ? "field-sizing-fixed resize-none overflow-y-auto" : "field-sizing-content resize-y",
          )}
          style={{ minHeight, maxHeight, height: constrainHeight ? maxHeight : undefined }}
          value={currentMdSource}
          onChange={(e) => handleSourceChange(e.target.value)}
          placeholder={"# Heading\n\nWrite **bold**, *italic*, and [links](https://...) in markdown."}
        />
      ) : (
        <Textarea
          className={cn(
            "max-h-none bg-card font-mono text-xs dark:bg-card",
            constrainHeight ? "field-sizing-fixed resize-none overflow-y-auto" : "field-sizing-content resize-y",
          )}
          style={{ minHeight, maxHeight, height: constrainHeight ? maxHeight : undefined }}
          value={currentHtmlSource}
          onChange={(e) => handleHtmlChange(e.target.value)}
          placeholder={"<p>Write raw HTML here...</p>"}
        />
      )}

      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Insert Link</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="link-url" className="text-xs">
                URL
              </Label>
              <Input
                id="link-url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://example.com"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    confirmLink()
                  }
                }}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="link-text" className="text-xs">
                Text (optional)
              </Label>
              <Input
                id="link-text"
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                placeholder="Link text"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    confirmLink()
                  }
                }}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setLinkDialogOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={confirmLink} disabled={!linkUrl || linkUrl === "https://"}>
              Insert
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
