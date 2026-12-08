"use client"

import { useState, useEffect, useCallback, useRef, type ReactNode } from "react"
import { Link, useRouter } from "@/components/router-compat"
import { liveQuery } from "dexie"
import { useDbQuery } from "@/hooks/use-db-table"
import { db, type Newsletter, type Sender, type EmailList, type Contact, type Template } from "@/lib/db"
import { useCampaignLeaveGuard } from "@/components/campaign-leave-context"
import { Page } from "@/components/page-layout"
import { SendConfirmDialog, type SendConfirmFlags } from "@/components/send-confirm-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Eye,
  Type,
  ImageIcon,
  SeparatorHorizontal,
  RectangleHorizontal,
  ArrowUp,
  ArrowDown,
  Code,
  Check,
  ChevronDown,
  SlidersHorizontal,
  Braces,
  Columns2,
  Upload,
  Paperclip,
  Plus,
  Send,
  Trash2,
  X,
  LayoutTemplate,
  BookmarkPlus,
  CircleQuestionMark,
  ScrollText,
} from "lucide-react"
import { toast } from "sonner"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { ColumnsBlockEditor } from "@/components/columns-block-editor"
import { RichTextEditor } from "@/components/rich-text-editor"
import { Switch } from "@/components/ui/switch"

import { cn } from "@/lib/utils"
import { type BlockType, type EditorBlock, isEmptyEditorHtml } from "@/lib/email-builder"
import {
  ATTACHMENT_MAX_BYTES,
  IMAGE_MAX_BYTES,
  MAX_CAMPAIGN_ATTACHMENTS,
  formatFileSize,
  isAllowedImageMime,
  listCampaignAttachments,
  mergeCampaignBlocks,
  parseDataUrl,
  splitCampaignBlocks,
} from "@/lib/attachments"
import { serializeColumnsContent } from "@/lib/columns"
import { buildCampaignPreviewHtml, buildCampaignPreviewPreheader, buildCampaignPreviewSubject } from "@/lib/preview"
import { resolveCampaignRecipients, saveCampaignDraft } from "@/lib/repositories/campaign-repository"
import { blocksForTemplate } from "@/lib/templates"
import {
  campaignDraftSnapshot,
  campaignLeaveAction,
  campaignPhasePath,
  canPersistCampaignDraft,
  isCampaignDraftDirty,
  isSendReady,
  type CampaignDraftFields,
} from "@/lib/operator"
import { useSending } from "@/lib/sending-context"
import { registerCloseFlush } from "@/lib/close-guard"

function generateId() {
  return Math.random().toString(36).substring(2, 9)
}

function normalizeBlocks(blocks: EditorBlock[]): EditorBlock[] {
  return blocks.map((block) =>
    block.type === "text" && isEmptyEditorHtml(block.content) ? { ...block, content: "" } : block,
  )
}

function blocksFromNewsletter(newsletter: Newsletter | null): EditorBlock[] {
  if (!newsletter) return [createBlock("text")]
  try {
    return normalizeBlocks(JSON.parse(newsletter.htmlContent))
  } catch {
    return [{ id: generateId(), type: "html", content: newsletter.htmlContent, props: {} }]
  }
}

function createBlock(type: BlockType): EditorBlock {
  switch (type) {
    case "text":
      return { id: generateId(), type, content: "", props: {} }
    case "image":
      return { id: generateId(), type, content: "", props: { alt: "", width: "100%", align: "center" } }
    case "button":
      return {
        id: generateId(),
        type,
        content: "Click Here",
        props: { href: "https://", bgColor: "#3b82f6", textColor: "#ffffff", align: "center" },
      }
    case "divider":
      return { id: generateId(), type, content: "", props: { color: "#e5e7eb", thickness: "1" } }
    case "html":
      return { id: generateId(), type, content: "<div>\n  \n</div>", props: {} }
    case "columns":
      return { id: generateId(), type, content: serializeColumnsContent({ left: [], right: [] }), props: {} }
    case "attachment":
      return { id: generateId(), type, content: "", props: { filename: "", mimeType: "", size: "0" } }
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"))
    reader.readAsDataURL(file)
  })
}

function FilePickerButton({
  id,
  accept,
  label,
  onFile,
  iconOnly = false,
  icon: Icon = Upload,
}: {
  id: string
  accept: string
  label: string
  onFile: (file: File) => void
  iconOnly?: boolean
  icon?: typeof Upload
}) {
  const picker = (
    <label htmlFor={id} className="cursor-pointer">
      <Button
        variant={iconOnly ? "ghost" : "outline"}
        size={iconOnly ? "icon" : "sm"}
        className={iconOnly ? "size-8" : undefined}
        asChild
      >
        <span className={iconOnly ? "flex items-center justify-center" : undefined}>
          <Icon className="size-3.5" />
          {iconOnly ? <span className="sr-only">{label}</span> : label}
        </span>
      </Button>
    </label>
  )

  return (
    <>
      {iconOnly ? (
        <Tooltip>
          <TooltipTrigger asChild>{picker}</TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ) : (
        picker
      )}
      <input
        id={id}
        type="file"
        accept={accept}
        className="hidden"
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) onFile(file)
        }}
      />
    </>
  )
}

type ContentBlockType = Exclude<BlockType, "attachment">

function FieldHint({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen} delayDuration={200}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          tabIndex={-1}
          className="size-6 text-muted-foreground"
          aria-label={label}
          onPointerEnter={() => setOpen(true)}
          onPointerLeave={() => setOpen(false)}
          onFocus={(event) => {
            // Popover autofocus must not open this hint
            event.preventDefault()
            setOpen(false)
          }}
        >
          <CircleQuestionMark className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64 text-left">
        {children}
      </TooltipContent>
    </Tooltip>
  )
}

function ComposeToField({
  lists,
  selectedListIds,
  onToggle,
  listCounts,
}: {
  lists: EmailList[]
  selectedListIds: number[]
  onToggle: (id: number) => void
  listCounts: Record<number, number>
}) {
  const [open, setOpen] = useState(false)
  const selected = selectedListIds.map((id) => {
    const list = lists.find((item) => item.id === id)
    return { id, name: list?.name ?? "Removed list", missing: !list }
  })
  const options = lists.filter((list) => list.id != null)

  if (options.length === 0 && selectedListIds.length === 0) {
    return (
      <Link href="/lists" className="inline-flex h-8 items-center text-sm text-muted-foreground underline-offset-4 hover:underline">
        Create a list…
      </Link>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label="To"
          className="flex h-auto min-h-8 w-full items-center justify-between gap-2 border-0 bg-transparent px-0 py-0 text-sm shadow-none outline-none focus-visible:ring-0"
        >
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left">
            {selected.length === 0 ? (
              <span className="text-muted-foreground">Select lists…</span>
            ) : (
              selected.map((item) => (
                <span
                  key={item.id}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border bg-secondary px-2 py-0.5 text-xs text-secondary-foreground"
                >
                  <span className="truncate">{item.name}</span>
                  <span
                    role="button"
                    tabIndex={0}
                    className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${item.name}`}
                    onClick={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      onToggle(item.id)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        event.stopPropagation()
                        onToggle(item.id)
                      }
                    }}
                  >
                    <X className="size-3" />
                  </span>
                </span>
              ))
            )}
          </span>
          <ChevronDown className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] min-w-[16rem] p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="max-h-56 overflow-y-auto" role="listbox" aria-multiselectable="true">
          {options.map((list) => {
            const id = list.id!
            const isSelected = selectedListIds.includes(id)
            const count = listCounts[id] ?? 0
            return (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className="relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-left text-sm outline-hidden hover:bg-accent hover:text-accent-foreground"
                onClick={() => onToggle(id)}
              >
                <span className="min-w-0 flex-1 truncate">{list.name}</span>
                <Badge
                  variant="secondary"
                  className="h-5 min-w-5 justify-center px-1.5 tabular-nums"
                  aria-label={`${count} ${count === 1 ? "contact" : "contacts"}`}
                >
                  {count}
                </Badge>
                <span className="absolute right-2 flex size-3.5 items-center justify-center">
                  <Check className={cn("size-4", isSelected ? "opacity-100" : "opacity-0")} />
                </span>
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function BlockChrome({
  canInsertField,
  mergeFields,
  onInsertField,
  onMoveUp,
  onMoveDown,
  onRemove,
  disableUp,
  disableDown,
  bare = false,
  showReorder = true,
}: {
  canInsertField: boolean
  mergeFields: string[]
  onInsertField: (field: string) => void
  onMoveUp: () => void
  onMoveDown: () => void
  onRemove: () => void
  disableUp: boolean
  disableDown: boolean
  bare?: boolean
  showReorder?: boolean
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center",
        bare ? "gap-0.5" : "rounded-md border bg-muted/30 p-0.5",
      )}
    >
      {canInsertField && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
              <Braces className="mr-1 size-3.5" />
              Field
              <ChevronDown className="ml-0.5 size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {mergeFields.map((field) => (
              <DropdownMenuItem key={field} onClick={() => onInsertField(field)}>
                {`{{${field}}}`}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {showReorder && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label="Move block up"
                onClick={onMoveUp}
                disabled={disableUp}
              >
                <ArrowUp className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Move up</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label="Move block down"
                onClick={onMoveDown}
                disabled={disableDown}
              >
                <ArrowDown className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Move down</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-destructive"
                aria-label="Remove block"
                onClick={onRemove}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Remove</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  )
}

function BlockEditor({
  blocks,
  setBlocks,
  mergeFields,
  footer,
}: {
  blocks: EditorBlock[]
  setBlocks: (blocks: EditorBlock[]) => void
  mergeFields: string[]
  footer?: ReactNode
}) {
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null)

  function addBlock(type: ContentBlockType) {
    setBlocks([...blocks, createBlock(type)])
  }

  function updateBlock(id: string, updates: Partial<EditorBlock>) {
    setBlocks(blocks.map((b) => (b.id === id ? { ...b, ...updates } : b)))
  }

  function removeBlock(id: string) {
    setBlocks(blocks.filter((b) => b.id !== id))
    if (activeBlockId === id) setActiveBlockId(null)
  }

  function moveBlock(id: string, dir: -1 | 1) {
    const idx = blocks.findIndex((b) => b.id === id)
    if (idx < 0) return
    const newIdx = idx + dir
    if (newIdx < 0 || newIdx >= blocks.length) return
    const newBlocks = [...blocks]
    const temp = newBlocks[idx]
    newBlocks[idx] = newBlocks[newIdx]
    newBlocks[newIdx] = temp
    setBlocks(newBlocks)
  }

  function blockChrome(block: EditorBlock, idx: number, bare = false) {
    return (
      <BlockChrome
        bare={bare}
        showReorder={blocks.length > 1}
        canInsertField={
          (block.type === "text" || block.type === "html" || block.type === "button") && mergeFields.length > 0
        }
        mergeFields={mergeFields}
        onInsertField={(field) => insertMergeField(block.id, field)}
        onMoveUp={() => moveBlock(block.id, -1)}
        onMoveDown={() => moveBlock(block.id, 1)}
        onRemove={() => removeBlock(block.id)}
        disableUp={idx === 0}
        disableDown={idx === blocks.length - 1}
      />
    )
  }

  function insertMergeField(blockId: string, field: string) {
    const block = blocks.find((b) => b.id === blockId)
    if (!block) return
    const tag = `{{${field}}}`
    if (block.type === "text" || block.type === "html" || block.type === "button") {
      updateBlock(blockId, { content: block.content + tag })
    }
  }

  async function handleImageUpload(block: EditorBlock, file: File) {
    if (!isAllowedImageMime(file.type)) {
      toast.error("Use a JPEG, PNG, GIF, or WebP image")
      return
    }
    if (file.size > IMAGE_MAX_BYTES) {
      toast.error(`Images must be ${formatFileSize(IMAGE_MAX_BYTES)} or smaller`)
      return
    }
    try {
      const content = await readFileAsDataUrl(file)
      updateBlock(block.id, {
        content,
        props: {
          ...block.props,
          filename: file.name,
          mimeType: file.type,
          size: String(file.size),
        },
      })
    } catch {
      toast.error("Could not read that image")
    }
  }

  return (
    <div className="flex min-h-[320px] flex-col">
      <div className="flex w-full flex-col">
      {blocks.length === 0 && (
        <div className="flex flex-col items-start gap-1 px-6 py-10">
          <p className="text-sm font-medium">This message is empty</p>
          <p className="text-sm text-muted-foreground">Insert text, an image, or a button.</p>
        </div>
      )}
      {blocks.map((block, idx) => {
        const isPrimaryText =
          block.type === "text" && blocks.find((item) => item.type === "text")?.id === block.id
        return (
        <div
          key={block.id}
          className={cn("group py-2", activeBlockId === block.id && blocks.length > 1 && "bg-muted/15")}
          onClick={() => setActiveBlockId(block.id)}
        >
          <div className={block.type === "text" ? undefined : "px-6"}>
            {block.type !== "text" && <div className="mb-1 flex justify-end">{blockChrome(block, idx)}</div>}
            {block.type === "text" && (
              <RichTextEditor
                variant="letter"
                placeholder="Write your message"
                value={block.content}
                onChange={(html) => updateBlock(block.id, { content: html })}
                toolbarEnd={blockChrome(block, idx, true)}
                toolbarExtra={
                  isPrimaryText ? (
                    <>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="ghost" size="sm" className="h-7 px-2">
                            <Plus className="size-3.5" />
                            Insert
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          <DropdownMenuItem onClick={() => addBlock("text")}>
                            <Type className="size-3.5" />
                            Text
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => addBlock("image")}>
                            <ImageIcon className="size-3.5" />
                            Image
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => addBlock("button")}>
                            <RectangleHorizontal className="size-3.5" />
                            Button
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => addBlock("divider")}>
                            <SeparatorHorizontal className="size-3.5" />
                            Divider
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => addBlock("html")}>
                            <Code className="size-3.5" />
                            HTML
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => addBlock("columns")}>
                            <Columns2 className="size-3.5" />
                            Columns
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      {footer}
                    </>
                  ) : undefined
                }
              />
            )}
            {block.type === "image" && (
              <div className="grid gap-3">
                {parseDataUrl(block.content) ? (
                  <div className="grid gap-2">
                    <div className="overflow-hidden rounded-md border bg-muted/30">
                      <img
                        src={block.content}
                        alt={block.props.alt || block.props.filename || "Uploaded image"}
                        className="mx-auto max-h-48 object-contain"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {block.props.filename || "Uploaded image"}
                        {Number(block.props.size) > 0 ? ` · ${formatFileSize(Number(block.props.size))}` : ""}
                      </p>
                      <FilePickerButton
                        id={`image-upload-${block.id}`}
                        accept="image/jpeg,image/png,image/gif,image/webp"
                        label="Replace"
                        onFile={(file) => void handleImageUpload(block, file)}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          updateBlock(block.id, {
                            content: "",
                            props: { ...block.props, filename: "", mimeType: "", size: "0" },
                          })
                        }
                      >
                        <X className="mr-1 size-3.5" />
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-2">
                    <div className="grid gap-1">
                      <Label className="text-xs">Image URL</Label>
                      <Input
                        value={block.content}
                        onChange={(e) => updateBlock(block.id, { content: e.target.value })}
                        placeholder="https://example.com/image.jpg"
                        className="text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <FilePickerButton
                        id={`image-upload-${block.id}`}
                        accept="image/jpeg,image/png,image/gif,image/webp"
                        label="Upload image"
                        onFile={(file) => void handleImageUpload(block, file)}
                      />
                      <p className="text-xs text-muted-foreground">
                        JPEG, PNG, GIF, or WebP · max {formatFileSize(IMAGE_MAX_BYTES)}
                      </p>
                    </div>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="grid gap-1">
                    <Label className="text-xs">Alt Text</Label>
                    <Input
                      value={block.props.alt || ""}
                      onChange={(e) => updateBlock(block.id, { props: { ...block.props, alt: e.target.value } })}
                      className="text-xs"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-xs">Width</Label>
                    <Input
                      value={block.props.width || "100%"}
                      onChange={(e) => updateBlock(block.id, { props: { ...block.props, width: e.target.value } })}
                      className="text-xs"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-xs">Align</Label>
                    <Select
                      value={block.props.align || "center"}
                      onValueChange={(v) => updateBlock(block.id, { props: { ...block.props, align: v } })}
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="left">Left</SelectItem>
                        <SelectItem value="center">Center</SelectItem>
                        <SelectItem value="right">Right</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}
            {block.type === "button" && (
              <div className="grid gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <Label className="text-xs">Button Text</Label>
                    <Input
                      value={block.content}
                      onChange={(e) => updateBlock(block.id, { content: e.target.value })}
                      className="text-xs"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-xs">URL</Label>
                    <Input
                      value={block.props.href || ""}
                      onChange={(e) => updateBlock(block.id, { props: { ...block.props, href: e.target.value } })}
                      className="text-xs"
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="grid gap-1">
                    <Label className="text-xs">BG Color</Label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={block.props.bgColor || "#3b82f6"}
                        onChange={(e) => updateBlock(block.id, { props: { ...block.props, bgColor: e.target.value } })}
                        className="size-7 cursor-pointer rounded border"
                      />
                      <Input
                        value={block.props.bgColor || "#3b82f6"}
                        onChange={(e) => updateBlock(block.id, { props: { ...block.props, bgColor: e.target.value } })}
                        className="text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-xs">Text Color</Label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={block.props.textColor || "#ffffff"}
                        onChange={(e) =>
                          updateBlock(block.id, { props: { ...block.props, textColor: e.target.value } })
                        }
                        className="size-7 cursor-pointer rounded border"
                      />
                      <Input
                        value={block.props.textColor || "#ffffff"}
                        onChange={(e) =>
                          updateBlock(block.id, { props: { ...block.props, textColor: e.target.value } })
                        }
                        className="text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-xs">Align</Label>
                    <Select
                      value={block.props.align || "center"}
                      onValueChange={(v) => updateBlock(block.id, { props: { ...block.props, align: v } })}
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="left">Left</SelectItem>
                        <SelectItem value="center">Center</SelectItem>
                        <SelectItem value="right">Right</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}
            {block.type === "divider" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1">
                  <Label className="text-xs">Color</Label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={block.props.color || "#e5e7eb"}
                      onChange={(e) => updateBlock(block.id, { props: { ...block.props, color: e.target.value } })}
                      className="size-7 cursor-pointer rounded border"
                    />
                    <Input
                      value={block.props.color || "#e5e7eb"}
                      onChange={(e) => updateBlock(block.id, { props: { ...block.props, color: e.target.value } })}
                      className="text-xs"
                    />
                  </div>
                </div>
                <div className="grid gap-1">
                  <Label className="text-xs">Thickness (px)</Label>
                  <Input
                    type="number"
                    value={block.props.thickness || "1"}
                    onChange={(e) => updateBlock(block.id, { props: { ...block.props, thickness: e.target.value } })}
                    className="text-xs"
                  />
                </div>
              </div>
            )}
            {block.type === "html" && (
              <Textarea
                className="min-h-[100px] font-mono text-xs"
                value={block.content}
                onChange={(e) => updateBlock(block.id, { content: e.target.value })}
                placeholder="<div>Your raw HTML...</div>"
              />
            )}
            {block.type === "columns" && (
              <ColumnsBlockEditor
                content={block.content}
                mergeFields={mergeFields}
                onChange={(content) => updateBlock(block.id, { content })}
              />
            )}
          </div>
        </div>
        )
      })}

      {!blocks.some((block) => block.type === "text") && (
        <div className="flex flex-wrap items-center gap-2 border-t px-6 py-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm">
                <Plus className="size-3.5" />
                Insert
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => addBlock("text")}>
                <Type className="size-3.5" />
                Text
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => addBlock("image")}>
                <ImageIcon className="size-3.5" />
                Image
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => addBlock("button")}>
                <RectangleHorizontal className="size-3.5" />
                Button
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => addBlock("divider")}>
                <SeparatorHorizontal className="size-3.5" />
                Divider
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => addBlock("html")}>
                <Code className="size-3.5" />
                HTML
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => addBlock("columns")}>
                <Columns2 className="size-3.5" />
                Columns
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {footer}
        </div>
      )}
      </div>
    </div>
  )
}

function CampaignAttachments({
  attachments,
  setAttachments,
}: {
  attachments: EditorBlock[]
  setAttachments: (attachments: EditorBlock[]) => void
}) {
  async function addFile(file: File) {
    if (attachments.length >= MAX_CAMPAIGN_ATTACHMENTS) {
      toast.error(`You can attach up to ${MAX_CAMPAIGN_ATTACHMENTS} files`)
      return
    }
    if (file.size === 0) {
      toast.error("That file is empty")
      return
    }
    if (file.size > ATTACHMENT_MAX_BYTES) {
      toast.error(`Attachments must be ${formatFileSize(ATTACHMENT_MAX_BYTES)} or smaller`)
      return
    }
    try {
      const content = await readFileAsDataUrl(file)
      setAttachments([
        ...attachments,
        {
          id: generateId(),
          type: "attachment",
          content,
          props: {
            filename: file.name,
            mimeType: file.type || "application/octet-stream",
            size: String(file.size),
          },
        },
      ])
    } catch {
      toast.error("Could not read that file")
    }
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <FilePickerButton
        id="campaign-attachment-add"
        accept="*/*"
        label="Attach file"
        iconOnly
        icon={Paperclip}
        onFile={(file) => void addFile(file)}
      />
      {attachments.map((item) => (
        <span
          key={item.id}
          className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border bg-muted/40 py-0.5 pl-2 pr-0.5 text-xs"
          title={item.props.filename || "Untitled file"}
        >
          <Paperclip className="size-3 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{item.props.filename || "Untitled file"}</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                aria-label={`Remove ${item.props.filename || "attachment"}`}
                onClick={() => setAttachments(attachments.filter((current) => current.id !== item.id))}
              >
                <X className="size-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Remove {item.props.filename || "attachment"}</TooltipContent>
          </Tooltip>
        </span>
      ))}
    </div>
  )
}

export function CampaignCompose({ campaignId }: { campaignId: number | null }) {
  const router = useRouter()
  const loadComposeData = useCallback(async () => {
    const [senders, lists, newsletter, templates] = await Promise.all([
      db.senders.toArray(),
      db.emailLists.toArray(),
      campaignId != null ? db.newsletters.get(campaignId) : Promise.resolve(undefined),
      campaignId == null ? db.templates.orderBy("createdAt").reverse().toArray() : Promise.resolve([]),
    ])
    return { senders, lists, newsletter: newsletter ?? null, templates }
  }, [campaignId])

  const { data, error, loading } = useDbQuery(loadComposeData, {
    senders: [] as Sender[],
    lists: [] as EmailList[],
    newsletter: null as Newsletter | null,
    templates: [] as Template[],
  })

  useEffect(() => {
    if (error) toast.error(`Could not load campaign: ${error}`)
  }, [error])

  useEffect(() => {
    if (!loading && campaignId != null && !data.newsletter) {
      toast.error("Campaign not found")
      router.replace("/campaigns")
    }
  }, [loading, campaignId, data.newsletter, router])

  if (loading || (campaignId != null && !data.newsletter)) {
    return <p className="text-sm text-muted-foreground">Loading message…</p>
  }

  return (
    <CampaignComposeForm
      key={campaignId ?? "new"}
      campaignId={campaignId}
      newsletter={data.newsletter}
      senders={data.senders}
      lists={data.lists}
      templates={data.templates}
    />
  )
}

function pointAtMissingCampaignField() {
  document.getElementById("nl-subject")?.focus()
  toast.error("Add a subject")
}

function CampaignComposeForm({
  campaignId,
  newsletter,
  senders,
  lists,
  templates: initialTemplates,
}: {
  campaignId: number | null
  newsletter: Newsletter | null
  senders: Sender[]
  lists: EmailList[]
  templates: Template[]
}) {
  const router = useRouter()
  const { sending, startSend, abortSend, activeNewsletterId } = useSending()
  const initialBlocks = blocksFromNewsletter(newsletter)
  const initialName = newsletter?.name ?? ""
  const initialSubject = newsletter?.subject ?? ""
  const initialPreheader = newsletter?.preheader ?? ""
  const initialSenderId = newsletter?.senderId ?? senders[0]?.id ?? null
  const initialListIds = newsletter?.listIds ?? []
  const initialUtmEnabled = newsletter?.utmEnabled ?? false
  const initialDraft: CampaignDraftFields = {
    name: initialName,
    subject: initialSubject,
    preheader: initialPreheader,
    senderId: initialSenderId,
    listIds: initialListIds,
    utmEnabled: initialUtmEnabled,
    htmlContent: JSON.stringify(initialBlocks),
  }
  const initialBaseline = campaignDraftSnapshot(initialDraft)

  const [editing, setEditing] = useState<Newsletter | null>(newsletter)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [name, setName] = useState(initialName)
  const [subject, setSubject] = useState(initialSubject)
  const [preheader, setPreheader] = useState(initialPreheader)
  const [senderId, setSenderId] = useState<number | null>(initialSenderId)
  const [selectedListIds, setSelectedListIds] = useState<number[]>(initialListIds)
  const [utmEnabled, setUtmEnabled] = useState(initialUtmEnabled)
  const [templates, setTemplates] = useState<Template[]>(initialTemplates)
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false)
  const [blocks, setBlocks] = useState<EditorBlock[]>(initialBlocks)
  const [previewHtml, setPreviewHtml] = useState("")
  const [previewSubject, setPreviewSubject] = useState("")
  const [previewPreheader, setPreviewPreheader] = useState("")
  const [previewContacts, setPreviewContacts] = useState<Contact[]>([])
  const [previewContactEmail, setPreviewContactEmail] = useState("")
  const [saveStatus, setSaveStatus] = useState<"clean" | "dirty" | "saving" | "saved">("clean")
  const [baseline, setBaseline] = useState(initialBaseline)
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [sendConfirmOpen, setSendConfirmOpen] = useState(false)
  const [sendConfirmFlags, setSendConfirmFlags] = useState<SendConfirmFlags | null>(null)
  const [listCounts, setListCounts] = useState<Record<number, number>>({})
  const [recipientCount, setRecipientCount] = useState(0)
  const previewRef = useRef<HTMLIFrameElement>(null)
  const baselineRef = useRef(initialBaseline)
  const editingIdRef = useRef<number | null>(newsletter?.id ?? null)
  const persistLockRef = useRef(Promise.resolve())
  const leaveResolveRef = useRef<((value: boolean) => void) | null>(null)
  const persistDraftRef = useRef<(options?: { silent?: boolean }) => Promise<boolean>>(async () => false)
  const draftRef = useRef({
    active: newsletter == null || newsletter.status === "draft",
    persistInFlight: false,
    editingId: newsletter?.id ?? null,
    baseline: initialBaseline,
    ...initialDraft,
  })
  const readOnly = editing != null && editing.status !== "draft"

  useEffect(() => {
    const id = editing?.id ?? campaignId
    if (id == null) return
    const subscription = liveQuery(() => db.newsletters.get(id)).subscribe({
      next: (row) => {
        if (!row) return
        setEditing(row)
        editingIdRef.current = row.id ?? id
      },
    })
    return () => subscription.unsubscribe()
  }, [editing?.id, campaignId])

  useEffect(() => {
    let cancelled = false
    void Promise.all(
      lists.map(async (list) => {
        if (list.id == null) return [0, 0] as const
        const count = await db.contacts
          .where("listId")
          .equals(list.id)
          .filter((contact) => !contact.unsubscribed)
          .count()
        return [list.id, count] as const
      }),
    ).then((entries) => {
      if (!cancelled) setListCounts(Object.fromEntries(entries.filter(([id]) => id > 0)))
    })
    return () => {
      cancelled = true
    }
  }, [lists])

  useEffect(() => {
    if (selectedListIds.length === 0) return
    let cancelled = false
    void resolveCampaignRecipients(selectedListIds).then((contacts) => {
      if (!cancelled) setRecipientCount(contacts.length)
    })
    return () => {
      cancelled = true
    }
  }, [selectedListIds])

  const visibleRecipientCount = selectedListIds.length === 0 ? 0 : recipientCount

  const mergeFields = (() => {
    const base = ["email", "firstName", "lastName"]
    const custom = new Set<string>()
    for (const lid of selectedListIds) {
      const list = lists.find((l) => l.id === lid)
      if (list) list.customFields.forEach((f) => custom.add(f.name))
    }
    return [...base, ...Array.from(custom)]
  })()

  function currentDraft(nextBlocks = blocks): CampaignDraftFields {
    return {
      name: subject.trim() || name.trim(),
      subject,
      preheader,
      senderId,
      listIds: selectedListIds,
      utmEnabled,
      htmlContent: JSON.stringify(nextBlocks),
    }
  }

  async function persistDraft(options?: { silent?: boolean }): Promise<boolean> {
    const previous = persistLockRef.current
    let release = () => {}
    persistLockRef.current = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous

    try {
      const draft: CampaignDraftFields = {
        name: draftRef.current.name,
        subject: draftRef.current.subject,
        preheader: draftRef.current.preheader,
        senderId: draftRef.current.senderId,
        listIds: draftRef.current.listIds,
        utmEnabled: draftRef.current.utmEnabled,
        htmlContent: draftRef.current.htmlContent,
      }
      if (!canPersistCampaignDraft(draft)) {
        if (!options?.silent) pointAtMissingCampaignField()
        return false
      }
      if (!isCampaignDraftDirty(draft, baselineRef.current)) {
        return true
      }

      const wasNew = editingIdRef.current == null
      draftRef.current.persistInFlight = true
      setSaveStatus("saving")
      const id = await saveCampaignDraft({
        id: editingIdRef.current ?? undefined,
        ...draft,
      })
      editingIdRef.current = id
      if (wasNew) {
        setEditing({
          id,
          name: draft.name,
          subject: draft.subject,
          preheader: draft.preheader,
          htmlContent: draft.htmlContent,
          senderId: draft.senderId,
          listIds: draft.listIds,
          utmEnabled: draft.utmEnabled,
          status: "draft",
          sentAt: null,
          createdAt: new Date(),
        })
        router.replace(campaignPhasePath(id, "compose"))
      }
      const snapshot = campaignDraftSnapshot(draft)
      baselineRef.current = snapshot
      setBaseline(snapshot)
      draftRef.current = { ...draftRef.current, editingId: id, baseline: snapshot }
      setSaveStatus("saved")
      if (!options?.silent) toast.success(wasNew ? "Campaign created" : "Campaign updated")
      return true
    } catch {
      setSaveStatus("dirty")
      if (!options?.silent) toast.error("Could not save campaign")
      return false
    } finally {
      draftRef.current.persistInFlight = false
      release()
    }
  }

  useEffect(() => {
    draftRef.current = {
      active: !readOnly,
      persistInFlight: draftRef.current.persistInFlight,
      editingId: editingIdRef.current,
      baseline: baselineRef.current,
      ...currentDraft(),
    }
    persistDraftRef.current = persistDraft
  })

  // Closing the window is a last chance to keep the draft: save it silently before the window
  // goes away, instead of asking, because the editor already autosaves while you type.
  useEffect(() => {
    if (readOnly) return
    return registerCloseFlush(async () => {
      const draft = draftRef.current
      if (!draft.active || draft.persistInFlight) return
      if (!canPersistCampaignDraft(draft) || !isCampaignDraftDirty(draft, draft.baseline)) return
      await persistDraftRef.current({ silent: true })
    })
  }, [readOnly])

  useCampaignLeaveGuard(async () => {
    if (readOnly) return true
    const draft = currentDraft()
    const action = campaignLeaveAction(isCampaignDraftDirty(draft, baselineRef.current), canPersistCampaignDraft(draft))
    if (action === "confirm") {
      return new Promise<boolean>((resolve) => {
        leaveResolveRef.current = resolve
        setLeaveConfirmOpen(true)
      })
    }
    return true
  })

  useEffect(() => {
    if (readOnly) return
    const draft: CampaignDraftFields = {
      name,
      subject,
      preheader,
      senderId,
      listIds: selectedListIds,
      utmEnabled,
      htmlContent: JSON.stringify(blocks),
    }
    if (!isCampaignDraftDirty(draft, baseline)) return
    if (!canPersistCampaignDraft(draft)) return
    const timer = window.setTimeout(() => {
      void persistDraftRef.current({ silent: true })
    }, 700)
    return () => window.clearTimeout(timer)
  }, [readOnly, name, subject, preheader, senderId, selectedListIds, utmEnabled, blocks, baseline])

  useEffect(() => {
    return () => {
      const draft = draftRef.current
      if (!draft.active || draft.persistInFlight) return
      if (!canPersistCampaignDraft(draft) || !isCampaignDraftDirty(draft, draft.baseline)) return
      void saveCampaignDraft({
        id: draft.editingId ?? undefined,
        name: draft.name,
        subject: draft.subject,
        preheader: draft.preheader,
        htmlContent: draft.htmlContent,
        senderId: draft.senderId,
        listIds: draft.listIds,
        utmEnabled: draft.utmEnabled,
      })
    }
  }, [])

  useEffect(() => {
    if (readOnly) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      const draft = draftRef.current
      if (!isCampaignDraftDirty(draft, draft.baseline)) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [readOnly, name, subject, preheader, senderId, selectedListIds, utmEnabled, blocks])

  async function handleReviewAndSend() {
    const ok = await persistDraft()
    if (!ok || editingIdRef.current == null) return

    const sender = senders.find((item) => item.id === senderId)
    const flags: SendConfirmFlags = {
      senderReady: senderId != null,
      smtpReady: Boolean(sender?.smtpConfigId),
      listsReady: selectedListIds.length > 0,
      hasRecipients: visibleRecipientCount > 0,
      subjectReady: subject.trim().length > 0,
      subject,
      recipientCount: visibleRecipientCount,
      listCount: selectedListIds.length,
      subjectLong: subject.length > 78,
    }

    if (!isSendReady(flags)) {
      if (!flags.subjectReady) {
        pointAtMissingCampaignField()
      } else if (!flags.senderReady) {
        document.getElementById("nl-from")?.focus()
        toast.error("Choose a sender")
      } else if (!flags.smtpReady) {
        toast.error("Connect a server for this sender")
      } else if (!flags.listsReady || !flags.hasRecipients) {
        toast.error("Choose lists with contacts")
      }
      setSendConfirmFlags(flags)
      setSendConfirmOpen(true)
      return
    }

    setSendConfirmFlags(flags)
    setSendConfirmOpen(true)
  }

  function handleConfirmSend() {
    const id = editingIdRef.current
    if (id == null) return
    setSendConfirmOpen(false)
    void startSend(id)
  }

  function resolveLeave(shouldLeave: boolean) {
    leaveResolveRef.current?.(shouldLeave)
    leaveResolveRef.current = null
    setLeaveConfirmOpen(false)
  }

  function previewInput(contact: Contact | undefined) {
    const sender = senders.find((s) => s.id === senderId)
    return {
      blocks,
      signature: sender?.signature || "",
      unsubscribeEmail: sender?.unsubscribeEmail || sender?.email || "unsubscribe@example.com",
      contact,
      preheader,
      postalAddress: sender?.postalAddress ?? "",
      utmEnabled,
      campaignName: name,
    }
  }

  function blocksFromTemplate(template: Template): EditorBlock[] {
    try {
      const parsed = JSON.parse(template.htmlContent) as EditorBlock[]
      if (!Array.isArray(parsed) || parsed.length === 0) return [createBlock("text")]
      return normalizeBlocks(blocksForTemplate(parsed))
    } catch {
      return [createBlock("text")]
    }
  }

  function applyTemplate(template: Template) {
    setSubject(template.subject)
    setPreheader(template.preheader ?? "")
    setBlocks(blocksFromTemplate(template))
    setName((current) => (current.trim() ? current : template.name))
    setTemplateDialogOpen(false)
    toast.success(`Started from "${template.name}"`)
  }

  async function handleSaveTemplate() {
    const templateName = name.trim() || subject.trim()
    if (!subject.trim() || !templateName) {
      pointAtMissingCampaignField()
      return
    }
    const template = {
      name: templateName,
      subject: subject.trim(),
      preheader,
      htmlContent: JSON.stringify(blocksForTemplate(blocks)),
      createdAt: new Date(),
    }
    const id = await db.templates.add(template)
    setTemplates((current) => [{ ...template, id: Number(id) }, ...current])
    toast.success("Saved as template")
  }

  async function handleDeleteTemplate(id: number) {
    await db.templates.delete(id)
    setTemplates((current) => current.filter((template) => template.id !== id))
    toast.success("Template deleted")
  }

  async function showPreview() {
    const contacts = selectedListIds.length > 0 ? await resolveCampaignRecipients(selectedListIds) : []
    const selected = contacts.find((contact) => contact.email === previewContactEmail) ?? contacts[0]
    setPreviewContacts(contacts)
    setPreviewContactEmail(selected?.email ?? "")
    setPreviewHtml(buildCampaignPreviewHtml(previewInput(selected)))
    setPreviewSubject(buildCampaignPreviewSubject(subject, selected))
    setPreviewPreheader(buildCampaignPreviewPreheader(preheader, selected))
    setPreviewOpen(true)
  }

  function updatePreviewContact(email: string) {
    const selected = previewContacts.find((contact) => contact.email === email)
    setPreviewContactEmail(email)
    setPreviewHtml(buildCampaignPreviewHtml(previewInput(selected)))
    setPreviewSubject(buildCampaignPreviewSubject(subject, selected))
    setPreviewPreheader(buildCampaignPreviewPreheader(preheader, selected))
  }

  function toggleListSelection(listId: number) {
    setSelectedListIds((prev) => (prev.includes(listId) ? prev.filter((id) => id !== listId) : [...prev, listId]))
  }

  const { content: contentBlocks, attachments: attachmentBlocks } = splitCampaignBlocks(blocks)
  const previewAttachments = listCampaignAttachments(blocks)

  const previewDialog = (
    <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
      <DialogContent className="max-h-[90vh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Email Preview</DialogTitle>
        </DialogHeader>
        {(previewSubject || previewPreheader) && (
          <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {previewSubject && (
              <p>
                <span className="text-muted-foreground">Subject: </span>
                {previewSubject}
              </p>
            )}
            {previewPreheader && (
              <p className={previewSubject ? "mt-1" : undefined}>
                <span className="text-muted-foreground">Preview: </span>
                {previewPreheader}
              </p>
            )}
          </div>
        )}
        {previewAttachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {previewAttachments.map((item, index) => (
              <Badge key={`${item.filename}-${index}`} variant="outline" className="gap-1 font-normal">
                <Paperclip className="size-3" />
                {item.filename}
                {item.sizeLabel ? ` · ${item.sizeLabel}` : ""}
                {item.inline ? " · inline" : ""}
              </Badge>
            ))}
          </div>
        )}
        {previewContacts.length > 0 && (
          <Select value={previewContactEmail} onValueChange={updatePreviewContact}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Preview as contact" />
            </SelectTrigger>
            <SelectContent>
              {previewContacts.slice(0, 50).map((contact) => (
                <SelectItem key={contact.email} value={contact.email}>
                  {contact.firstName || contact.lastName
                    ? `${contact.firstName} ${contact.lastName}`.trim() + ` <${contact.email}>`
                    : contact.email}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="overflow-auto rounded border bg-muted/30" style={{ height: "60vh" }}>
          <iframe
            ref={previewRef}
            srcDoc={previewHtml}
            className="size-full"
            title="Email preview"
            sandbox="allow-same-origin"
          />
        </div>
      </DialogContent>
    </Dialog>
  )

  async function resetCampaignToDraft() {
    const id = editing?.id ?? campaignId
    if (id == null) return
    try {
      await db.sendLogs.where("newsletterId").equals(id).delete()
      await db.newsletters.update(id, { status: "draft", sentAt: null })
      setEditing((current) => (current ? { ...current, status: "draft", sentAt: null } : current))
      toast.success("Moved back to drafts")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reset this campaign")
    }
  }

  const isDirty = isCampaignDraftDirty(currentDraft(), baseline)
  const saveStatusLabel =
    saveStatus === "saving" ? "Saving…" : isDirty ? "Unsaved changes" : saveStatus === "saved" ? "Saved" : null

  return (
    <Page className="w-full">
      {readOnly && (
        <div className="inline-hint justify-between gap-3 text-foreground">
          <p className="text-sm text-muted-foreground">
            {editing?.status === "sending"
              ? "Sending is in progress. This message stays read-only until it finishes or you stop it."
              : "This message was already sent. Move it back to drafts to edit it."}
          </p>
          {editing?.status !== "sending" && (
            <Button type="button" size="sm" variant="outline" onClick={() => void resetCampaignToDraft()}>
              Edit again
            </Button>
          )}
        </div>
      )}

      <div className="compact-card overflow-hidden">
        <div className={cn(readOnly && "pointer-events-none opacity-80")}>
          <div className="mail-field sm:items-center">
            <span className="mail-field-label inline-flex items-center gap-2 pt-0">
              To
              {selectedListIds.length > 0 && (
                <Badge
                  variant="secondary"
                  className={cn(
                    "h-5 min-w-5 justify-center px-1.5 tabular-nums",
                    visibleRecipientCount === 0 && "text-amber-700 dark:text-amber-400",
                  )}
                  aria-label={`${visibleRecipientCount} ${visibleRecipientCount === 1 ? "contact" : "contacts"}`}
                >
                  {visibleRecipientCount}
                </Badge>
              )}
            </span>
            <ComposeToField
              lists={lists}
              selectedListIds={selectedListIds}
              onToggle={toggleListSelection}
              listCounts={listCounts}
            />
          </div>
          <div className="mail-field sm:items-center">
            <label htmlFor="nl-from" className="mail-field-label pt-0">
              From
            </label>
            {senders.length === 0 ? (
              <Link
                href="/senders"
                id="nl-from"
                className="inline-flex h-8 items-center text-sm text-muted-foreground underline-offset-4 hover:underline"
              >
                Create a sender…
              </Link>
            ) : (
              <Select
                value={senderId ? String(senderId) : ""}
                onValueChange={(v) => setSenderId(parseInt(v))}
                disabled={readOnly}
              >
                <SelectTrigger id="nl-from" className="h-8 w-full border-0 px-0 shadow-none focus-visible:ring-0">
                  <SelectValue placeholder="Choose a sender" />
                </SelectTrigger>
                <SelectContent>
                  {senders.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.name} ({s.email})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="mail-field">
            <label htmlFor="nl-subject" className="mail-field-label">
              Subject
            </label>
            <Input
              id="nl-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              disabled={readOnly}
              className="h-8 border-0 px-0 shadow-none focus-visible:ring-0"
            />
          </div>

          <BlockEditor
            blocks={contentBlocks}
            setBlocks={(content) =>
              setBlocks((prev) => mergeCampaignBlocks(content, splitCampaignBlocks(prev).attachments))
            }
            mergeFields={mergeFields}
            footer={
              <CampaignAttachments
                attachments={attachmentBlocks}
                setAttachments={(attachments) =>
                  setBlocks((prev) => mergeCampaignBlocks(splitCampaignBlocks(prev).content, attachments))
                }
              />
            }
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t px-6 py-3">
          {sending && activeNewsletterId === (editing?.id ?? campaignId) ? (
            <Button type="button" variant="outline" onClick={() => abortSend()}>
              Stop send
            </Button>
          ) : !readOnly ? (
            <>
              <Button type="button" onClick={() => void handleReviewAndSend()} disabled={sending}>
                <Send className="size-4" />
                Send
              </Button>
              <Button type="button" variant="ghost" onClick={() => void persistDraft()}>
                Save draft
              </Button>
            </>
          ) : editing?.status === "sending" ? (
            <Button
              type="button"
              onClick={() => editing.id != null && void startSend(editing.id)}
              disabled={sending}
            >
              <Send className="size-4" />
              Resume send
            </Button>
          ) : editing?.status === "sent_with_errors" ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => editing.id != null && void startSend(editing.id, { retryFailedOnly: true })}
              disabled={sending}
            >
              <Send className="size-4" />
              Retry failed
            </Button>
          ) : null}
          {editing?.id != null && editing.status !== "draft" && (
            <Button type="button" variant="ghost" asChild>
              <Link href={campaignPhasePath(editing.id, "logs")}>
                <ScrollText className="size-4" />
                Delivery
              </Link>
            </Button>
          )}
          {saveStatusLabel && <span className="text-sm text-muted-foreground">{saveStatusLabel}</span>}
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="sm">
                  <SlidersHorizontal className="size-4" />
                  Options
                  {(preheader.trim() || utmEnabled) && (
                    <span className="size-1.5 rounded-full bg-primary" aria-hidden />
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="w-80 space-y-4 p-4"
                onOpenAutoFocus={(event) => {
                  event.preventDefault()
                  document.getElementById("nl-preheader")?.focus()
                }}
              >
                <div className={cn("space-y-4", readOnly && "pointer-events-none opacity-80")}>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1">
                      <Label htmlFor="nl-preheader" className="text-sm font-normal text-muted-foreground">
                        Preheader
                      </Label>
                      <FieldHint label="About the preheader">
                        Inbox preview text shown next to the subject. It stays hidden in the email body.
                      </FieldHint>
                    </div>
                    <Input
                      id="nl-preheader"
                      value={preheader}
                      onChange={(e) => setPreheader(e.target.value)}
                      placeholder="Inbox preview text"
                      className="h-9"
                    />
                  </div>
                  <div className="flex items-start gap-3">
                    <Switch id="nl-utm" checked={utmEnabled} onCheckedChange={setUtmEnabled} className="mt-0.5" />
                    <div className="flex min-w-0 items-center gap-1">
                      <Label htmlFor="nl-utm" className="font-normal">
                        Tag web links with a source
                      </Label>
                      <FieldHint label="About UTM parameters">
                        Appends utm_source=bismuth, utm_medium=email, and utm_campaign from the message name to
                        http and https links only. This does not track clicks.
                      </FieldHint>
                    </div>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
            {campaignId == null && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setTemplateDialogOpen(true)}>
                <LayoutTemplate className="size-4" />
                From template
              </Button>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="sm" onClick={() => void handleSaveTemplate()}>
                  <BookmarkPlus className="size-4" />
                  Save as template
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-64 text-left">
                Copies this content into a template and drops attachments. A template is not a sendable message.
              </TooltipContent>
            </Tooltip>
            <Button type="button" variant="ghost" size="sm" onClick={() => void showPreview()}>
              <Eye className="size-4" />
              Preview
            </Button>
          </div>
        </div>
      </div>

      {sendConfirmFlags && (
        <SendConfirmDialog
          open={sendConfirmOpen}
          onOpenChange={setSendConfirmOpen}
          flags={sendConfirmFlags}
          onConfirm={handleConfirmSend}
          confirming={sending}
        />
      )}

      {previewDialog}

      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Start from a template</DialogTitle>
          </DialogHeader>
          {templates.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <LayoutTemplate className="size-5" />
              </div>
              <p className="max-w-sm text-sm text-muted-foreground">
                No templates yet. Save a campaign as a template to reuse its subject, preheader, and blocks.
              </p>
            </div>
          ) : (
            <div className="grid gap-2">
              {templates.map((template) => (
                <div key={template.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{template.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{template.subject}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button size="sm" onClick={() => applyTemplate(template)}>
                      Use
                    </Button>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Delete template ${template.name}`}
                          onClick={() => template.id != null && void handleDeleteTemplate(template.id)}
                        >
                          <Trash2 className="size-4 text-destructive" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Delete template</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={leaveConfirmOpen}
        onOpenChange={(open) => {
          if (!open) resolveLeave(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              This message needs a subject before it can be saved. Going back now discards your changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => resolveLeave(false)}>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => resolveLeave(true)}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}

export { CampaignCompose as NewsletterSection }
