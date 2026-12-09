"use client"

import { useEffect, useState } from "react"
import { liveQuery } from "dexie"
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Eye,
  FileJson,
  Users,
  XCircle,
  Wrench,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PageSearch } from "@/components/page-search"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { downloadCsv, downloadJson } from "@/lib/csv"
import { db, type Newsletter, type SendLog } from "@/lib/db"
import { countCampaignRecipients, loadSendLogsByNewsletter } from "@/lib/repositories/campaign-repository"
import { inferDeliveryKind, type DeliveryKind } from "@/lib/delivery-channel"
import { filterSendLogs } from "@/lib/operator"
import { cn } from "@/lib/utils"
import { summarizeSendLogs } from "@/lib/send-engine"
import {
  listValidationIssues,
  sendLogErrorFilename,
  serializeSendLogError,
  serializeSendLogErrors,
} from "@/lib/send-error"
import { toast } from "sonner"

const LOG_PAGE_SIZE = 50

interface ErrorDiagnostic {
  category: string
  count: number
  suggestion: string
  severity: "warning" | "error"
}

function diagnoseErrors(logs: SendLog[], kind: DeliveryKind = "smtp"): ErrorDiagnostic[] {
  const failed = logs.filter((log) => log.status === "failed" && log.error)
  if (failed.length === 0) return []
  const isResend = kind === "resend"

  const categories: Record<string, { count: number; suggestion: string; severity: "warning" | "error" }> = {}

  for (const log of failed) {
    const err = (log.error || "").toLowerCase()

    if (/auth|535|534|login|credential/i.test(err)) {
      const key = "Authentication failed"
      categories[key] = categories[key] || {
        count: 0,
        suggestion:
          "Check your SMTP username and password. If using Gmail/Outlook, you need an App Password (not your account password).",
        severity: "error",
      }
      categories[key].count++
    } else if (/421|450|too many|rate|throttl/i.test(err)) {
      const key = "Rate limited by server"
      categories[key] = categories[key] || {
        count: 0,
        suggestion:
          "Your SMTP server is throttling sends. Increase the 'Delay' setting (try 100-500ms) and reduce 'Connections' (try 2-3).",
        severity: "warning",
      }
      categories[key].count++
    } else if (/econnection|econnrefused|econnreset|etimedout|timeout/i.test(err)) {
      const key = "Connection error"
      categories[key] = categories[key] || {
        count: 0,
        suggestion:
          "Cannot connect to the SMTP server. Verify host and port are correct, and check your firewall or network. Try testing the connection first.",
        severity: "error",
      }
      categories[key].count++
    } else if (/certificate|tls|starttls|ssl/i.test(err)) {
      const key = "TLS/SSL error"
      categories[key] = categories[key] || {
        count: 0,
        suggestion:
          "TLS handshake failed. Try toggling the TLS setting in your SMTP config, or switch between ports 587 (STARTTLS) and 465 (TLS).",
        severity: "error",
      }
      categories[key].count++
    } else if (/550|553|mailbox|user unknown|recipient|does not exist/i.test(err)) {
      // Resend answers a request, not a mailbox: a rejection there is a verdict on the API call,
      // and the mailbox itself was never judged. Saying "invalid address" would invent a fact.
      const key = isResend ? "Request rejected — outcome unknown" : "Invalid recipient"
      categories[key] = categories[key] || {
        count: 0,
        suggestion: isResend
          ? "Resend rejected this request. That is a verdict on the API call, not on the mailbox: Resend reports bounces by webhook, and this app records no webhook, so the delivery outcome is unknown. Retry, then check the address with the provider."
          : "Some email addresses are invalid or the recipient's mailbox doesn't exist. Remove these contacts from your list.",
        severity: "warning",
      }
      categories[key].count++
    } else if (/452|quota|storage|disk/i.test(err)) {
      const key = "Server quota exceeded"
      categories[key] = categories[key] || {
        count: 0,
        suggestion:
          "Your SMTP server's sending quota is full. Wait and try again later, or contact your email provider to increase limits.",
        severity: "error",
      }
      categories[key].count++
    } else if (/epipe|esocket|socket/i.test(err)) {
      const key = "Connection dropped"
      categories[key] = categories[key] || {
        count: 0,
        suggestion:
          "The connection was dropped mid-send. This is usually transient — the retry mechanism should handle it. If persistent, reduce 'Connections' to 2-3.",
        severity: "warning",
      }
      categories[key].count++
    } else {
      const key = isResend ? "Request failed — outcome unknown" : "Other error"
      categories[key] = categories[key] || {
        count: 0,
        suggestion: isResend
          ? "The HTTP request to Resend failed. That says nothing about the mailbox, and this app records no webhook, so the delivery outcome is unknown. Retry, then check the address with the provider."
          : "Check the error details in the send log below for more information.",
        severity: "warning",
      }
      categories[key].count++
    }
  }

  return Object.entries(categories)
    .map(([category, value]) => ({ category, ...value }))
    .sort((a, b) => b.count - a.count)
}

export function CampaignSendLogs({ campaignId }: { campaignId: number }) {
  const [newsletter, setNewsletter] = useState<Newsletter | null>(null)
  const [runLogs, setRunLogs] = useState<Record<number, SendLog[]>>({})
  const [selectedRun, setSelectedRun] = useState<number | null>(null)
  const [recipientCount, setRecipientCount] = useState(0)
  const [channelKind, setChannelKind] = useState<DeliveryKind>("smtp")
  const [logFilter, setLogFilter] = useState<"all" | "sent" | "failed">("all")
  const [logQuery, setLogQuery] = useState("")
  const [logPageState, setLogPageState] = useState({ key: `${campaignId}::all::`, page: 1 })
  const [errorDialogLog, setErrorDialogLog] = useState<SendLog | null>(null)
  const pageKey = `${campaignId}::${logFilter}::${logQuery}`
  const logPage = logPageState.key === pageKey ? logPageState.page : 1

  useEffect(() => {
    const subscription = liveQuery(async () => {
      const campaign = await db.newsletters.get(campaignId)
      const logs = await loadSendLogsByNewsletter(campaignId)
      const contacts = campaign
        ? await countCampaignRecipients(campaign.listIds, {
            segmentId: campaign.segmentId ?? null,
            newsletterId: campaign.id ?? campaignId,
            run: campaign.run ?? 0,
          })
        : 0
      const byRun: Record<number, SendLog[]> = {}
      for (const log of logs) {
        const bucket = byRun[log.run] ?? (byRun[log.run] = [])
        bucket.push(log)
      }
      // The channel decides what a failure means: SMTP reports a mailbox verdict, Resend reports
      // a request verdict. Reading it here is what keeps the log from claiming more than it knows.
      const sender = campaign?.senderId != null ? await db.senders.get(campaign.senderId) : null
      const config = sender?.smtpConfigId != null ? await db.smtpConfigs.get(sender.smtpConfigId) : null
      return { campaign: campaign ?? null, byRun, contacts, kind: config ? inferDeliveryKind(config) : "smtp" }
    }).subscribe({
      next: (value) => {
        setNewsletter(value.campaign)
        setRunLogs(value.byRun)
        setRecipientCount(value.contacts)
        setChannelKind(value.kind)
      },
    })
    return () => subscription.unsubscribe()
  }, [campaignId])

  // Newest run first. A campaign that was reopened has an empty current run, so the default
  // stays on the most recent run that actually delivered something.
  const availableRuns = Object.keys(runLogs)
    .map(Number)
    .sort((a, b) => b - a)
  const activeRun = selectedRun != null && runLogs[selectedRun] ? selectedRun : (availableRuns[0] ?? null)
  const sendLogs = activeRun != null ? runLogs[activeRun] : []
  const hasHistory = availableRuns.length > 0

  const filteredLogs = filterSendLogs(sendLogs, logFilter, logQuery)
  const failedCount = sendLogs.filter((log) => log.status === "failed").length
  const failedLogs = filteredLogs.filter((log) => log.status === "failed")
  const diagnostics = diagnoseErrors(sendLogs, channelKind)
  const campaignSlug = newsletter?.name.replace(/\s+/g, "-").toLowerCase() ?? "campaign"

  function handleExportLogs() {
    if (!newsletter) return
    if (filteredLogs.length === 0) {
      toast.info("No send log rows match the current search and filter")
      return
    }
    downloadCsv(`${campaignSlug}-send-log.csv`, [
      ["email", "name", "status", "attempt", "error", "errorDetail", "sentAt"],
      ...filteredLogs.map((log) => [
        log.contactEmail,
        log.contactName,
        log.status,
        String(log.attempt),
        log.error ?? "",
        log.errorDetail ?? "",
        log.sentAt ? new Date(log.sentAt).toISOString() : "",
      ]),
    ])
    toast.success(`Exported ${filteredLogs.length} send log rows`)
  }

  function handleDownloadError(log: SendLog) {
    downloadJson(sendLogErrorFilename(log.contactEmail), serializeSendLogError(log))
    toast.success(`Downloaded error for ${log.contactEmail}`)
  }

  function handleDownloadFailedErrors() {
    if (failedLogs.length === 0) {
      toast.info("No failed send log rows match the current search and filter")
      return
    }
    downloadJson(`${campaignSlug}-send-errors.json`, serializeSendLogErrors(failedLogs))
    toast.success(`Downloaded ${failedLogs.length} error report${failedLogs.length !== 1 ? "s" : ""}`)
  }

  async function handleCopyError(log: SendLog) {
    try {
      await navigator.clipboard.writeText(serializeSendLogError(log))
      toast.success("Copied full error to clipboard")
    } catch {
      toast.error("Could not copy the error")
    }
  }

  if (!hasHistory) {
    return (
      <Card className="compact-card w-full max-w-[600px]">
        <CardContent className="empty-state">
          <p className="empty-state-title">Nothing sent yet</p>
          <p className="empty-state-description">This message has no delivery history yet.</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4">
      {availableRuns.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs uppercase tracking-wide text-muted-foreground">Send</span>
          {availableRuns.map((run) => (
            <button
              key={run}
              type="button"
              aria-pressed={activeRun === run}
              onClick={() => setSelectedRun(run)}
              className={cn(
                "rounded-sm border px-2.5 py-1 text-xs tabular-nums transition-colors",
                activeRun === run
                  ? "border-foreground bg-muted/40 font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/30",
              )}
            >
              {run + 1}
              <span className="ml-1.5 text-muted-foreground">
                {runLogs[run]?.length ?? 0} row{(runLogs[run]?.length ?? 0) === 1 ? "" : "s"}
              </span>
            </button>
          ))}
        </div>
      )}

      <Card className="compact-card">
        <CardContent className="stat-panel">
          <div>
            <p className="stat-label"><Users className="size-3.5" />Recipients</p>
            <p className="stat-value">{recipientCount}</p>
          </div>
          <div>
            <p className="stat-label"><CheckCircle2 className="size-3.5" />Delivered</p>
            <p className="stat-value text-success">{summarizeSendLogs(sendLogs).sent}</p>
          </div>
          <div>
            <p className="stat-label">
              <XCircle className="size-3.5" />
              {channelKind === "resend" ? "Failed requests" : "Failed"}
            </p>
            <p className="stat-value text-destructive">{summarizeSendLogs(sendLogs).failed}</p>
          </div>
          <div>
            <p className="stat-label"><Clock className="size-3.5" />Remaining</p>
            <p className="stat-value">{Math.max(0, recipientCount - summarizeSendLogs(sendLogs).sent)}</p>
          </div>
        </CardContent>
      </Card>

      {failedCount > 0 && diagnostics.length > 0 && (
        <Card className="compact-card border-destructive/30">
          <CardContent className="p-5">
            <Collapsible defaultOpen>
              <CollapsibleTrigger className="flex w-full items-center gap-2 text-left">
                <Wrench className="size-4 text-destructive" />
                <span className="font-medium text-foreground">
                  Troubleshooting — {failedCount} failed email{failedCount !== 1 ? "s" : ""}
                </span>
                <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform [[data-state=open]>&]:rotate-180" />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-3 grid gap-3">
                  {diagnostics.map((diagnostic) => (
                    <div
                      key={diagnostic.category}
                      className={`rounded-md border p-3 ${
                        diagnostic.severity === "error"
                          ? "border-destructive/30 bg-destructive/5"
                          : "border-warning/30 bg-warning/5"
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-2">
                        {diagnostic.severity === "error" ? (
                          <XCircle className="size-4 text-destructive" />
                        ) : (
                          <AlertTriangle className="size-4 text-warning" />
                        )}
                        <span className="text-sm font-medium text-foreground">{diagnostic.category}</span>
                        <Badge variant="secondary" className="ml-auto text-xs">
                          {diagnostic.count} email{diagnostic.count !== 1 ? "s" : ""}
                        </Badge>
                      </div>
                      <p className="ml-6 text-xs text-muted-foreground">{diagnostic.suggestion}</p>
                    </div>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </CardContent>
        </Card>
      )}

      <Card className="compact-card">
        <CardContent className="p-0">
          <div className="flex flex-col gap-3 border-b px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-medium text-foreground">
              Deliveries ({filteredLogs.length} of {sendLogs.length})
            </h3>
            <div className="toolbar-actions">
              <PageSearch
                value={logQuery}
                onChange={setLogQuery}
                placeholder="Search deliveries"
                ariaLabel="Search deliveries"
                className="w-full max-w-[11rem]"
                inputClassName="h-8 text-sm"
              />
              <Select value={logFilter} onValueChange={(value) => setLogFilter(value as "all" | "sent" | "failed")}>
                <SelectTrigger className="h-8 w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="sent">Sent</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" onClick={handleExportLogs} disabled={filteredLogs.length === 0}>
                <Download className="size-4" />
                Export CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadFailedErrors}
                disabled={failedLogs.length === 0}
              >
                <FileJson className="size-4" />
                Download errors
              </Button>
            </div>
          </div>
          {filteredLogs.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">
              No send log rows match the current search and filter.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Error</TableHead>
                  <TableHead>Time</TableHead>
                  <TableHead className="w-[88px]">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredLogs.slice((logPage - 1) * LOG_PAGE_SIZE, logPage * LOG_PAGE_SIZE).map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-xs">{log.contactEmail}</TableCell>
                    <TableCell className="text-sm">{log.contactName}</TableCell>
                    <TableCell>
                      {log.status === "sent" ? (
                        <Badge className="bg-success text-xs text-success-foreground">
                          <CheckCircle2 className="mr-1 size-3" />
                          Sent
                        </Badge>
                      ) : log.status === "failed" ? (
                        channelKind === "resend" ? (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge variant="secondary" className="text-xs">
                                  <AlertTriangle className="mr-1 size-3" />
                                  Outcome unknown
                                </Badge>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-64">
                                Resend rejected the request. Only a bounce webhook could say what the mailbox thought,
                                and this app records no webhook.
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          <Badge variant="destructive" className="text-xs">
                            <XCircle className="mr-1 size-3" />
                            Failed
                          </Badge>
                        )
                      ) : (
                        <Badge variant="secondary" className="text-xs">
                          <Clock className="mr-1 size-3" />
                          Pending
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[240px] text-xs text-muted-foreground">
                      {log.error || log.errorDetail ? (
                        <button
                          type="button"
                          className="block w-full truncate text-left hover:text-foreground hover:underline"
                          onClick={() => setErrorDialogLog(log)}
                        >
                          {log.error || "View error details"}
                        </button>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {log.sentAt ? new Date(log.sentAt).toLocaleTimeString() : "-"}
                    </TableCell>
                    <TableCell>
                      {(log.error || log.errorDetail) && (
                        <TooltipProvider>
                          <div className="flex items-center justify-end">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`View full error for ${log.contactEmail}`}
                                  onClick={() => setErrorDialogLog(log)}
                                >
                                  <Eye className="size-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>View full error</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Download error for ${log.contactEmail}`}
                                  onClick={() => handleDownloadError(log)}
                                >
                                  <Download className="size-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Download full error</TooltipContent>
                            </Tooltip>
                          </div>
                        </TooltipProvider>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {filteredLogs.length > LOG_PAGE_SIZE && (
            <div className="flex items-center justify-between border-t px-5 py-3 text-sm">
              <span className="text-muted-foreground">
                Page {logPage} of {Math.ceil(filteredLogs.length / LOG_PAGE_SIZE)}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={logPage === 1}
                  onClick={() => setLogPageState({ key: pageKey, page: Math.max(1, logPage - 1) })}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={logPage >= Math.ceil(filteredLogs.length / LOG_PAGE_SIZE)}
                  onClick={() => setLogPageState({ key: pageKey, page: logPage + 1 })}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={errorDialogLog != null} onOpenChange={(open) => !open && setErrorDialogLog(null)}>
        <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-4xl">
          <DialogHeader className="shrink-0">
            <DialogTitle>Full send error</DialogTitle>
            <DialogDescription>
              {errorDialogLog
                ? `Complete error log for ${errorDialogLog.contactEmail}`
                : "Complete error log for analysis"}
            </DialogDescription>
          </DialogHeader>
          {errorDialogLog && !errorDialogLog.errorDetail?.trim() && (
            <p className="shrink-0 text-xs text-muted-foreground">
              Only the short error was stored for this send. Retry the failed recipients to capture the full API
              or SMTP payload.
            </p>
          )}
          {errorDialogLog && listValidationIssues(errorDialogLog.errorDetail).length > 0 && (
            <div className="shrink-0 rounded-md border bg-muted/30 p-3">
              <p className="mb-2 text-xs font-medium text-foreground">Validation issues</p>
              <ul className="grid gap-1.5 text-xs text-muted-foreground">
                {listValidationIssues(errorDialogLog.errorDetail).map((issue, index) => (
                  <li key={`${issue.path}:${index}`} className="break-words font-mono">
                    {issue.path ? `${issue.path}: ${issue.message}` : issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/40">
            <pre className="p-3 font-mono text-xs break-words whitespace-pre-wrap select-text">
              {errorDialogLog ? serializeSendLogError(errorDialogLog) : ""}
            </pre>
          </div>
          <DialogFooter className="shrink-0 sm:justify-end">
            <Button
              variant="outline"
              onClick={() => errorDialogLog && void handleCopyError(errorDialogLog)}
              disabled={!errorDialogLog}
            >
              <Copy className="size-4" />
              Copy
            </Button>
            <Button
              variant="outline"
              onClick={() => errorDialogLog && handleDownloadError(errorDialogLog)}
              disabled={!errorDialogLog}
            >
              <Download className="size-4" />
              Download JSON
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
