"use client"

import { createContext, useContext, useState, useRef, useCallback, useEffect, type ReactNode } from "react"
import { db } from "@/lib/db"
import { registerCloseBlocker } from "@/lib/close-guard"
import { parseStoredContent, storedContentFrom } from "@/lib/email-document"
import { resolveNewsletterRecipients } from "@/lib/repositories/campaign-repository"
import { upsertSendLog, loadSendLogsForRun, loadDeliveredSendLogs } from "@/lib/repositories/send-log-repository"
import { excludeOverCap, summarizeFrequencyCap } from "@/lib/frequency-cap"
import { normalizeEmail } from "@/lib/email"
import {
  computeMaxBatchSize,
  resolveCompletedCampaignStatus,
  selectContactsToSend,
  summarizeSendLogs,
} from "@/lib/send-engine"
import { formatBatchRequestError, serializeUnknownError } from "@/lib/send-error"
import { deliveryFollowUp } from "@/lib/delivery-outcome"
import { applyDeliveryOutcome } from "@/lib/delivery-log"
import { ensureResendAccessToken } from "@/lib/resend-auth"
import { collectDocumentAttachments } from "@/lib/attachments"
import {
  RATE_LIMIT_RETRIES,
  SINGLE_SEND_CONCURRENCY,
  SINGLE_SEND_MIN_INTERVAL_MS,
  capabilitiesFor,
  inferDeliveryKind,
  planBatchRoute,
} from "@/lib/delivery-channel"
import { toast } from "sonner"
import { desktopFetch } from "@/lib/desktop"

export interface SendProgress {
  total: number
  sent: number
  failed: number
}

export interface SendSpeed {
  elapsed: number
  perSecond: number
  etaSeconds: number
}

export type SendPhase = "idle" | "preparing" | "checking-delivery" | "sending" | "finishing"

const DELIVERY_TOAST_ID = "mail-delivery"

interface SendingContextValue {
  sending: boolean
  phase: SendPhase
  activeNewsletterId: number | null
  sendProgress: SendProgress
  sendSpeed: SendSpeed
  startSend: (newsletterId: number, options?: StartSendOptions) => Promise<void>
  abortSend: () => void
}

export interface StartSendOptions {
  retryFailedOnly?: boolean
  /**
   * Hold back addresses that already received the frequency cap inside the last 7 days. The
   * dialog offers this as a choice, so nobody is ever quietly dropped from a send.
   */
  holdBackFrequent?: boolean
}

const SendingContext = createContext<SendingContextValue | null>(null)

export function useSending() {
  const ctx = useContext(SendingContext)
  if (!ctx) throw new Error("useSending must be used within SendingProvider")
  return ctx
}

export function SendingProvider({ children }: { children: ReactNode }) {
  const [sending, setSending] = useState(false)
  const [phase, setPhase] = useState<SendPhase>("idle")
  const [activeNewsletterId, setActiveNewsletterId] = useState<number | null>(null)
  const [sendProgress, setSendProgress] = useState<SendProgress>({ total: 0, sent: 0, failed: 0 })
  const [sendSpeed, setSendSpeed] = useState<SendSpeed>({ elapsed: 0, perSecond: 0, etaSeconds: 0 })
  const abortRef = useRef(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const sendStartTimeRef = useRef<number>(0)

  useEffect(() => {
    // The main process asks about this before it closes the window or quits, so a running
    // send is not cut off silently. A renderer reload resets the flag to false on mount.
    void window.bismuth?.invoke("send:activity", { sending }).catch(() => undefined)
  }, [sending])

  useEffect(() => {
    if (!sending) return
    return registerCloseBlocker(() => "An email send is still running.")
  }, [sending])

  const abortSend = useCallback(() => {
    abortRef.current = true
    abortControllerRef.current?.abort()
    toast.loading("Stopping…", { id: DELIVERY_TOAST_ID })
  }, [])

  const startSend = useCallback(async (newsletterId: number, options?: StartSendOptions) => {
    if (sending) {
      toast.error("A send is already in progress")
      return
    }

    setSending(true)
    setPhase("preparing")
    setActiveNewsletterId(newsletterId)
    setSendProgress({ total: 0, sent: 0, failed: 0 })
    setSendSpeed({ elapsed: 0, perSecond: 0, etaSeconds: 0 })
    abortRef.current = false
    toast.loading("Preparing delivery…", { id: DELIVERY_TOAST_ID })

    const newsletter = await db.newsletters.get(newsletterId)
    if (!newsletter) {
      toast.error("Message not found", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }

    const sender = newsletter.senderId ? await db.senders.get(newsletter.senderId) : null
    const smtpConfig = sender?.smtpConfigId ? await db.smtpConfigs.get(sender.smtpConfigId) : null

    if (!sender || !smtpConfig) {
      toast.error("No sender or delivery connection found for this message", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }

    const kind = inferDeliveryKind(smtpConfig)
    const caps = capabilitiesFor(kind)
    const isResend = kind === "resend"
    // Narrowed once for the closures below: TypeScript does not carry the guard inside them.
    const activeSender = sender
    const activeNewsletter = newsletter
    const activeConfig = smtpConfig
    const resendToken = isResend ? (await ensureResendAccessToken()) || activeConfig.password.trim() : ""

    setPhase("checking-delivery")
    toast.loading("Checking the server…", { id: DELIVERY_TOAST_ID })
    if (isResend && !resendToken) {
      toast.error("Connect Resend or paste an API key", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }
    if (isResend) {
      try {
        const testRes = await desktopFetch("/api/resend/test", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendToken}` },
        })
        const testData = await testRes.json()
        if (!testData.success) {
          toast.error(testData.message || "Resend connection failed", { id: DELIVERY_TOAST_ID })
          setSending(false)
          setPhase("idle")
          setActiveNewsletterId(null)
          return
        }
      } catch {
        toast.error("Could not reach Resend", { id: DELIVERY_TOAST_ID })
        setSending(false)
        setPhase("idle")
        setActiveNewsletterId(null)
        return
      }
    } else try {
      const testController = new AbortController()
      abortControllerRef.current = testController
      const testRes = await desktopFetch("/api/smtp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: testController.signal,
        body: JSON.stringify({
          host: smtpConfig.host,
          port: smtpConfig.port,
          secure: smtpConfig.secure,
          username: smtpConfig.username,
          password: smtpConfig.password,
        }),
      })
      const testData = await testRes.json()
      if (!testData.success) {
        const message = testData.message ?? testData.error ?? "Unknown SMTP error"
        toast.error(`SMTP connection failed: ${message}. Fix your SMTP config before sending.`, {
          id: DELIVERY_TOAST_ID,
        })
        setSending(false)
        setPhase("idle")
        setActiveNewsletterId(null)
        return
      }
    } catch (err) {
      if (abortRef.current) {
        setSending(false)
        setPhase("idle")
        setActiveNewsletterId(null)
        toast.info("Send stopped.", { id: DELIVERY_TOAST_ID })
        return
      }
      toast.error(`SMTP connection check failed: ${String(err)}`, { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }

    if (abortRef.current) {
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }

    setPhase("sending")
    toast.loading("Sending…", { id: DELIVERY_TOAST_ID })

    const templateMode = newsletter.templateMode ?? "document"
    const templateHtml = templateMode === "html" ? newsletter.htmlContent : ""
    // A campaign stored before the document model has no readable content: it is inert, which
    // is stated plainly instead of rendering an empty email to the audience.
    const content = templateMode === "html" ? storedContentFrom({ type: "doc", content: [] }) : parseStoredContent(newsletter.contentJson)
    if (!content) {
      toast.error("This campaign has no readable content. Recreate it before sending.", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }
    // The compose screen already refuses this, but resume and retry bypass it, and a full
    // template without an unsubscribe link must never leave.
    if (templateMode === "html" && !templateHtml.includes("{{unsubscribe_url}}")) {
      toast.error("This template has no {{unsubscribe_url}}, so it cannot be sent", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }
    const resolvedContacts = await resolveNewsletterRecipients(newsletter)
    // Holding back is an explicit choice made in the confirm dialog. It removes those addresses
    // from this send only; their contact rows and the suppression list are left untouched.
    // The cap is computed from the same resolved audience, so it names exactly those contacts.
    const allContacts = options?.holdBackFrequent
      ? excludeOverCap(resolvedContacts, summarizeFrequencyCap(await loadDeliveredSendLogs(), resolvedContacts.map((contact) => contact.email)))
      : resolvedContacts

    if (allContacts.length === 0) {
      toast.error(
        resolvedContacts.length > 0
          ? "Every recipient in this audience was held back for frequency"
          : "No active recipients match this audience",
        { id: DELIVERY_TOAST_ID },
      )
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }

    // Only this run's logs count for resume: a contact delivered in run 0 must still receive
    // run 1, which is the whole point of reopening a sent campaign.
    const run = activeNewsletter.run ?? 0
    const existingLogs = await loadSendLogsForRun(newsletterId, run)
    const logMap = new Map(existingLogs.map((log) => [normalizeEmail(log.contactEmail), { ...log, contactEmail: normalizeEmail(log.contactEmail) }]))
    const toSend = selectContactsToSend(
      allContacts,
      [...logMap.values()],
      options?.retryFailedOnly ? "failed-only" : "remaining",
    )

    await db.newsletters.update(newsletterId, { status: "sending" })

    let { sent: sentCount, failed: failedCount } = summarizeSendLogs([...logMap.values()])
    setSendProgress({ total: allContacts.length, sent: sentCount, failed: failedCount })

    if (toSend.length === 0) {
      const remainingCount = Math.max(0, allContacts.length - sentCount - failedCount)
      const status = resolveCompletedCampaignStatus(failedCount, remainingCount)
      await db.newsletters.update(newsletterId, {
        status,
        ...(status === "sending" ? {} : { sentAt: new Date() }),
      })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      if (remainingCount > 0) {
        toast.info(
          options?.retryFailedOnly
            ? `Nothing to retry. ${remainingCount} still waiting.`
            : `Nothing left in this run. ${remainingCount} still waiting.`,
          { id: DELIVERY_TOAST_ID },
        )
      } else {
        toast.success(
          failedCount > 0 ? "No failed deliveries left to retry." : "Already delivered to everyone.",
          { id: DELIVERY_TOAST_ID },
        )
      }
      return
    }

    const delayMs = caps.tunableRate ? (smtpConfig.delayMs ?? 0) : 0
    const maxConnections = caps.tunableRate ? (smtpConfig.maxConnections ?? 5) : 1
    const unsubEmail = sender.unsubscribeEmail || sender.email

    // The channel decides whether this campaign can travel as batches. A Resend batch cannot
    // carry attachments, so those campaigns go out one email per request instead of failing.
    const attachmentCount = collectDocumentAttachments(content).length
    const route = planBatchRoute(kind, attachmentCount)
    const batchSize = route === "batch" ? (isResend ? 100 : computeMaxBatchSize(maxConnections, delayMs)) : 1
    if (route === "single" && attachmentCount > 0) {
      toast.loading("Sending one at a time — this message has attachments.", { id: DELIVERY_TOAST_ID })
    }

    sendStartTimeRef.current = Date.now()
    let processedThisRun = 0
    const permanentlyFailed = new Set<string>()

    function updateSpeed(sent: number, failed: number, total: number) {
      const elapsed = (Date.now() - sendStartTimeRef.current) / 1000
      const perSecond = elapsed > 0 ? processedThisRun / elapsed : 0
      const remaining = total - sent - failed
      const etaSeconds = perSecond > 0 ? remaining / perSecond : 0
      setSendSpeed({ elapsed, perSecond, etaSeconds })
    }

    function campaignPayload(chunk: typeof toSend) {
      return {
        from: { name: activeSender.name, email: activeSender.email },
        replyTo: activeSender.replyTo || activeSender.email,
        subjectTemplate: activeNewsletter.subject,
        content,
        templateMode,
        templateHtml,
        signature: activeSender.signature,
        unsubscribeEmail: unsubEmail,
        preheader: activeNewsletter.preheader ?? "",
        postalAddress: activeSender.postalAddress ?? "",
        utmEnabled: activeNewsletter.utmEnabled ?? false,
        campaignName: activeNewsletter.name,
        contacts: chunk.map((c) => ({
          email: c.email,
          firstName: c.firstName,
          lastName: c.lastName,
          customData: c.customData,
        })),
        delayMs,
        maxRetries: 2,
        maxConnections,
      }
    }

    interface ChannelResult {
      email: string
      status: "sent" | "failed"
      attempts: number
      error?: string
      errorDetail?: string
      providerMessageId?: string
      /** The server refused this recipient for good, so it should not be retried. */
      permanent?: boolean
    }

    /**
     * One round trip to the active channel. The channel decides the path: a Resend batch
     * cannot carry attachments, so those campaigns post a single contact at a time.
     * A rate limited response is retried, because it says nothing about the recipients.
     */
    async function sendChunk(chunk: typeof toSend, controller: AbortController) {
      const path = isResend
        ? route === "single"
          ? "/api/resend/send"
          : "/api/resend/send-batch"
        : "/api/smtp/send-batch"
      const attemptChunk = async () => {
        // Resolved per attempt: a long campaign can outlast an access token, and a retry would
        // then fail on an expired one instead of on the real condition.
        const token = isResend ? (await ensureResendAccessToken()) || activeConfig.password.trim() : ""
        const res = await desktopFetch(path, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: controller.signal,
          body: JSON.stringify({
            ...(isResend
              ? {}
              : {
                  smtp: {
                    host: activeConfig.host,
                    port: activeConfig.port,
                    secure: activeConfig.secure,
                    auth: { user: activeConfig.username, pass: activeConfig.password },
                  },
                }),
            ...campaignPayload(chunk),
          }),
        })
        const data = await res.json()
        const rawResults = (data.results ?? data.details?.results) as ChannelResult[] | undefined
        // An SMTP error envelope carries `details.results: []`. Treating that as a result list
        // would silently skip the log write, so only a non-empty list counts as results.
        if (rawResults && rawResults.length > 0) {
          return { results: rawResults, retryable: Boolean(data.retryable), retryAfter: data.retryAfter }
        }
        const formatted = formatBatchRequestError(data, res.status)
        return {
          results: chunk.map(
            (contact): ChannelResult => ({
              email: contact.email,
              status: "failed",
              attempts: 1,
              error: formatted.error,
              errorDetail: formatted.errorDetail,
            }),
          ),
          retryable: Boolean(data.retryable),
          retryAfter: data.retryAfter,
        }
      }

      let last = await attemptChunk()
      // Only Resend is retried here. An SMTP batch can fail after some messages already left,
      // and repeating the whole chunk would deliver those recipients twice. SMTP retries per
      // message inside its own handler, where that is safe.
      for (let retry = 1; retry <= RATE_LIMIT_RETRIES && isResend && last.retryable && !abortRef.current; retry++) {
        const seconds = Number(last.retryAfter)
        const waitMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Math.pow(2, retry) * 1000
        await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 30_000)))
        if (abortRef.current) break
        last = await attemptChunk()
      }
      return last.results
    }

    async function writeResults(chunk: typeof toSend, results: ChannelResult[]) {
      for (const r of results) {
        const contact = chunk.find((c) => normalizeEmail(c.email) === normalizeEmail(r.email))
        const contactName = contact ? `${contact.firstName} ${contact.lastName}`.trim() : r.email
        const error = r.error ?? ""
        const errorDetail = r.errorDetail ?? error
        const log = {
          newsletterId,
          run,
          contactEmail: r.email,
          contactName,
          status: r.status,
          attempt: r.attempts,
          error,
          errorDetail,
          providerMessageId: r.providerMessageId ?? "",
          sentAt: new Date(),
        }
        await upsertSendLog(log)
        logMap.set(normalizeEmail(r.email), { ...log, contactEmail: normalizeEmail(r.email) })
        // A 5xx rejection will fail the same way every time, so remember the address instead
        // of retrying it on every future campaign — and mark the contact cleaned, so the
        // audience does not keep counting someone whose mailbox is gone. The channel travels
        // with the result because Resend cannot report that verdict at all.
        const outcome = { ...r, channel: kind }
        await applyDeliveryOutcome(outcome)
        if (deliveryFollowUp(outcome).suppress) permanentlyFailed.add(normalizeEmail(r.email))
      }
    }

    function reportProgress() {
      ;({ sent: sentCount, failed: failedCount } = summarizeSendLogs([...logMap.values()]))
      setSendProgress({ total: allContacts.length, sent: sentCount, failed: failedCount })
      updateSpeed(sentCount, failedCount, allContacts.length)
      toast.loading(
        failedCount > 0
          ? `Sending… ${sentCount} of ${allContacts.length} · ${failedCount} failed`
          : `Sending… ${sentCount} of ${allContacts.length}`,
        { id: DELIVERY_TOAST_ID },
      )
    }

    async function failChunk(chunk: typeof toSend, err: unknown) {
      const error = err instanceof Error ? err.message : String(err)
      const errorDetail = serializeUnknownError(err)
      await writeResults(
        chunk,
        chunk.map((contact) => ({
          email: contact.email,
          status: "failed" as const,
          attempts: 1,
          error,
          errorDetail,
        })),
      )
    }

    if (route === "single") {
      const concurrency = Math.min(SINGLE_SEND_CONCURRENCY, toSend.length)
      let cursor = 0
      // Resend allows 10 requests per second per team, and here every recipient is a separate
      // request. Space the starts out so a large campaign does not walk into 429s.
      let nextSlotAt = 0
      async function takeSlot() {
        const now = Date.now()
        const wait = Math.max(0, nextSlotAt - now)
        nextSlotAt = Math.max(now, nextSlotAt) + SINGLE_SEND_MIN_INTERVAL_MS
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      }
      async function worker() {
        while (true) {
          const index = cursor
          cursor += 1
          if (index >= toSend.length || abortRef.current) return
          const contact = toSend[index]
          try {
            await takeSlot()
            const controller = new AbortController()
            abortControllerRef.current = controller
            await writeResults([contact], await sendChunk([contact], controller))
          } catch (err) {
            if (abortRef.current) return
            await failChunk([contact], err)
          }
          processedThisRun += 1
          reportProgress()
        }
      }
      await Promise.all(Array.from({ length: concurrency }, () => worker()))
    } else {
      for (let i = 0; i < toSend.length; i += batchSize) {
        if (abortRef.current) break

        const batch = toSend.slice(i, i + batchSize)
        try {
          const batchController = new AbortController()
          abortControllerRef.current = batchController
          await writeResults(batch, await sendChunk(batch, batchController))
        } catch (err) {
          if (abortRef.current) break
          await failChunk(batch, err)
        }

        processedThisRun += batch.length
        reportProgress()
      }
    }

    setPhase("finishing")

    const remainingCount = Math.max(0, allContacts.length - sentCount - failedCount)

    if (abortRef.current) {
      await db.newsletters.update(newsletterId, { status: "sending" })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      toast.info(
        `Paused. ${sentCount} delivered, ${failedCount} failed, ${remainingCount} remaining.`,
        {
          id: DELIVERY_TOAST_ID,
          action: {
            label: "View log",
            onClick: () => {
              window.location.assign(`/campaigns/${newsletterId}/logs`)
            },
          },
        },
      )
    } else {
      const status = resolveCompletedCampaignStatus(failedCount, remainingCount)
      await db.newsletters.update(newsletterId, {
        status,
        ...(status === "sending" ? {} : { sentAt: new Date() }),
      })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      const viewLog = {
        label: "View log",
        onClick: () => {
          window.location.assign(`/campaigns/${newsletterId}/logs`)
        },
      }
      if (remainingCount > 0) {
        toast.info(
          `Delivery paused with work left. ${sentCount} delivered, ${failedCount} failed, ${remainingCount} remaining.`,
          { id: DELIVERY_TOAST_ID, action: viewLog },
        )
      } else if (failedCount > 0) {
        const suppressedNote =
          permanentlyFailed.size > 0
            ? ` ${permanentlyFailed.size} address${permanentlyFailed.size === 1 ? "" : "es"} rejected permanently, marked cleaned, and suppressed.`
            : ""
        toast.error(`Delivery finished with errors. ${sentCount} delivered, ${failedCount} failed.${suppressedNote}`, {
          id: DELIVERY_TOAST_ID,
          action: viewLog,
        })
      } else {
        toast.success(`Delivered to ${sentCount}.`, { id: DELIVERY_TOAST_ID })
      }
    }
  }, [sending])

  return (
    <SendingContext.Provider value={{ sending, phase, activeNewsletterId, sendProgress, sendSpeed, startSend, abortSend }}>
      {children}
    </SendingContext.Provider>
  )
}
