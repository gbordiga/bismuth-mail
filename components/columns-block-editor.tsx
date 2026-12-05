"use client"

import { type ReactNode } from "react"
import { ArrowDown, ArrowUp, ImageIcon, Plus, RectangleHorizontal, Trash2, Type, Upload, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { RichTextEditor } from "@/components/rich-text-editor"
import {
  parseColumnsContent,
  serializeColumnsContent,
  type ColumnChildBlock,
  type ColumnChildType,
  type ColumnsContent,
} from "@/lib/columns"
import { formatFileSize, IMAGE_MAX_BYTES, isAllowedImageMime, parseDataUrl } from "@/lib/attachments"

function childId(): string {
  return Math.random().toString(36).substring(2, 9)
}

function createChild(type: ColumnChildType): ColumnChildBlock {
  if (type === "text") return { id: childId(), type, content: "", props: {} }
  if (type === "image") {
    return { id: childId(), type, content: "", props: { alt: "", width: "100%", align: "center" } }
  }
  return {
    id: childId(),
    type,
    content: "Click Here",
    props: { href: "https://", bgColor: "#3b82f6", textColor: "#ffffff", align: "center" },
  }
}

function ColumnIconButton({
  label,
  disabled,
  destructive = false,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  destructive?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("size-7", destructive && "text-muted-foreground hover:text-destructive")}
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

const COLUMN_CHILD_ICONS = {
  text: Type,
  image: ImageIcon,
  button: RectangleHorizontal,
} as const

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"))
    reader.readAsDataURL(file)
  })
}

function ColumnChildEditor({
  child,
  mergeFields,
  onChange,
  onRemove,
  onMove,
  disableUp,
  disableDown,
}: {
  child: ColumnChildBlock
  mergeFields: string[]
  onChange: (next: ColumnChildBlock) => void
  onRemove: () => void
  onMove: (dir: -1 | 1) => void
  disableUp: boolean
  disableDown: boolean
}) {
  function setProp(key: string, value: string) {
    onChange({ ...child, props: { ...child.props, [key]: value } })
  }

  async function uploadImage(file: File) {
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
      onChange({
        ...child,
        content,
        props: { ...child.props, filename: file.name, mimeType: file.type, size: String(file.size) },
      })
    } catch {
      toast.error("Could not read that image")
    }
  }

  const TypeIcon = COLUMN_CHILD_ICONS[child.type]

  return (
    <div className="grid gap-2 rounded-md border bg-background p-2">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-medium capitalize text-muted-foreground">
          <TypeIcon className="size-3.5" aria-hidden />
          {child.type}
        </p>
        <div className="flex items-center">
          <ColumnIconButton label="Move up" disabled={disableUp} onClick={() => onMove(-1)}>
            <ArrowUp className="size-3.5" />
          </ColumnIconButton>
          <ColumnIconButton label="Move down" disabled={disableDown} onClick={() => onMove(1)}>
            <ArrowDown className="size-3.5" />
          </ColumnIconButton>
          <ColumnIconButton label="Remove from column" destructive onClick={onRemove}>
            <Trash2 className="size-3.5" />
          </ColumnIconButton>
        </div>
      </div>

      {child.type === "text" && (
        <div className="grid gap-2">
          <RichTextEditor
            value={child.content}
            onChange={(html) => onChange({ ...child, content: html })}
            minHeight="96px"
            maxHeight="220px"
          />
          {mergeFields.length > 0 && (
            <Select onValueChange={(field) => onChange({ ...child, content: `${child.content}{{${field}}}` })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Insert merge field" />
              </SelectTrigger>
              <SelectContent>
                {mergeFields.map((field) => (
                  <SelectItem key={field} value={field}>{`{{${field}}}`}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}

      {child.type === "image" && (
        <div className="grid gap-2">
          {parseDataUrl(child.content) ? (
            <div className="grid gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={child.content} alt={child.props.alt || "Column image"} className="max-h-32 rounded border object-contain" />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange({ ...child, content: "", props: { ...child.props, filename: "", mimeType: "", size: "0" } })}
              >
                <X className="mr-1 size-3.5" />
                Remove image
              </Button>
            </div>
          ) : (
            <Input
              value={child.content}
              onChange={(event) => onChange({ ...child, content: event.target.value })}
              placeholder="https://example.com/image.jpg"
              className="text-xs"
              aria-label="Image URL"
            />
          )}
          <label htmlFor={`column-image-${child.id}`} className="w-fit cursor-pointer">
            <Button variant="outline" size="sm" className="h-7" asChild>
              <span>
                <Upload className="size-3.5" />
                Upload image
              </span>
            </Button>
          </label>
          <input
            id={`column-image-${child.id}`}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            className="hidden"
            aria-label="Upload image"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) void uploadImage(file)
            }}
          />
          <Input
            value={child.props.alt || ""}
            onChange={(event) => setProp("alt", event.target.value)}
            placeholder="Alt text"
            className="text-xs"
            aria-label="Alt text"
          />
        </div>
      )}

      {child.type === "button" && (
        <div className="grid gap-2">
          <Input
            value={child.content}
            onChange={(event) => onChange({ ...child, content: event.target.value })}
            placeholder="Button text"
            className="text-xs"
            aria-label="Button text"
          />
          <Input
            value={child.props.href || ""}
            onChange={(event) => setProp("href", event.target.value)}
            placeholder="https://"
            className="text-xs"
            aria-label="Button URL"
          />
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label className="text-xs">Background</Label>
              <Input
                value={child.props.bgColor || "#3b82f6"}
                onChange={(event) => setProp("bgColor", event.target.value)}
                className="text-xs"
              />
            </div>
            <div className="grid gap-1">
              <Label className="text-xs">Text</Label>
              <Input
                value={child.props.textColor || "#ffffff"}
                onChange={(event) => setProp("textColor", event.target.value)}
                className="text-xs"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function ColumnPane({
  title,
  blocks,
  mergeFields,
  onChange,
}: {
  title: string
  blocks: ColumnChildBlock[]
  mergeFields: string[]
  onChange: (next: ColumnChildBlock[]) => void
}) {
  function updateAt(index: number, next: ColumnChildBlock) {
    onChange(blocks.map((child, childIndex) => (childIndex === index ? next : child)))
  }

  function move(index: number, dir: -1 | 1) {
    const target = index + dir
    if (target < 0 || target >= blocks.length) return
    const next = [...blocks]
    const current = next[index]
    next[index] = next[target]
    next[target] = current
    onChange(next)
  }

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium">{title}</p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs">
              <Plus className="size-3.5" />
              Add block
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onChange([...blocks, createChild("text")])}>
              <Type className="size-3.5" />
              Text
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onChange([...blocks, createChild("image")])}>
              <ImageIcon className="size-3.5" />
              Image
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onChange([...blocks, createChild("button")])}>
              <RectangleHorizontal className="size-3.5" />
              Button
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {blocks.length === 0 && (
        <p className="rounded-md border border-dashed px-2 py-4 text-center text-xs text-muted-foreground">
          Empty column
        </p>
      )}
      {blocks.map((child, index) => (
        <ColumnChildEditor
          key={child.id}
          child={child}
          mergeFields={mergeFields}
          onChange={(next) => updateAt(index, next)}
          onRemove={() => onChange(blocks.filter((_, childIndex) => childIndex !== index))}
          onMove={(dir) => move(index, dir)}
          disableUp={index === 0}
          disableDown={index === blocks.length - 1}
        />
      ))}
    </div>
  )
}

export function ColumnsBlockEditor({
  content,
  mergeFields,
  onChange,
}: {
  content: string
  mergeFields: string[]
  onChange: (content: string) => void
}) {
  const columns = parseColumnsContent(content)

  function update(next: ColumnsContent) {
    onChange(serializeColumnsContent(next))
  }

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">Two columns. Each column can hold text, an image, or a button.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <ColumnPane
          title="Left column"
          blocks={columns.left}
          mergeFields={mergeFields}
          onChange={(left) => update({ ...columns, left })}
        />
        <ColumnPane
          title="Right column"
          blocks={columns.right}
          mergeFields={mergeFields}
          onChange={(right) => update({ ...columns, right })}
        />
      </div>
    </div>
  )
}
