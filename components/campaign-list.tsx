"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "@/components/router-compat"
import { Copy, MoreHorizontal, PenLine, ScrollText, Trash2 } from "lucide-react"
import { PageSearch } from "@/components/page-search"
import { CampaignStatusBadge } from "@/components/campaign-status-badge"
import { Page, PageEmpty, PageHeader, PageList, PageListHeader, PageRow } from "@/components/page-layout"
import { Button } from "@/components/ui/button"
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useDbQuery } from "@/hooks/use-db-table"
import { db, type EmailList, type Newsletter, type Segment, type Sender } from "@/lib/db"
import {
  campaignNewPath,
  campaignPhasePath,
  copyName,
  filterCampaigns,
} from "@/lib/operator"
import { toast } from "sonner"

function mailWhen(value: Date | string | null | undefined) {
  if (!value) return ""
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" })
}

function openMail(router: ReturnType<typeof useRouter>, nl: Newsletter) {
  if (nl.id == null) return
  router.push(campaignPhasePath(nl.id, "compose"))
}

function formatFrom(senders: Sender[], senderId: number | null) {
  if (senderId == null) return "No sender"
  const sender = senders.find((item) => item.id === senderId)
  if (!sender) return "Unknown sender"
  return sender.name.trim() || sender.email
}

function formatTo(lists: EmailList[], listIds: number[], segmentName?: string | null) {
  if (listIds.length === 0) return "No recipients"
  const names = listIds.map((id) => lists.find((list) => list.id === id)?.name?.trim() || "Removed list")
  const audience =
    names.length === 1 ? names[0] : names.length === 2 ? `${names[0]}, ${names[1]}` : `${names[0]} +${names.length - 1}`
  return segmentName ? `${audience} · ${segmentName}` : audience
}

export function CampaignList() {
  const router = useRouter()
  const [campaignQuery, setCampaignQuery] = useState("")
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)

  const loadMail = useCallback(async () => {
    const [newsletters, senders, lists, segments] = await Promise.all([
      db.newsletters.orderBy("createdAt").reverse().toArray(),
      db.senders.toArray(),
      db.emailLists.toArray(),
      db.segments.toArray(),
    ])
    return { newsletters, senders, lists, segments }
  }, [])

  const { data, reload, error } = useDbQuery(loadMail, {
    newsletters: [] as Newsletter[],
    senders: [] as Sender[],
    lists: [] as EmailList[],
    segments: [] as Segment[],
  })
  const { newsletters, senders, lists, segments } = data
  const visibleNewsletters = filterCampaigns(newsletters, campaignQuery)
  const segmentNameById = new Map(segments.map((segment) => [segment.id, segment.name]))

  function audienceLabel(nl: Newsletter) {
    return formatTo(
      lists,
      nl.listIds,
      nl.segmentId == null ? null : (segmentNameById.get(nl.segmentId) ?? "Removed segment"),
    )
  }

  useEffect(() => {
    if (error) toast.error(`Could not load mail: ${error}`)
  }, [error])

  async function confirmDelete() {
    if (!pendingDeleteId) return
    const id = pendingDeleteId
    setPendingDeleteId(null)
    await db.sendLogs.where("newsletterId").equals(id).delete()
    await db.newsletters.delete(id)
    toast.success("Message deleted")
    void reload()
  }

  async function handleDuplicate(nl: Newsletter) {
    const subject = nl.subject.trim() || "(no subject)"
    await db.newsletters.add({
      ...nl,
      id: undefined,
      name: copyName(subject),
      subject: copyName(subject),
      preheader: nl.preheader ?? "",
      utmEnabled: nl.utmEnabled ?? false,
      // A copy is a fresh campaign: it starts at run 0 and keeps the audience choice (lists and
      // segment) but never the source's delivery history.
      run: 0,
      status: "draft",
      sentAt: null,
      createdAt: new Date(),
    })
    toast.success("Copied to drafts")
    void reload()
  }

  return (
    <Page>
      <PageHeader
        title="Mail"
        actions={
          <Button onClick={() => router.push(campaignNewPath())}>
            <PenLine className="size-4" />
            Compose
          </Button>
        }
      />

      {newsletters.length === 0 ? (
        <PageEmpty
          title="No mail yet"
          description="Write a message, choose who receives it, and send it from here."
          action={
            <Button onClick={() => router.push(campaignNewPath())}>
              <PenLine className="size-4" />
              Compose
            </Button>
          }
        />
      ) : (
        <>
          {newsletters.length > 1 && (
            <PageSearch value={campaignQuery} onChange={setCampaignQuery} ariaLabel="Search mail" />
          )}
          {visibleNewsletters.length === 0 ? (
            <p className="inline-hint">No messages match that search.</p>
          ) : (
            <PageList>
              <PageListHeader hiddenOnMobile>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="w-[9.5rem] shrink-0">From</span>
                  <span className="w-[8.5rem] shrink-0">To</span>
                  <span className="min-w-0 flex-1">Subject</span>
                  <span className="w-[8.25rem] shrink-0">Status</span>
                  <span className="w-16 shrink-0 text-right">Date</span>
                </div>
                <span className="size-9 shrink-0" />
              </PageListHeader>
              {visibleNewsletters.map((nl) => {
                const subject = nl.subject.trim() || "(no subject)"
                const from = formatFrom(senders, nl.senderId)
                const to = audienceLabel(nl)
                const when = mailWhen(nl.sentAt ?? nl.createdAt)
                return (
                  <PageRow key={nl.id}>
                    <button
                      type="button"
                      className="list-row-button"
                      onClick={() => openMail(router, nl)}
                    >
                      <span className="flex min-w-0 flex-col gap-0.5 sm:hidden">
                        <span className="flex items-baseline gap-3">
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">{from}</span>
                          <CampaignStatusBadge status={nl.status} />
                          <time
                            className="shrink-0 text-xs text-muted-foreground"
                            dateTime={(nl.sentAt ?? nl.createdAt)?.toISOString?.() ?? undefined}
                          >
                            {when}
                          </time>
                        </span>
                        <span className="truncate text-sm text-muted-foreground">{to}</span>
                        <span className="truncate text-sm">{subject}</span>
                      </span>
                      <span className="hidden min-w-0 items-center gap-3 sm:flex">
                        <span className="w-[9.5rem] shrink-0 truncate text-sm font-medium">{from}</span>
                        <span className="w-[8.5rem] shrink-0 truncate text-sm text-muted-foreground">{to}</span>
                        <span className="min-w-0 flex-1 truncate text-sm">{subject}</span>
                        <span className="flex w-[8.25rem] shrink-0 items-center">
                          <CampaignStatusBadge status={nl.status} />
                        </span>
                        <time
                          className="w-16 shrink-0 text-right text-xs text-muted-foreground"
                          dateTime={(nl.sentAt ?? nl.createdAt)?.toISOString?.() ?? undefined}
                        >
                          {when}
                        </time>
                      </span>
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${subject}`}>
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {nl.status !== "draft" && nl.id != null && (
                          <DropdownMenuItem
                            onClick={() => router.push(campaignPhasePath(nl.id!, "logs"))}
                          >
                            <ScrollText className="size-4" />
                            Delivery
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => void handleDuplicate(nl)}>
                          <Copy className="size-4" />
                          Duplicate
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => setPendingDeleteId(nl.id!)}
                        >
                          <Trash2 className="size-4" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </PageRow>
                )
              })}
            </PageList>
          )}
        </>
      )}

      <AlertDialog open={pendingDeleteId !== null} onOpenChange={(open) => !open && setPendingDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this message?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the message and its delivery log. It cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void confirmDelete()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}
