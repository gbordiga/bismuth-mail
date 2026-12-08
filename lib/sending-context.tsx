"use client"

import { createContext, useContext, useState, useRef, useCallback, useEffect, type ReactNode } from "react"
import { db } from "@/lib/db"
import { registerCloseBlocker } from "@/lib/close-guard"
import { parseCampaignBlocks } from "@/lib/preview"
import { resolveCampaignRecipients } from "@/lib/repositories/campaign-repository"
import { upsertSendLog } from "@/lib/repositories/send-log-repository"
import { normalizeEmail } from "@/lib/email"
import {
  computeMaxBatchSize,
  resolveCompletedCampaignStatus,
  selectContactsToSend,
  summarizeSendLogs,
} from "@/lib/send-engine"
import { formatBatchRequestError, serializeUnknownError } from "@/lib/send-error"
import { ensureResendAccessToken } from "@/lib/resend-auth"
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

export type SendPhase = "idle" | "preparing" | "checking-smtp" | "sending" | "finishing"

const DELIVERY_TOAST_ID = "mail-delivery"

interface SendingContextValue {
  sending: boolean
  phase: SendPhase
  activeNewsletterId: number | null
  sendProgress: SendProgress
  sendSpeed: SendSpeed
  startSend: (newsletterId: number, options?: { retryFailedOnly?: boolean }) => Promise<void>
  abortSend: () => void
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

  const startSend = useCallback(async (newsletterId: number, options?: { retryFailedOnly?: boolean }) => {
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
      toast.error("No sender or SMTP server found for this message", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }

    const resendHost = smtpConfig.host === "smtp.resend.com"
    const resendToken = resendHost ? (await ensureResendAccessToken()) || smtpConfig.password.trim() : ""
    const useResendApi = resendHost

    setPhase("checking-smtp")
    toast.loading("Checking the server…", { id: DELIVERY_TOAST_ID })
    if (resendHost && !resendToken) {
      toast.error("Connect Resend or paste an API key", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }
    if (resendHost) {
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

    const blocks = parseCampaignBlocks(newsletter.htmlContent)
    const allContacts = await resolveCampaignRecipients(newsletter.listIds)

    if (allContacts.length === 0) {
      toast.error("No active recipients found in the selected lists", { id: DELIVERY_TOAST_ID })
      setSending(false)
      setPhase("idle")
      setActiveNewsletterId(null)
      return
    }

    const existingLogs = await db.sendLogs.where("newsletterId").equals(newsletterId).toArray()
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

    const delayMs = smtpConfig.delayMs ?? 0
    const maxConnections = smtpConfig.maxConnections ?? 5
    const batchSize = useResendApi ? 100 : computeMaxBatchSize(maxConnections, delayMs)
    const unsubEmail = sender.unsubscribeEmail || sender.email

    sendStartTimeRef.current = Date.now()
    let processedThisRun = 0

    function updateSpeed(sent: number, failed: number, total: number) {
      const elapsed = (Date.now() - sendStartTimeRef.current) / 1000
      const perSecond = elapsed > 0 ? processedThisRun / elapsed : 0
      const remaining = total - sent - failed
      const etaSeconds = perSecond > 0 ? remaining / perSecond : 0
      setSendSpeed({ elapsed, perSecond, etaSeconds })
    }

    for (let i = 0; i < toSend.length; i += batchSize) {
      if (abortRef.current) break

      const batch = toSend.slice(i, i + batchSize)
      const contacts = batch.map((c) => ({
        email: c.email,
        firstName: c.firstName,
        lastName: c.lastName,
        customData: c.customData,
      }))

      try {
        const batchController = new AbortController()
        abortControllerRef.current = batchController

        const resendToken = useResendApi
          ? (await ensureResendAccessToken()) || smtpConfig.password.trim()
          : ""
        const res = await desktopFetch(useResendApi ? "/api/resend/send-batch" : "/api/smtp/send-batch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(resendToken ? { Authorization: `Bearer ${resendToken}` } : {}),
          },
          signal: batchController.signal,
          body: JSON.stringify({
            ...(useResendApi
              ? {}
              : {
                  smtp: {
                    host: smtpConfig.host,
                    port: smtpConfig.port,
                    secure: smtpConfig.secure,
                    auth: { user: smtpConfig.username, pass: smtpConfig.password },
                  },
                }),
            from: { name: sender.name, email: sender.email },
            replyTo: sender.replyTo || sender.email,
            subjectTemplate: newsletter.subject,
            blocks,
            signature: sender.signature,
            unsubscribeEmail: unsubEmail,
            preheader: newsletter.preheader ?? "",
            postalAddress: sender.postalAddress ?? "",
            utmEnabled: newsletter.utmEnabled ?? false,
            campaignName: newsletter.name,
            contacts,
            delayMs,
            maxRetries: 2,
            maxConnections,
          }),
        })

        const data = await res.json()
        const batchResults = data.results ?? data.details?.results
        if (batchResults) {
          for (const r of batchResults as {
            email: string
            status: "sent" | "failed"
            attempts: number
            error?: string
            errorDetail?: string
          }[]) {
            const contact = batch.find((c) => normalizeEmail(c.email) === normalizeEmail(r.email))
            const contactName = contact ? `${contact.firstName} ${contact.lastName}`.trim() : r.email
            const error = r.error ?? ""
            const errorDetail = r.errorDetail ?? error
            await upsertSendLog({
              newsletterId,
              contactEmail: r.email,
              contactName,
              status: r.status,
              attempt: r.attempts,
              error,
              errorDetail,
              sentAt: new Date(),
            })
            logMap.set(normalizeEmail(r.email), {
              newsletterId,
              contactEmail: normalizeEmail(r.email),
              contactName,
              status: r.status,
              attempt: r.attempts,
              error,
              errorDetail,
              sentAt: new Date(),
            })
          }
        } else {
          const formatted = formatBatchRequestError(data, res.status)
          for (const contact of batch) {
            await upsertSendLog({
              newsletterId,
              contactEmail: contact.email,
              contactName: `${contact.firstName} ${contact.lastName}`.trim(),
              status: "failed",
              attempt: 1,
              error: formatted.error,
              errorDetail: formatted.errorDetail,
              sentAt: new Date(),
            })
            logMap.set(normalizeEmail(contact.email), {
              newsletterId,
              contactEmail: normalizeEmail(contact.email),
              contactName: `${contact.firstName} ${contact.lastName}`.trim(),
              status: "failed",
              attempt: 1,
              error: formatted.error,
              errorDetail: formatted.errorDetail,
              sentAt: new Date(),
            })
          }
        }
      } catch (err) {
        if (abortRef.current) break

        const error = err instanceof Error ? err.message : String(err)
        const errorDetail = serializeUnknownError(err)
        for (const contact of batch) {
          await upsertSendLog({
            newsletterId,
            contactEmail: contact.email,
            contactName: `${contact.firstName} ${contact.lastName}`.trim(),
            status: "failed",
            attempt: 1,
            error,
            errorDetail,
            sentAt: new Date(),
          })
          logMap.set(normalizeEmail(contact.email), {
            newsletterId,
            contactEmail: normalizeEmail(contact.email),
            contactName: `${contact.firstName} ${contact.lastName}`.trim(),
            status: "failed",
            attempt: 1,
            error,
            errorDetail,
            sentAt: new Date(),
          })
        }
      }

      processedThisRun += batch.length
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
        toast.error(`Delivery finished with errors. ${sentCount} delivered, ${failedCount} failed.`, {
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
