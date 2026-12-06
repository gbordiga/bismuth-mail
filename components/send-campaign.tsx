"use client"

import { useEffect, useState } from "react"
import { Link, useRouter } from "@/components/router-compat"
import { Page } from "@/components/page-layout"
import {
  CheckCircle2,
  Clock,
  Eye,
  FileEdit,
  Loader2,
  Mail,
  Paperclip,
  RotateCcw,
  Send,
  XCircle,
  Zap,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { collectMailAttachments, listCampaignAttachments } from "@/lib/attachments"
import { db, type Contact, type EmailList, type Newsletter, type Sender, type SmtpConfig } from "@/lib/db"
import { isValidEmail } from "@/lib/email"
import { replaceMergeFields } from "@/lib/merge-fields"
import { campaignPhasePath, isSendReady } from "@/lib/operator"
import { SendConfirmDialog } from "@/components/send-confirm-dialog"
import {
  buildCampaignPreviewHtml,
  buildCampaignPreviewPreheader,
  buildCampaignPreviewSubject,
  renderCampaignHtml,
  buildUnsubscribeMailto,
  parseCampaignBlocks,
} from "@/lib/preview"
import { countCampaignRecipients, loadSendLogsByNewsletter, resolveCampaignRecipients } from "@/lib/repositories/campaign-repository"
import { summarizeSendLogs } from "@/lib/send-engine"
import { useSending } from "@/lib/sending-context"
import { toast } from "sonner"
import { desktopFetch } from "@/lib/desktop"

export function CampaignSend({ campaignId }: { campaignId: number }) {
  const router = useRouter()
  const [newsletter, setNewsletter] = useState<Newsletter | null>(null)
  const [senders, setSenders] = useState<Sender[]>([])
  const [smtpConfigs, setSmtpConfigs] = useState<SmtpConfig[]>([])
  const [lists, setLists] = useState<EmailList[]>([])
  const [sendLogs, setSendLogs] = useState<Awaited<ReturnType<typeof loadSendLogsByNewsletter>>>([])
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewHtml, setPreviewHtml] = useState("")
  const [previewContacts, setPreviewContacts] = useState<Contact[]>([])
  const [previewContactEmail, setPreviewContactEmail] = useState("")
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [recipientCount, setRecipientCount] = useState(0)
  const [testEmailOpen, setTestEmailOpen] = useState(false)
  const [testEmailAddress, setTestEmailAddress] = useState("")
  const [sendingTest, setSendingTest] = useState(false)
  const [previewSubject, setPreviewSubject] = useState("")
  const [previewPreheader, setPreviewPreheader] = useState("")
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)
  const [abortConfirmOpen, setAbortConfirmOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const { sending, phase, activeNewsletterId, sendProgress, sendSpeed, startSend, abortSend } = useSending()
  const isThisCampaignSending = sending && activeNewsletterId === campaignId

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      db.newsletters.get(campaignId),
      db.senders.toArray(),
      db.smtpConfigs.toArray(),
      db.emailLists.toArray(),
    ]).then(([campaign, nextSenders, nextSmtp, nextLists]) => {
      if (cancelled) return
      setNewsletter(campaign ?? null)
      setSenders(nextSenders)
      setSmtpConfigs(nextSmtp)
      setLists(nextLists)
      setLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [campaignId, sending])

  useEffect(() => {
    void loadSendLogsByNewsletter(campaignId).then(setSendLogs)
  }, [campaignId, sendProgress])

  const listKey = newsletter?.listIds.join(",") ?? ""

  useEffect(() => {
    if (!newsletter) return
    let cancelled = false
    void resolveCampaignRecipients(newsletter.listIds).then((contacts) => {
      if (cancelled) return
      setRecipientCount(contacts.length)
      setPreviewContacts(contacts)
      setPreviewContactEmail((current) => current || contacts[0]?.email || "")
    })
    return () => {
      cancelled = true
    }
  }, [newsletter, listKey])

  function renderPreview(contactEmail?: string) {
    if (!newsletter) return
    const sender = senders.find((item) => item.id === newsletter.senderId)
    const contact = previewContacts.find((item) => item.email === (contactEmail || previewContactEmail))
    setPreviewHtml(
      buildCampaignPreviewHtml({
        blocks: parseCampaignBlocks(newsletter.htmlContent),
        signature: sender?.signature || "",
        unsubscribeEmail: sender?.unsubscribeEmail || sender?.email || "unsubscribe@example.com",
        contact,
        preheader: newsletter.preheader ?? "",
        postalAddress: sender?.postalAddress ?? "",
        utmEnabled: newsletter.utmEnabled ?? false,
        campaignName: newsletter.name,
      }),
    )
    setPreviewSubject(buildCampaignPreviewSubject(newsletter.subject, contact))
    setPreviewPreheader(buildCampaignPreviewPreheader(newsletter.preheader ?? "", contact))
  }

  async function handleSendTest() {
    if (!newsletter || !testEmailAddress.trim()) return
    if (!isValidEmail(testEmailAddress)) {
      toast.error("Please enter a valid test email address")
      return
    }
    setSendingTest(true)

    const sender = senders.find((item) => item.id === newsletter.senderId)
    const smtpConfig = sender ? smtpConfigs.find((item) => item.id === sender.smtpConfigId) : null

    if (!sender || !smtpConfig) {
      toast.error("No sender or SMTP server found for this message")
      setSendingTest(false)
      return
    }

    const previewContact = previewContacts.find((item) => item.email === previewContactEmail)
    const mergeContact = previewContact
      ? { ...previewContact, email: testEmailAddress.trim() }
      : { email: testEmailAddress.trim(), firstName: "John", lastName: "Doe", customData: {} }
    const blocks = parseCampaignBlocks(newsletter.htmlContent)
    const unsubMailto = buildUnsubscribeMailto(sender.unsubscribeEmail || sender.email, testEmailAddress.trim())
    const html = renderCampaignHtml({
      blocks,
      signature: sender.signature,
      unsubscribeHref: unsubMailto,
      contact: mergeContact,
      preheader: newsletter.preheader ?? "",
      postalAddress: sender.postalAddress ?? "",
      utmEnabled: newsletter.utmEnabled ?? false,
      campaignName: newsletter.name,
      preview: false,
    })
    const attachments = collectMailAttachments(blocks)

    try {
      const res = await desktopFetch("/api/smtp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          smtp: {
            host: smtpConfig.host,
            port: smtpConfig.port,
            secure: smtpConfig.secure,
            auth: { user: smtpConfig.username, pass: smtpConfig.password },
          },
          from: { name: sender.name, email: sender.email },
          replyTo: sender.replyTo || sender.email,
          to: testEmailAddress.trim(),
          subject: `[TEST] ${replaceMergeFields(newsletter.subject, mergeContact)}`,
          html,
          headers: {
            "List-Unsubscribe": `<${unsubMailto}>`,
          },
          attachments,
        }),
      })

      const data = await res.json()
      if (data.success) {
        toast.success(`Test email sent to ${testEmailAddress.trim()}`)
        setTestEmailOpen(false)
      } else {
        toast.error(`Failed to send test email: ${data.message ?? data.error ?? "Unknown SMTP error"}`)
      }
    } catch (err) {
      toast.error(`Failed to send test email: ${String(err)}`)
    } finally {
      setSendingTest(false)
    }
  }

  async function prepareConfirm() {
    if (!newsletter) return
    setRecipientCount(await countCampaignRecipients(newsletter.listIds))
    setConfirmOpen(true)
  }

  async function handleResetToDraft() {
    if (!newsletter?.id) return
    try {
      await db.sendLogs.where("newsletterId").equals(newsletter.id).delete()
      await db.newsletters.update(newsletter.id, { status: "draft", sentAt: null })
      setNewsletter({ ...newsletter, status: "draft", sentAt: null })
      toast.success("Campaign reset to draft")
      setResetConfirmOpen(false)
      router.push(campaignPhasePath(newsletter.id, "compose"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not move this message back to drafts")
    }
  }

  if (!loaded) {
    return <p className="inline-hint">Loading message…</p>
  }

  if (!newsletter) {
    return (
      <Card className="compact-card">
        <CardContent className="empty-state">
          <div className="empty-state-icon">
            <FileEdit className="size-7" />
          </div>
          <p className="empty-state-title">Campaign not found</p>
          <p className="empty-state-description">This message is missing or was deleted.</p>
        </CardContent>
      </Card>
    )
  }

  const selectedAttachments = listCampaignAttachments(parseCampaignBlocks(newsletter.htmlContent))
  const sender = senders.find((item) => item.id === newsletter.senderId)
  const senderReady = Boolean(newsletter.senderId)
  const listsReady = newsletter.listIds.length > 0
  const hasRecipients = recipientCount > 0
  const subjectReady = Boolean(newsletter.subject.trim())
  const smtpReady = Boolean(sender?.smtpConfigId)
  const checklistReady = isSendReady({ senderReady, smtpReady, listsReady, hasRecipients, subjectReady })
  const remaining = Math.max(0, recipientCount - summarizeSendLogs(sendLogs).sent)
  const progressPct =
    sendProgress.total > 0 ? ((sendProgress.sent + sendProgress.failed) / sendProgress.total) * 100 : 0

  return (
    <Page className="w-full max-w-[600px]">
      <Card className="compact-card">
        <CardContent className="grid gap-5 p-5">
          {!subjectReady && (
            <Link href={campaignPhasePath(campaignId, "compose")} className="text-sm underline">
              Add a subject on the message
            </Link>
          )}
          <div className="grid gap-3 text-sm md:grid-cols-[120px_1fr]">
              <span className="text-muted-foreground">Sender</span>
              <span className="text-foreground">
                {sender?.name || "Not set"}
                {!senderReady && (
                  <>
                    {" — "}
                    <Link href={campaignPhasePath(campaignId, "compose")} className="underline">
                      set it on the message
                    </Link>
                  </>
                )}
              </span>

              {!smtpReady && (
                <>
                  <span className="text-muted-foreground">SMTP</span>
                  <span>
                    <Link href="/smtp" className="underline">
                      Connect a server
                    </Link>
                  </span>
                </>
              )}

              <span className="text-muted-foreground">To</span>
              <div className="flex flex-wrap gap-1">
                {newsletter.listIds.map((lid) => (
                  <Badge key={lid} variant="outline" className="text-xs">
                    {lists.find((item) => item.id === lid)?.name || "Unknown"}
                  </Badge>
                ))}
                {newsletter.listIds.length === 0 && (
                  <span className="text-muted-foreground">
                    No lists selected
                    {" — "}
                    <Link href={campaignPhasePath(campaignId, "compose")} className="underline">
                      choose them on the message
                    </Link>
                  </span>
                )}
              </div>

              <span className="text-muted-foreground">Recipients</span>
              <span className="text-foreground">
                {recipientCount}
                {!hasRecipients && (
                  <>
                    {" — "}
                    <Link href="/lists" className="underline">
                      add contacts
                    </Link>
                  </>
                )}
              </span>
          </div>

            <div className="grid gap-3">
              {newsletter.status === "draft" && (
                <Button className="w-full" onClick={() => void prepareConfirm()} disabled={sending || !checklistReady}>
                  <Send className="size-4" />
                  Send now
                </Button>
              )}
              {(newsletter.status === "sending" || newsletter.status === "sent" || newsletter.status === "sent_with_errors") &&
                !isThisCampaignSending &&
                remaining > 0 && (
                  <Button className="w-full" onClick={() => void startSend(campaignId)} disabled={sending || !checklistReady}>
                    <Send className="size-4" />
                    {newsletter.status === "sending" ? "Resume send" : "Send remaining"}
                  </Button>
                )}
              <div className="toolbar-actions">
                <Button variant="outline" size="sm" onClick={() => { renderPreview(); setPreviewOpen(true) }}>
                  <Eye className="size-4" />
                  Preview
                </Button>
                <Button variant="outline" size="sm" onClick={() => setTestEmailOpen(true)} disabled={!newsletter.senderId}>
                  <Mail className="size-4" />
                  Send test
                </Button>
                {newsletter.status === "sent_with_errors" && !isThisCampaignSending && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void startSend(campaignId, { retryFailedOnly: true })}
                    disabled={sending || !checklistReady}
                  >
                    <RotateCcw className="size-4" />
                    Retry failed
                  </Button>
                )}
                {newsletter.status !== "draft" && !isThisCampaignSending && (
                  <Button size="sm" variant="outline" onClick={() => setResetConfirmOpen(true)} disabled={sending}>
                    Edit again
                  </Button>
                )}
              </div>
            </div>
        </CardContent>
      </Card>

      {isThisCampaignSending && (
        <Card className="compact-card">
          <CardContent className="p-5">
            <div className="mb-3 flex items-center gap-3">
              <Loader2 className="size-5 animate-spin text-primary" />
              <span className="font-medium text-foreground">
                {phase === "preparing" && "Preparing…"}
                {phase === "checking-smtp" && "Verifying SMTP connection..."}
                {phase === "sending" && "Sending in progress..."}
                {phase === "finishing" && "Finishing up..."}
              </span>
              <Button variant="destructive" size="sm" className="ml-auto" onClick={() => setAbortConfirmOpen(true)}>
                Stop
              </Button>
            </div>
            {phase === "checking-smtp" && (
              <p className="mb-2 text-xs text-muted-foreground">Testing connection to your SMTP server before sending...</p>
            )}
            {(phase === "sending" || phase === "finishing") && (
              <>
                <p className="mb-2 text-xs text-muted-foreground">Keep this tab open. Closing it stops the send.</p>
                <Progress value={progressPct} className="mb-2" />
                <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
                  <span>Total: {sendProgress.total}</span>
                  <span className="flex items-center gap-1 text-success">
                    <CheckCircle2 className="size-3" />
                    Sent: {sendProgress.sent}
                  </span>
                  <span className="flex items-center gap-1 text-destructive">
                    <XCircle className="size-3" />
                    Failed: {sendProgress.failed}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="size-3" />
                    Remaining: {sendProgress.total - sendProgress.sent - sendProgress.failed}
                  </span>
                  {sendSpeed.perSecond > 0 && (
                    <>
                      <span className="flex items-center gap-1 text-primary">
                        <Zap className="size-3" />
                        {sendSpeed.perSecond.toFixed(1)} emails/s
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="size-3" />
                        ETA:{" "}
                        {sendSpeed.etaSeconds < 60
                          ? `${Math.ceil(sendSpeed.etaSeconds)}s`
                          : `${Math.floor(sendSpeed.etaSeconds / 60)}m ${Math.ceil(sendSpeed.etaSeconds % 60)}s`}
                      </span>
                    </>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {sending && activeNewsletterId !== campaignId && (
        <div className="accent-card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
            <span className="text-sm text-muted-foreground">
              Another message is going out ({sendProgress.sent}/{sendProgress.total})
            </span>
            {activeNewsletterId != null && (
              <Button asChild variant="outline" size="sm" className="sm:ml-auto">
                <Link href={campaignPhasePath(activeNewsletterId, "send")}>Open that message</Link>
              </Button>
            )}
          </div>
        </div>
      )}

      <SendConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        flags={{
          senderReady,
          smtpReady,
          listsReady,
          hasRecipients,
          subjectReady,
          subject: newsletter.subject,
          recipientCount,
          listCount: newsletter.listIds.length,
          subjectLong: newsletter.subject.length > 78,
        }}
        onConfirm={() => {
          setConfirmOpen(false)
          void startSend(campaignId)
        }}
      />

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-h-[90vh] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Email Preview</DialogTitle>
          </DialogHeader>
          {(previewSubject || previewPreheader) && (
            <div className="meta-panel">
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
          {selectedAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selectedAttachments.map((item, index) => (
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
            <div className="grid gap-2">
              <Label>Preview as contact</Label>
              <Select
                value={previewContactEmail}
                onValueChange={(value) => {
                  setPreviewContactEmail(value)
                  renderPreview(value)
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Sample contact" />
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
            </div>
          )}
          <div className="overflow-auto rounded border bg-muted/30" style={{ height: "60vh" }}>
            <iframe srcDoc={previewHtml} className="size-full" title="Email preview" sandbox="allow-same-origin" />
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={testEmailOpen} onOpenChange={setTestEmailOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail className="size-5" />
              Send Test Email
            </DialogTitle>
            <DialogDescription>
              Send a test copy of <strong>{newsletter.name}</strong> to any email address. Merge fields will be
              replaced with sample data.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="test-email-address">Recipient Email</Label>
            <Input
              id="test-email-address"
              type="email"
              placeholder="test@example.com"
              value={testEmailAddress}
              onChange={(e) => setTestEmailAddress(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && testEmailAddress.trim() && !sendingTest) {
                  void handleSendTest()
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTestEmailOpen(false)} disabled={sendingTest}>
              Cancel
            </Button>
            <Button onClick={() => void handleSendTest()} disabled={sendingTest || !testEmailAddress.trim()}>
              {sendingTest ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              {sendingTest ? "Sending..." : "Send Test"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={abortConfirmOpen} onOpenChange={setAbortConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop this send?</DialogTitle>
            <DialogDescription>
              Messages already sent stay sent. You can resume the rest later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAbortConfirmOpen(false)}>
              Keep sending
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setAbortConfirmOpen(false)
                abortSend()
              }}
            >
              Stop send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={resetConfirmOpen} onOpenChange={setResetConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move this message back to drafts?</DialogTitle>
            <DialogDescription>
              This clears the delivery log and puts the message back in drafts. Recipients can be emailed again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetConfirmOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={() => void handleResetToDraft()}>
              Move to drafts
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}

export { CampaignSend as SendCampaignSection }
