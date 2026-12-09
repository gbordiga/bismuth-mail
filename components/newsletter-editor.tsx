"use client"

import { useState, useEffect, useCallback, useRef, type ReactNode } from "react"
import { Link, useRouter } from "@/components/router-compat"
import { liveQuery } from "dexie"
import { useDbQuery } from "@/hooks/use-db-table"
import { db, type Newsletter, type Sender, type EmailList, type Contact, type Template, type SmtpConfig, type TemplateMode } from "@/lib/db"
import { useCampaignLeaveGuard } from "@/components/campaign-leave-context"
import { Page } from "@/components/page-layout"
import { SegmentEditorDialog } from "@/components/segment-editor"
import { SendConfirmDialog, type SendConfirmFlags } from "@/components/send-confirm-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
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
  MailCheck,
  AlertTriangle,
  Check,
  ChevronDown,
  Filter,
  SlidersHorizontal,
  Upload,
  Paperclip,
  Send,
  Trash2,
  X,
  LayoutTemplate,
  BookmarkPlus,
  CircleQuestionMark,
  ScrollText,
} from "lucide-react"
import { toast } from "sonner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Switch } from "@/components/ui/switch"

import { cn } from "@/lib/utils"
import {
  DEFAULT_HTML_TEMPLATE,
  HTML_TEMPLATE_PLACEHOLDERS,
  HTML_TEMPLATE_PLACEHOLDER_HELP,
  missingTemplatePlaceholders,
} from "@/lib/html-template"
import { isSendableContact } from "@/lib/contact-status"
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TOTAL_MAX_BASE64_BYTES,
  MAX_CAMPAIGN_ATTACHMENTS,
  attachmentProblems,
  formatFileSize,
  isBlockedAttachment,
  listDocumentAttachments,
  measureAttachmentBudget,
  parseDataUrl,
} from "@/lib/attachments"
import {
  createStoredAttachment,
  parseStoredContent,
  serializeStoredContent,
  storedContentFrom,
  templateContentFrom,
  type EmailDocument,
  type StoredAttachment,
  type StoredContent,
  withTypingSurface,
} from "@/lib/email-document"
import { BodyEditor, templateDocumentFromContent } from "@/components/email-editor-body"
import { buildCampaignPreviewHtml, buildCampaignPreviewPreheader, buildCampaignPreviewSubject, campaignDocumentWarnings } from "@/lib/preview"
import { resolveCampaignRecipients, saveCampaignDraft } from "@/lib/repositories/campaign-repository"
import { parseSegmentRow } from "@/lib/repositories/segment-repository"
import { segmentDefinitionProblem } from "@/lib/segments"
import { loadDeliveredSendLogs, startNewCampaignRun } from "@/lib/repositories/send-log-repository"
import { summarizeFrequencyCap, type FrequencyCapSummary } from "@/lib/frequency-cap"
import { sendTestEmail } from "@/lib/test-send"
import { ensureResendAccessToken } from "@/lib/resend-auth"
import { isValidEmail, normalizeEmail } from "@/lib/email"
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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"))
    reader.readAsDataURL(file)
  })
}

/**
 * A campaign's authored content as the composer holds it. The envelope is rebuilt from these
 * two fields on every save, so serialization stays deterministic and a dirty check can compare
 * strings.
 */
function contentFromNewsletter(newsletter: Newsletter | null): StoredContent {
  if (!newsletter || newsletter.templateMode === "html") {
    return storedContentFrom(withTypingSurface({ type: "doc", content: [] }))
  }
  const parsed = parseStoredContent(newsletter.contentJson)
  if (parsed) return storedContentFrom(withTypingSurface(parsed.document), parsed.attachments)
  // A row written before the document model has no readable content: it opens empty rather
  // than pretending an old block array is a document.
  return storedContentFrom(withTypingSurface({ type: "doc", content: [] }))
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
  segmentName,
  segmentCount,
  onOpenSegments,
}: {
  lists: EmailList[]
  selectedListIds: number[]
  onToggle: (id: number) => void
  listCounts: Record<number, number>
  segmentName: string | null
  segmentCount: number | null
  onOpenSegments: () => void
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
            {segmentName ? (
              <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-xs">
                <Filter className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{segmentName}</span>
              </span>
            ) : null}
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
        <div className="mt-1 border-t pt-1">
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setOpen(false)
              onOpenSegments()
            }}
          >
            <Filter className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{segmentName ? "Change segment" : "Narrow with a segment"}</span>
            {segmentCount != null ? (
              <Badge variant="secondary" className="h-5 min-w-5 justify-center px-1.5 tabular-nums">
                {segmentCount}
              </Badge>
            ) : null}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function HtmlTemplateEditor({
  value,
  onChange,
  mergeFields,
}: {
  value: string
  onChange: (value: string) => void
  mergeFields: string[]
}) {
  const missing = missingTemplatePlaceholders(value)
  const missingRequired = missing.filter((name) => name === "unsubscribe_url")

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-4">
      <div className="grid gap-2 py-3">
        <Label htmlFor="nl-template-html" className="text-xs">
          Paste a complete HTML document
        </Label>
        <Textarea
          id="nl-template-html"
          className="min-h-[320px] font-mono text-xs"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          spellCheck={false}
          placeholder="<!DOCTYPE html>…"
        />
      </div>

      <div className="grid gap-2 rounded-md border bg-muted/20 px-3 py-2.5">
        <p className="text-xs font-medium text-foreground">Placeholders</p>
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {HTML_TEMPLATE_PLACEHOLDERS.map((name) => (
            <li key={name} className="flex flex-wrap items-baseline gap-1.5">
              <code className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[11px]">{`{{${name}}}`}</code>
              <span>{HTML_TEMPLATE_PLACEHOLDER_HELP[name]}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Contact fields such as {mergeFields.slice(0, 3).map((field) => `{{${field}}}`).join(", ")} are replaced per
          recipient.
        </p>
        <p className="text-xs text-muted-foreground">
          This mode sends your document exactly as written: the sender signature and the mailing footer are not added,
          so include them here if you want them.
        </p>
        {missingRequired.length > 0 ? (
          <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              No {`{{unsubscribe_url}}`} in this document, so recipients get no way to leave the list. Add it before
              sending.
            </span>
          </p>
        ) : null}
      </div>
    </div>
  )
}

function CampaignAttachments({
  attachments,
  setAttachments,
}: {
  attachments: StoredAttachment[]
  setAttachments: (attachments: StoredAttachment[]) => void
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
    // Providers refuse to carry executables and scripts, and reject the whole message when one
    // is attached. Catching it here is cheaper than losing the campaign at send time.
    if (isBlockedAttachment(file.name)) {
      toast.error("Email providers block that file type. Host the file and link to it instead.")
      return
    }
    const addedBytes = attachments.reduce((total, item) => {
      const parsed = parseDataUrl(item.dataUrl)
      return total + (parsed ? parsed.base64.length : 0)
    }, 0)
    // The base64 text is what travels, so estimate it at 4/3 of the raw bytes.
    const estimated = Math.ceil((file.size * 4) / 3)
    if (addedBytes + estimated > ATTACHMENT_TOTAL_MAX_BASE64_BYTES) {
      toast.error(
        `Attachments would total about ${formatFileSize(addedBytes + estimated)}; the limit is ${formatFileSize(ATTACHMENT_TOTAL_MAX_BASE64_BYTES)}.`,
      )
      return
    }
    try {
      const dataUrl = await readFileAsDataUrl(file)
      setAttachments([
        ...attachments,
        createStoredAttachment({
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          dataUrl,
        }),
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
      {attachments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          None · up to {MAX_CAMPAIGN_ATTACHMENTS} files, {formatFileSize(ATTACHMENT_MAX_BYTES)} each
        </p>
      ) : null}
      {attachments.map((item) => (
        <span
          key={item.id}
          className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border bg-muted/40 py-0.5 pl-2 pr-0.5 text-xs"
          title={item.filename || "Untitled file"}
        >
          <Paperclip className="size-3 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{item.filename || "Untitled file"}</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                aria-label={`Remove ${item.filename || "attachment"}`}
                onClick={() => setAttachments(attachments.filter((current) => current.id !== item.id))}
              >
                <X className="size-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Remove {item.filename || "attachment"}</TooltipContent>
          </Tooltip>
        </span>
      ))}
    </div>
  )
}

export function CampaignCompose({ campaignId }: { campaignId: number | null }) {
  const router = useRouter()
  const loadComposeData = useCallback(async () => {
    const [senders, lists, newsletter, templates, configs] = await Promise.all([
      db.senders.toArray(),
      db.emailLists.toArray(),
      campaignId != null ? db.newsletters.get(campaignId) : Promise.resolve(undefined),
      campaignId == null ? db.templates.orderBy("createdAt").reverse().toArray() : Promise.resolve([]),
      db.smtpConfigs.toArray(),
    ])
    return { senders, lists, newsletter: newsletter ?? null, templates, configs }
  }, [campaignId])

  const { data, error, loading } = useDbQuery(loadComposeData, {
    senders: [] as Sender[],
    lists: [] as EmailList[],
    newsletter: null as Newsletter | null,
    templates: [] as Template[],
    configs: [] as SmtpConfig[],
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
      configs={data.configs}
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
  configs,
}: {
  campaignId: number | null
  newsletter: Newsletter | null
  senders: Sender[]
  lists: EmailList[]
  templates: Template[]
  configs: SmtpConfig[]
}) {
  const router = useRouter()
  const { sending, startSend, abortSend, activeNewsletterId } = useSending()
  const initialTemplateMode: TemplateMode = newsletter?.templateMode ?? "document"
  const initialContent = contentFromNewsletter(newsletter)
  const initialName = newsletter?.name ?? ""
  const initialSubject = newsletter?.subject ?? ""
  const initialPreheader = newsletter?.preheader ?? ""
  const initialSenderId = newsletter?.senderId ?? senders[0]?.id ?? null
  const initialListIds = newsletter?.listIds ?? []
  const initialSegmentId = newsletter?.segmentId ?? null
  const initialUtmEnabled = newsletter?.utmEnabled ?? false
  const initialDraft: CampaignDraftFields = {
    name: initialName,
    subject: initialSubject,
    preheader: initialPreheader,
    senderId: initialSenderId,
    listIds: initialListIds,
    segmentId: initialSegmentId,
    templateMode: initialTemplateMode,
    utmEnabled: initialUtmEnabled,
    // The baseline must match what `currentDraft` will produce, or opening a campaign would look
    // dirty and autosave over itself on mount.
    contentJson: serializeStoredContent(initialContent),
  }
  const initialBaseline = campaignDraftSnapshot(initialDraft)

  const [editing, setEditing] = useState<Newsletter | null>(newsletter)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [testSendOpen, setTestSendOpen] = useState(false)
  const [testSendAddress, setTestSendAddress] = useState("")
  const [testSendSending, setTestSendSending] = useState(false)
  const [name, setName] = useState(initialName)
  const [subject, setSubject] = useState(initialSubject)
  const [preheader, setPreheader] = useState(initialPreheader)
  const [senderId, setSenderId] = useState<number | null>(initialSenderId)
  const [selectedListIds, setSelectedListIds] = useState<number[]>(initialListIds)
  const [segmentId, setSegmentId] = useState<number | null>(initialSegmentId)
  const [segmentName, setSegmentName] = useState<string | null>(null)
  const [segmentProblem, setSegmentProblem] = useState<string | null>(null)
  const [segmentsOpen, setSegmentsOpen] = useState(false)
  const [templateMode, setTemplateMode] = useState<TemplateMode>(initialTemplateMode ?? "document")
  // In `html` mode `content` is not the message: the document in `templateHtml` is.
  const [templateHtml, setTemplateHtml] = useState(
    initialTemplateMode === "html" && newsletter ? newsletter.htmlContent : DEFAULT_HTML_TEMPLATE,
  )
  const [utmEnabled, setUtmEnabled] = useState(initialUtmEnabled)
  const [templates, setTemplates] = useState<Template[]>(initialTemplates)
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false)
  const [content, setContent] = useState<StoredContent>(initialContent)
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
  const [frequencyCap, setFrequencyCap] = useState<FrequencyCapSummary | null>(null)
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
          .filter((contact) => isSendableContact(contact))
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

  // The To count must be the audience the send will actually use, segment included, or the
  // number in the chip would disagree with the number of emails that leave.
  const audienceCampaignId = editingIdRef.current ?? campaignId
  useEffect(() => {
    let cancelled = false
    const run = editing?.run ?? 0
    void (selectedListIds.length === 0
      ? Promise.resolve(0)
      : resolveCampaignRecipients(selectedListIds, {
          segmentId,
          newsletterId: audienceCampaignId,
          run,
        }).then((contacts) => contacts.length)
    ).then((count) => {
      if (!cancelled) setRecipientCount(count)
    })
    return () => {
      cancelled = true
    }
  }, [selectedListIds, segmentId, audienceCampaignId, editing?.run])

  useEffect(() => {
    if (segmentId == null) return
    let cancelled = false
    void db.segments.get(segmentId).then((row) => {
      if (cancelled) return
      setSegmentName(row?.name ?? null)
      // A segment saved before this check existed can still hold an unfinished condition; the
      // composer reports it so the operator sees a blocked send instead of a quiet full list.
      setSegmentProblem(row ? segmentDefinitionProblem(parseSegmentRow(row)) : null)
    })
    return () => {
      cancelled = true
    }
  }, [segmentId])

  // Derived rather than cleared in an effect: with no segment attached there is nothing to name
  // and nothing that could block the send, whatever the last loaded segment said.
  const activeSegmentName = segmentId == null ? null : (segmentName ?? "Segment")
  const activeSegmentProblem = segmentId == null ? null : segmentProblem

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

  /**
   * The active authored payload. In `document` mode it is the serialized envelope; in `html`
   * mode it is the pasted document. One string either way, so the dirty check cannot miss a
   * change just because the mode decides which store the content goes to.
   */
  const draftContent = useCallback(
    (nextContent: StoredContent) => (templateMode === "html" ? templateHtml : serializeStoredContent(nextContent)),
    [templateMode, templateHtml],
  )

  function currentDraft(nextContent: StoredContent = content): CampaignDraftFields {
    return {
      name: subject.trim() || name.trim(),
      subject,
      preheader,
      senderId,
      listIds: selectedListIds,
      segmentId,
      templateMode,
      utmEnabled,
      contentJson: draftContent(nextContent),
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
        segmentId: draftRef.current.segmentId ?? null,
        templateMode: draftRef.current.templateMode ?? "document",
        utmEnabled: draftRef.current.utmEnabled,
        contentJson: draftRef.current.contentJson,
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
        // The two stores never hold the same thing: in `html` mode `contentJson` is the mode's
        // dirty-check string, not an envelope, so it is not written.
        contentJson: draft.templateMode === "html" ? "" : draft.contentJson,
        htmlContent: templateHtml,
      })
      editingIdRef.current = id
      if (wasNew) {
        setEditing({
          id,
          name: draft.name,
          subject: draft.subject,
          preheader: draft.preheader,
          htmlContent: draft.templateMode === "html" ? templateHtml : "",
          contentJson: draft.templateMode === "html" ? "" : draft.contentJson,
          senderId: draft.senderId,
          listIds: draft.listIds,
          segmentId: draft.segmentId ?? null,
          templateMode: draft.templateMode ?? "document",
          utmEnabled: draft.utmEnabled,
          status: "draft",
          run: 0,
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
      segmentId,
      templateMode,
      utmEnabled,
      contentJson: draftContent(content),
    }
    if (!isCampaignDraftDirty(draft, baseline)) return
    if (!canPersistCampaignDraft(draft)) return
    const timer = window.setTimeout(() => {
      void persistDraftRef.current({ silent: true })
    }, 700)
    return () => window.clearTimeout(timer)
  }, [readOnly, name, subject, preheader, senderId, selectedListIds, segmentId, templateMode, templateHtml, utmEnabled, content, baseline, draftContent])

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
        contentJson: draft.templateMode === "html" ? "" : draft.contentJson,
        htmlContent: draft.templateMode === "html" ? draft.contentJson : "",
        senderId: draft.senderId,
        listIds: draft.listIds,
        segmentId: draft.segmentId ?? null,
        templateMode: draft.templateMode ?? "document",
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
  }, [readOnly, name, subject, preheader, senderId, selectedListIds, segmentId, templateMode, templateHtml, utmEnabled, content])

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
      segmentReady: activeSegmentProblem == null,
    }

    if (!isSendReady(flags)) {
      if (!flags.subjectReady) {
        pointAtMissingCampaignField()
      } else if (!flags.senderReady) {
        document.getElementById("nl-from")?.focus()
        toast.error("Choose a sender")
      } else if (!flags.smtpReady) {
        toast.error("Connect a server for this sender")
      } else if (!flags.segmentReady) {
        toast.error(activeSegmentProblem ?? "The attached segment is incomplete")
      } else if (!flags.listsReady || !flags.hasRecipients) {
        toast.error("Choose lists with contacts")
      }
      setSendConfirmFlags(flags)
      setFrequencyCap(null)
      setSendConfirmOpen(true)
      return
    }

    // Providers reject oversized or unsupported attachments, and they do it per recipient.
    // Blocking here keeps a campaign from being half delivered before anyone notices. In `html`
    // mode the rendered document is the operator's and nothing travels with it.
    const budgetHtml = buildCampaignPreviewHtml(previewInput(undefined))
    const budgetContent = templateMode === "html" ? storedContentFrom({ type: "doc", content: [] }) : content
    const problems = attachmentProblems(measureAttachmentBudget(budgetContent, budgetHtml))
    if (problems.length > 0) {
      toast.error(problems.map((problem) => problem.message).join(" "))
      return
    }
    // An HTML template without the unsubscribe placeholder would mail people who then cannot
    // leave, so it is refused here instead of being discovered by a complaint.
    if (templateMode === "html" && missingTemplatePlaceholders(templateHtml).includes("unsubscribe_url")) {
      toast.error("Add {{unsubscribe_url}} to the template before sending")
      return
    }
    // A merge token split across two nodes can never be substituted, so the operator hears
    // about it before the audience does. It stays a warning: `{{` may be intentional prose.
    const splitTokens = templateMode === "document" ? campaignDocumentWarnings(content.document) : []
    if (splitTokens.length > 0) {
      toast.warning(splitTokens[0], { duration: 8000 })
    }

    setSendConfirmFlags(flags)
    setFrequencyCap(null)
    setSendConfirmOpen(true)
    // The frequency cap is computed from the audience the send will actually use, so the warning
    // names the same people the send loop will walk.
    if (selectedListIds.length > 0) {
      void (async () => {
        const [contacts, delivered] = await Promise.all([
          resolveCampaignRecipients(selectedListIds, {
            segmentId,
            newsletterId: editingIdRef.current,
            run: editing?.run ?? 0,
          }),
          loadDeliveredSendLogs(),
        ])
        setFrequencyCap(
          summarizeFrequencyCap(
            delivered,
            contacts.map((contact) => contact.email),
          ),
        )
      })()
    }
  }

  function handleConfirmSend(options: { holdBackFrequent: boolean }) {
    const id = editingIdRef.current
    if (id == null) return
    setSendConfirmOpen(false)
    void startSend(id, { holdBackFrequent: options.holdBackFrequent })
  }

  async function handleSendTest() {
    const to = normalizeEmail(testSendAddress)
    if (!isValidEmail(to)) {
      toast.error("Enter a valid email address for the test")
      return
    }
    const sender = senders.find((item) => item.id === senderId)
    const config = sender?.smtpConfigId ? configs.find((item) => item.id === sender.smtpConfigId) : null
    if (!sender || !config) {
      toast.error("Choose a sender with a delivery connection first")
      return
    }

    setTestSendSending(true)
    try {
      const token = await ensureResendAccessToken()
      const result = await sendTestEmail({
        config,
        token: token ?? config.password.trim(),
        from: { name: sender.name, email: sender.email },
        replyTo: sender.replyTo || sender.email,
        to,
        subject: subject.trim() || "Test",
        content,
        templateMode,
        templateHtml,
        signature: sender.signature,
        unsubscribeEmail: sender.unsubscribeEmail || sender.email,
        preheader,
        postalAddress: sender.postalAddress ?? "",
        utmEnabled,
        campaignName: name,
        contact: { email: to, firstName: "Test", lastName: "Recipient", customData: {} },
      })
      if (result.ok) {
        toast.success(`Test sent to ${to}`)
        setTestSendOpen(false)
      } else {
        toast.error(`Test failed: ${result.message}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send the test")
    } finally {
      setTestSendSending(false)
    }
  }

  function resolveLeave(shouldLeave: boolean) {
    leaveResolveRef.current?.(shouldLeave)
    leaveResolveRef.current = null
    setLeaveConfirmOpen(false)
  }

  function previewInput(contact: Contact | undefined) {
    const sender = senders.find((s) => s.id === senderId)
    return {
      content: templateMode === "html" ? storedContentFrom({ type: "doc", content: [] }) : content,
      signature: sender?.signature || "",
      unsubscribeEmail: sender?.unsubscribeEmail || sender?.email || "unsubscribe@example.com",
      contact,
      preheader,
      postalAddress: sender?.postalAddress ?? "",
      utmEnabled,
      campaignName: name,
      templateMode,
      templateHtml,
    }
  }

  function documentFromTemplate(template: Template): EmailDocument {
    const parsed = parseStoredContent(template.contentJson)
    if (!parsed) return withTypingSurface({ type: "doc", content: [] })
    return withTypingSurface(parsed.document)
  }

  function applyTemplate(template: Template) {
    setSubject(template.subject)
    setPreheader(template.preheader ?? "")
    setContent(storedContentFrom(documentFromTemplate(template)))
    // A template carries a document, so applying one must leave HTML mode or the document would
    // be saved but never rendered.
    setTemplateMode("document")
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
    // A template carries layout, not files: the attachment list is emptied by the constructor.
    const template = {
      name: templateName,
      subject: subject.trim(),
      preheader,
      htmlContent: "",
      contentJson: serializeStoredContent(templateContentFrom(content.document)),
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
    // Preview as someone the send will actually reach, segment included.
    const contacts =
      selectedListIds.length > 0
        ? await resolveCampaignRecipients(selectedListIds, {
            segmentId,
            newsletterId: editing?.id ?? campaignId,
            run: editing?.run ?? 0,
          })
        : []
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

  const previewAttachments = listDocumentAttachments(content)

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

  const testSendDialog = (
    <Dialog open={testSendOpen} onOpenChange={setTestSendOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send a test</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 py-2">
          <p className="text-sm text-muted-foreground">
            One copy goes to this address with the subject prefixed [TEST]. It is not recorded as a delivery.
          </p>
          <div className="grid gap-1.5">
            <Label htmlFor="nl-test-address">Send to</Label>
            <Input
              id="nl-test-address"
              type="email"
              value={testSendAddress}
              onChange={(event) => setTestSendAddress(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && testSendAddress.trim() && !testSendSending) {
                  event.preventDefault()
                  void handleSendTest()
                }
              }}
              placeholder="you@example.com"
              autoComplete="off"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setTestSendOpen(false)} disabled={testSendSending}>
            Cancel
          </Button>
          <Button onClick={() => void handleSendTest()} disabled={testSendSending || !testSendAddress.trim()}>
            {testSendSending ? "Sending…" : "Send test"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  async function resetCampaignToDraft() {
    const id = editing?.id ?? campaignId
    if (id == null) return
    try {
      // Start a new run instead of deleting the delivery log: the previous run's history is
      // the audit trail, and run selection keeps resume/retry scoped to the current send.
      const nextRun = await startNewCampaignRun(id)
      setEditing((current) => (current ? { ...current, status: "draft", sentAt: null, run: nextRun } : current))
      toast.success("Moved back to drafts. The previous delivery log is kept.")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reset this campaign")
    }
  }

  const isDirty = isCampaignDraftDirty(currentDraft(), baseline)
  const saveStatusLabel =
    saveStatus === "saving" ? "Saving…" : isDirty ? "Unsaved changes" : saveStatus === "saved" ? "Saved" : null

  return (
    <Page className="flex min-h-0 w-full flex-1 flex-col">
      <div className="compact-card flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className={cn("flex min-h-0 flex-1 flex-col", readOnly && "pointer-events-none opacity-80")}>
          <div className="mail-field shrink-0 sm:items-center">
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
              segmentName={activeSegmentName}
              segmentCount={segmentId == null ? null : visibleRecipientCount}
              onOpenSegments={() => setSegmentsOpen(true)}
            />
          </div>
          {activeSegmentProblem ? (
            <p className="flex items-start gap-1.5 px-1 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{activeSegmentProblem} The send is blocked until it is fixed.</span>
            </p>
          ) : null}
          <div className="mail-field shrink-0 sm:items-center">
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
          <div className="mail-field shrink-0">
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
          <div className="mail-field shrink-0 sm:items-center">
            <span className="mail-field-label" id="nl-attachments-label">
              Attachments
            </span>
            <div aria-labelledby="nl-attachments-label">
              {templateMode === "html" ? (
                <p className="text-sm text-muted-foreground">
                  Full HTML templates are sent exactly as written, so files are linked rather than attached.
                </p>
              ) : (
                <CampaignAttachments
                  attachments={content.attachments}
                  setAttachments={(attachments) => setContent((prev) => storedContentFrom(prev.document, attachments))}
                />
              )}
            </div>
          </div>

          {templateMode === "html" ? (
            <HtmlTemplateEditor
              value={templateHtml}
              onChange={setTemplateHtml}
              mergeFields={mergeFields}
            />
          ) : (
            <BodyEditor
              document={content.document}
              onChange={(document) => setContent((prev) => storedContentFrom(document, prev.attachments))}
              mergeFields={mergeFields}
              signature={senders.find((item) => item.id === senderId)?.signature}
              readOnly={readOnly}
            />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 border-t px-4 py-2">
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
          {saveStatusLabel && <span className="truncate text-sm text-muted-foreground">{saveStatusLabel}</span>}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => void showPreview()}>
              <Eye className="size-4" />
              Preview
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="sm" onClick={() => setTestSendOpen(true)}>
                  <MailCheck className="size-4" />
                  Send test
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-64 text-left">
                Sends one copy to an address you choose. A test is not logged as a delivery.
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-t px-3 py-1">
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
                  <div className="flex items-start gap-3">
                    <Switch
                      id="nl-html-mode"
                      checked={templateMode === "html"}
                      onCheckedChange={(on) => {
                        if (on === (templateMode === "html")) return
                        if (on) {
                          // Carry the body into the document so the operator starts from what they
                          // already wrote — but never overwrite HTML they already pasted.
                          if (!templateHtml.trim() || templateHtml === DEFAULT_HTML_TEMPLATE) {
                            setTemplateHtml(templateDocumentFromContent(content))
                          }
                          setTemplateMode("html")
                          return
                        }
                        setTemplateMode("document")
                      }}
                      className="mt-0.5"
                    />
                    <Label htmlFor="nl-html-mode" className="font-normal">
                      Full HTML document
                    </Label>
                  </div>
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
            {editing?.id != null && editing.status !== "draft" && (
              <Button type="button" variant="ghost" size="sm" asChild>
                <Link href={campaignPhasePath(editing.id, "logs")}>
                  <ScrollText className="size-4" />
                  Delivery
                </Link>
              </Button>
            )}
          </div>
        {readOnly && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-6 py-3">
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
      </div>

      {sendConfirmFlags && (
        <SendConfirmDialog
          open={sendConfirmOpen}
          onOpenChange={setSendConfirmOpen}
          flags={sendConfirmFlags}
          frequencyCap={frequencyCap}
          onConfirm={handleConfirmSend}
          confirming={sending}
        />
      )}

      {previewDialog}
      {testSendDialog}

      <SegmentEditorDialog
        open={segmentsOpen}
        onOpenChange={setSegmentsOpen}
        lists={lists}
        listIds={selectedListIds}
        newsletterId={editing?.id ?? campaignId}
        run={editing?.run ?? 0}
        selectedId={segmentId}
        onSelect={setSegmentId}
      />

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
                No templates yet. Save a campaign as a template to reuse its subject, preheader, and layout.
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
