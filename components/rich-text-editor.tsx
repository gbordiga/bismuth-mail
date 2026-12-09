"use client"

import { useState, useEffect, useRef, type ReactNode } from "react"
import { isEmptyEditorHtml, sanitizeEditorHtml as purifyEditorHtml } from "@/lib/email-builder"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  EDITOR_FONTS,
  emailFontFamily,
  editorFontById,
  matchEditorFont,
  type EditorFont,
} from "@/lib/editor-fonts"
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Link2,
  List as ListIcon,
  ListOrdered,
  Redo2,
  Undo2,
  Pilcrow,
  RemoveFormatting,
  FileCode2,
  Eye,
  ChevronDown,
  Type,
  Check,
} from "lucide-react"

/**
 * Formatting at the caret, so the toolbar can show which commands are on. The editor uses
 * execCommand, so this is the only way to know the current state.
 */
interface EditorFormats {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  bullets: boolean
  numbers: boolean
  align: "left" | "center" | "right" | null
  block: "p" | "h1" | "h2" | "h3" | null
}

const EMPTY_FORMATS: EditorFormats = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  bullets: false,
  numbers: false,
  align: null,
  block: null,
}

function readFormats(): EditorFormats {
  try {
    const state = (command: string) => {
      try {
        return document.queryCommandState(command)
      } catch {
        return false
      }
    }
    // queryCommandValue returns the block tag name for formatBlock in Chromium.
    const block = document.queryCommandValue("formatBlock").replace(/[<>]/g, "").toLowerCase()
    return {
      bold: state("bold"),
      italic: state("italic"),
      underline: state("underline"),
      strike: state("strikeThrough"),
      bullets: state("insertUnorderedList"),
      numbers: state("insertOrderedList"),
      align: state("justifyCenter") ? "center" : state("justifyRight") ? "right" : state("justifyLeft") ? "left" : null,
      block: block === "h1" || block === "h2" || block === "h3" ? block : block === "p" ? "p" : null,
    }
  } catch {
    return EMPTY_FORMATS
  }
}

const PARAGRAPH_STYLES = [
  { id: "p", label: "Normal text", className: "" },
  { id: "h1", label: "Heading 1", className: "text-lg font-semibold" },
  { id: "h2", label: "Heading 2", className: "text-base font-semibold" },
  { id: "h3", label: "Heading 3", className: "text-sm font-semibold" },
] as const

function formatsEqual(a: EditorFormats, b: EditorFormats) {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.bullets === b.bullets &&
    a.numbers === b.numbers &&
    a.align === b.align &&
    a.block === b.block
  )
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
  variant = "field",
  fill = false,
}: {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  minHeight?: string
  maxHeight?: string
  toolbarEnd?: ReactNode
  variant?: "field" | "letter"
  fill?: boolean
}) {
  const constrainHeight = Boolean(maxHeight)
  const editableRef = useRef<HTMLDivElement>(null)
  const savedSelectionRef = useRef<Range | null>(null)
  const [mode, setMode] = useState<"visual" | "html">("visual")
  const [htmlSource, setHtmlSource] = useState(value)
  const [hasLocalDraft, setHasLocalDraft] = useState(false)

  const [linkDialogOpen, setLinkDialogOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState("https://")
  const [linkText, setLinkText] = useState("")
  const [activeFontId, setActiveFontId] = useState<string>("default")
  const [formats, setFormats] = useState(EMPTY_FORMATS)

  const displayValue = isEmptyEditorHtml(value) ? "" : value
  const activeFont = editorFontById(activeFontId)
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
    syncFormats()
    emitChange()
  }

  /** Refreshes the toolbar's pressed state from the caret, avoiding a render when nothing moved. */
  function syncFormats() {
    const next = readFormats()
    setFormats((current) => (formatsEqual(current, next) ? current : next))
  }

  function syncActiveFontFromSelection() {
    try {
      const face = document.queryCommandValue("fontName")
      const matched = matchEditorFont(face)
      setActiveFontId(matched?.id ?? "default")
    } catch {
      setActiveFontId("default")
    }
  }

  function applyFont(font: EditorFont) {
    restoreSelection()
    editableRef.current?.focus()
    const stack = emailFontFamily(font)
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0).collapsed) {
      const range = sel.getRangeAt(0)
      const span = document.createElement("span")
      span.style.fontFamily = stack
      span.appendChild(range.extractContents())
      range.insertNode(span)
      range.selectNodeContents(span)
      sel.removeAllRanges()
      sel.addRange(range)
    } else {
      const primary = font.google ?? stack.split(",")[0]?.replace(/['"]/g, "").trim() ?? font.label
      document.execCommand("fontName", false, primary)
    }
    setActiveFontId(font.id)
    saveSelection()
    syncFormats()
    emitChange()
  }

  function emitChange() {
    const rawHtml = editableRef.current?.innerHTML || ""
    const html = isEmptyEditorHtml(rawHtml) ? "" : sanitizeEditorHtml(rawHtml)
    if (html === value && !hasLocalDraft) return
    onChange(html)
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

  function switchToVisual() {
    const rawHtml = mode === "html" ? currentHtmlSource : editableRef.current?.innerHTML || value
    const html = isEmptyEditorHtml(rawHtml) ? "" : sanitizeEditorHtml(rawHtml)
    onChange(html)
    setHtmlSource(html)
    setHasLocalDraft(false)
    setMode("visual")
  }

  function switchToHtml() {
    const currentHtml = mode === "visual" ? editableRef.current?.innerHTML || value : currentHtmlSource
    setHtmlSource(currentHtml)
    setHasLocalDraft(true)
    setFormats(EMPTY_FORMATS)
    setMode("html")
  }

  function handleHtmlChange(nextHtml: string) {
    const safeHtml = isEmptyEditorHtml(nextHtml) ? "" : sanitizeEditorHtml(nextHtml)
    setHtmlSource(nextHtml)
    setHasLocalDraft(true)
    onChange(safeHtml)
  }

  const tb = "h-7 w-7 p-0"
  /** Shared pressed look, so the toolbar shows what is on at the caret. */
  const activeTb = "bg-accent text-accent-foreground"
  const tbFor = (active: boolean) => cn(tb, active && activeTb)
  const sep = <div className="h-5 w-px shrink-0 bg-border" aria-hidden="true" />

  const letterToolbar = variant === "letter"

  return (
    <div className={cn(fill ? "flex min-h-0 flex-1 flex-col" : "grid gap-2")}>
      <div
        className={cn(
          "flex flex-wrap items-center gap-0.5",
          letterToolbar && "shrink-0 border-b px-6 py-1.5",
          variant === "field" && "rounded-md border bg-muted/30 p-1",
        )}
      >
        <TooltipProvider delayDuration={300}>
          {mode === "visual" && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Undo"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("undo")
                    }}
                  >
                    <Undo2 className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Undo (Ctrl+Z)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tb}
                    aria-label="Redo"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("redo")
                    }}
                  >
                    <Redo2 className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Redo (Ctrl+Shift+Z)</TooltipContent>
              </Tooltip>

              {sep}

              <DropdownMenu
                onOpenChange={(open) => {
                  if (open) {
                    saveSelection()
                    syncActiveFontFromSelection()
                  }
                }}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-1.5 font-normal"
                        aria-label="Font"
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <Type className="size-3.5 shrink-0" />
                        <span className="max-w-[5rem] truncate" style={{ fontFamily: activeFont.family }}>
                          {activeFont.label}
                        </span>
                        <ChevronDown className="size-3 opacity-60" />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Font</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="start" className="w-52">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                    Modern free fonts
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {EDITOR_FONTS.map((font) => (
                    <DropdownMenuItem
                      key={font.id}
                      className="gap-2"
                      onSelect={(event) => {
                        event.preventDefault()
                        applyFont(font)
                      }}
                    >
                      <Check
                        className={cn("size-3.5 shrink-0", activeFontId === font.id ? "opacity-100" : "opacity-0")}
                      />
                      <span className="min-w-0 flex-1 truncate" style={{ fontFamily: font.family }}>
                        {font.label}
                      </span>
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{font.kind}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>

              {sep}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tbFor(formats.bold)}
                    aria-label="Bold"
                    aria-pressed={formats.bold}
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
                    className={tbFor(formats.italic)}
                    aria-label="Italic"
                    aria-pressed={formats.italic}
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
                    className={tbFor(formats.underline)}
                    aria-label="Underline"
                    aria-pressed={formats.underline}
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
                    className={tbFor(formats.strike)}
                    aria-label="Strikethrough"
                    aria-pressed={formats.strike}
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
                    className={tbFor(formats.bullets)}
                    aria-label="Bullet list"
                    aria-pressed={formats.bullets}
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
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tbFor(formats.numbers)}
                    aria-label="Numbered list"
                    aria-pressed={formats.numbers}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("insertOrderedList")
                    }}
                  >
                    <ListOrdered className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Numbered list</TooltipContent>
              </Tooltip>

              {sep}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tbFor(formats.align === "left")}
                    aria-label="Align left"
                    aria-pressed={formats.align === "left"}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("justifyLeft")
                    }}
                  >
                    <AlignLeft className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Align left</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tbFor(formats.align === "center")}
                    aria-label="Align center"
                    aria-pressed={formats.align === "center"}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("justifyCenter")
                    }}
                  >
                    <AlignCenter className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Align center</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={tbFor(formats.align === "right")}
                    aria-label="Align right"
                    aria-pressed={formats.align === "right"}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      exec("justifyRight")
                    }}
                  >
                    <AlignRight className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Align right</TooltipContent>
              </Tooltip>

              {sep}

              <DropdownMenu
                onOpenChange={(open) => {
                  if (open) saveSelection()
                }}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-1.5 font-medium"
                        aria-label="Paragraph style"
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <span className="w-5 shrink-0 text-center">
                          {formats.block === "h1" ? "H1" : formats.block === "h2" ? "H2" : formats.block === "h3" ? "H3" : <Pilcrow className="mx-auto size-3.5" />}
                        </span>
                        <ChevronDown className="size-3 opacity-60" />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Paragraph style</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="start" className="w-44">
                  {PARAGRAPH_STYLES.map((style) => (
                    <DropdownMenuItem
                      key={style.id}
                      className="gap-2"
                      onSelect={(event) => {
                        event.preventDefault()
                        exec("formatBlock", style.id)
                      }}
                    >
                      <Check className={cn("size-3.5 shrink-0", formats.block === style.id ? "opacity-100" : "opacity-0")} />
                      <span className={cn("min-w-0 flex-1 truncate", style.className)}>{style.label}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>

              {sep}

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

              {sep}
            </>
          )}
          {/* The mode switch and the caller's slots sit together at the end of the row. */}
          <div className="ml-auto flex items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className={cn("h-7 w-7 p-0", mode === "visual" && activeTb)}
                  aria-label="Visual mode"
                  aria-pressed={mode === "visual"}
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
                  variant="ghost"
                  className={cn("h-7 w-7 p-0", mode === "html" && activeTb)}
                  aria-label="Raw HTML mode"
                  aria-pressed={mode === "html"}
                  onClick={switchToHtml}
                >
                  <FileCode2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Raw HTML mode</TooltipContent>
            </Tooltip>
            {toolbarEnd ? (
              <>
                {sep}
                {toolbarEnd}
              </>
            ) : null}
          </div>
        </TooltipProvider>
      </div>

      {mode === "visual" ? (
        <div className={cn("relative", fill && "min-h-0 flex-1 overflow-y-auto")}>
          <div
            ref={editableRef}
            contentEditable
            suppressContentEditableWarning
            className={cn(
              "letter-editor bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&_ul]:ml-4 [&_ul]:list-disc [&_ol]:ml-4 [&_ol]:list-decimal [&_h1]:text-[2rem] [&_h2]:text-2xl [&_h3]:text-lg [&_a]:text-blue-600 [&_a]:underline [&_img]:max-w-full [&_img]:h-auto [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-neutral-200 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:border-neutral-200 [&_td]:px-2 [&_td]:py-1",
              variant === "letter" && "px-6 py-8",
              variant === "field" && "rounded-md border px-3 py-2.5 text-sm",
              fill && "min-h-full",
              !fill && (constrainHeight ? "overflow-y-auto" : "overflow-visible"),
            )}
            aria-label="Email body editor"
            aria-placeholder={placeholder}
            style={fill ? undefined : { minHeight, maxHeight }}
            onInput={() => {
              saveSelection()
              emitChange()
            }}
            onKeyDown={handleKeyDown}
            onMouseUp={() => {
              saveSelection()
              syncActiveFontFromSelection()
              syncFormats()
            }}
            onKeyUp={() => {
              saveSelection()
              syncActiveFontFromSelection()
              syncFormats()
            }}
          />
          {showPlaceholder && (
            <div
              className={cn(
                "pointer-events-none absolute inset-0 overflow-hidden text-neutral-500",
                variant === "letter" && "px-6 py-8 text-base",
                variant === "field" && "px-3 py-2.5 text-sm",
              )}
              aria-hidden="true"
            >
              {placeholder}
            </div>
          )}
        </div>
      ) : (
        <Textarea
          className={cn(
            "max-h-none bg-card font-mono text-xs dark:bg-card",
            fill && "min-h-0 flex-1 resize-none overflow-y-auto",
            !fill && (constrainHeight ? "field-sizing-fixed resize-none overflow-y-auto" : "field-sizing-content resize-y"),
          )}
          style={fill ? undefined : { minHeight, maxHeight, height: constrainHeight ? maxHeight : undefined }}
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
