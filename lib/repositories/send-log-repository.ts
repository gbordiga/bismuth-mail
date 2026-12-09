import { db, type SendLog } from "@/lib/db"
import { sendLogWritePayload } from "@/lib/send-engine"

export async function upsertSendLog(log: Omit<SendLog, "id">): Promise<void> {
  const payload = sendLogWritePayload(log)
  const existing = await db.sendLogs
    .where("[newsletterId+run+contactEmail]")
    .equals([payload.newsletterId, payload.run, payload.contactEmail])
    .first()

  if (existing?.id != null) {
    await db.sendLogs.update(existing.id, {
      contactName: payload.contactName,
      status: payload.status,
      attempt: payload.attempt,
      error: payload.error,
      errorDetail: payload.errorDetail,
      providerMessageId: payload.providerMessageId,
      sentAt: payload.sentAt,
    })
    return
  }

  await db.sendLogs.add(payload)
}

/** Every run of a campaign, oldest first, for the history view. */
export async function loadSendLogsByNewsletter(newsletterId: number): Promise<SendLog[]> {
  return db.sendLogs.where("newsletterId").equals(newsletterId).toArray()
}

/** Only the current run, which is what resume and retry-failed must reason about. */
export async function loadSendLogsForRun(newsletterId: number, run: number): Promise<SendLog[]> {
  return db.sendLogs.where("newsletterId").equals(newsletterId).and((log) => log.run === run).toArray()
}

/**
 * Delivered rows across every campaign, which is the history a frequency cap needs. It is the
 * same data `/reports` reads, so nothing new has to be stored.
 */
export async function loadDeliveredSendLogs(): Promise<SendLog[]> {
  return db.sendLogs.where("status").equals("sent").toArray()
}

/** How many distinct runs a campaign has, so the log view can group them. */
export async function countCampaignRuns(newsletterId: number): Promise<number> {
  const logs = await loadSendLogsByNewsletter(newsletterId)
  if (logs.length === 0) return 0
  return new Set(logs.map((log) => log.run)).size
}

/** Reopening a campaign starts a fresh run, so the previous run's history is kept. */
export async function startNewCampaignRun(newsletterId: number): Promise<number> {
  const newsletter = await db.newsletters.get(newsletterId)
  const nextRun = (newsletter?.run ?? 0) + 1
  await db.newsletters.update(newsletterId, { status: "draft", sentAt: null, run: nextRun })
  return nextRun
}
