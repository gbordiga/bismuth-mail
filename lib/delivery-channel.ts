export type DeliveryKind = "smtp" | "resend"

/**
 * The Resend row used to be an SMTP config with a magic host. New rows carry `kind`
 * explicitly; this constant exists only so migration and legacy rows agree with each other.
 */
export const RESEND_LEGACY_HOST = "smtp.resend.com"

export interface DeliveryCapabilities {
  /** The channel can carry a campaign in one batched request. */
  batch: boolean
  /** A batched request may include attachments (including inline CID images). */
  batchAttachments: boolean
  /** Attaching files at all is supported, batched or not. */
  attachments: boolean
  /** Parallelism and pacing are ours to tune. */
  tunableRate: boolean
  /**
   * A send result can carry a verdict about the mailbox itself — a 5xx rejection that will fail
   * the same way forever. Only a channel that speaks to the receiving server per recipient can
   * say that; an HTTP API answers about the request it was given.
   */
  mailboxVerdict: boolean
}

const SMTP_CAPABILITIES: DeliveryCapabilities = {
  batch: true,
  batchAttachments: true,
  attachments: true,
  tunableRate: true,
  // Nodemailer reports the receiving server's reply code per recipient.
  mailboxVerdict: true,
}

const RESEND_CAPABILITIES: DeliveryCapabilities = {
  batch: true,
  // Resend's batch endpoint rejects every email that carries an attachment, and inline
  // CID images count as attachments. Batches with files must fall back to single sends.
  batchAttachments: false,
  attachments: true,
  tunableRate: false,
  // Resend reports mailbox verdicts by webhook only, and this app records no webhook, so a
  // Resend failure is a request verdict whose delivery outcome is unknown.
  mailboxVerdict: false,
}

export function capabilitiesFor(kind: DeliveryKind): DeliveryCapabilities {
  return kind === "resend" ? RESEND_CAPABILITIES : SMTP_CAPABILITIES
}

export function reportsMailboxVerdict(kind: DeliveryKind): boolean {
  return capabilitiesFor(kind).mailboxVerdict
}

export function isDeliveryKind(value: unknown): value is DeliveryKind {
  return value === "smtp" || value === "resend"
}

/** Rows written before `kind` existed are identified by the host they were given. */
export function inferDeliveryKind(row: { kind?: unknown; host?: unknown }): DeliveryKind {
  if (isDeliveryKind(row.kind)) return row.kind
  return row.host === RESEND_LEGACY_HOST ? "resend" : "smtp"
}

export type BatchRoute = "batch" | "single"

/**
 * Picks how a campaign goes out. A channel that cannot batch attachments is downgraded to
 * single sends instead of failing every recipient in the batch.
 */
export function planBatchRoute(kind: DeliveryKind, attachmentCount: number): BatchRoute {
  const caps = capabilitiesFor(kind)
  if (attachmentCount <= 0) return "batch"
  if (!caps.attachments) return "batch"
  return caps.batchAttachments ? "batch" : "single"
}

export const SINGLE_SEND_CONCURRENCY = 4

/** How many times a rate limited or 5xx chunk is retried before its recipients are logged as failed. */
export const RATE_LIMIT_RETRIES = 2

/**
 * Minimum gap between single sends. Resend allows 10 requests per second per team; at this
 * spacing the four-worker pool stays around 8 per second.
 */
export const SINGLE_SEND_MIN_INTERVAL_MS = 120
