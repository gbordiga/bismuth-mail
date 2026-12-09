export type SmtpErrorCode =
  | "VALIDATION_ERROR"
  | "SMTP_AUTH_ERROR"
  | "SMTP_CONNECTION_ERROR"
  | "SMTP_RATE_LIMIT"
  | "SMTP_SEND_ERROR"
  | "INTERNAL_ERROR"

export interface SmtpErrorBody {
  success: false
  code: SmtpErrorCode
  message: string
  retryable: boolean
  details?: unknown
}

interface ErrorResponseArgs {
  status: number
  code: SmtpErrorCode
  message: string
  retryable?: boolean
  details?: unknown
}

export function smtpValidationError(details: unknown) {
  return smtpErrorResponse({
    status: 400,
    code: "VALIDATION_ERROR",
    message: "Invalid request payload",
    retryable: false,
    details,
  })
}

export function smtpErrorResponse({ status, code, message, retryable = false, details }: ErrorResponseArgs) {
  const body: SmtpErrorBody = {
    success: false,
    code,
    message,
    retryable,
  }
  if (details !== undefined) {
    body.details = details
  }

  return Response.json(body, { status })
}

export function smtpSuccessResponse<T extends Record<string, unknown>>(payload?: T) {
  return Response.json({
    success: true,
    ...payload,
  })
}

export function trimErrorMessage(error: unknown, fallback = "Unexpected SMTP error", max = 240): string {
  const raw = error instanceof Error ? error.message : fallback
  const safe = raw.trim() || fallback
  return safe.length > max ? `${safe.slice(0, max)}...` : safe
}

export function classifySmtpError(error: unknown): {
  status: number
  code: SmtpErrorCode
  message: string
  retryable: boolean
} {
  const message = trimErrorMessage(error)
  const lowered = message.toLowerCase()

  if (/auth|535|534|login|credential/.test(lowered)) {
    return { status: 400, code: "SMTP_AUTH_ERROR", message, retryable: false }
  }
  if (/421|450|451|too many|rate|throttl/.test(lowered)) {
    return { status: 429, code: "SMTP_RATE_LIMIT", message, retryable: true }
  }
  if (/econnection|econnrefused|econnreset|etimedout|timeout|socket|tls|ssl/.test(lowered)) {
    return { status: 502, code: "SMTP_CONNECTION_ERROR", message, retryable: true }
  }

  return { status: 500, code: "SMTP_SEND_ERROR", message, retryable: false }
}

export type DeliveryFailureKind = "permanent" | "transient" | "unknown"

export interface DeliveryFailure {
  kind: DeliveryFailureKind
  /** The SMTP reply code, when the server gave one. */
  smtpCode: number | null
  reason: string
}

/** Reply codes, read from whichever field nodemailer populated. */
export function readSmtpReplyCode(error: unknown): number | null {
  if (!error || typeof error !== "object") return null
  const record = error as Record<string, unknown>
  for (const key of ["responseCode", "statusCode", "code"]) {
    const value = record[key]
    if (typeof value === "number" && Number.isInteger(value)) return value
    if (typeof value === "string" && /^\d{3}$/.test(value)) return Number(value)
  }
  return null
}

/**
 * Decides whether a failed delivery is worth retrying. A 5xx reply is the server refusing
 * this recipient for good, so retrying it wastes connections and hides an address that
 * should be suppressed. `EENVELOPE` is not a verdict by itself — nodemailer uses it for
 * both a 550 rejection and a transient 4xx — so the reply code decides.
 */
export function classifyDeliveryFailure(error: unknown): DeliveryFailure {
  const reason = trimErrorMessage(error, "Unknown error", 400)
  const smtpCode = readSmtpReplyCode(error)
  const envelopeCode =
    error && typeof error === "object" ? String((error as Record<string, unknown>).code ?? "") : ""
  const replyFromMessage = /^(\d{3})\b/.exec(reason)
  const effectiveCode = smtpCode ?? (replyFromMessage ? Number(replyFromMessage[1]) : null)

  if (effectiveCode != null) {
    if (effectiveCode >= 500) return { kind: "permanent", smtpCode: effectiveCode, reason }
    if (effectiveCode >= 400) return { kind: "transient", smtpCode: effectiveCode, reason }
  }

  if (/econnrefused|econnreset|etimedout|epipe|timeout|socket|greeting/i.test(reason)) {
    return { kind: "transient", smtpCode: null, reason }
  }
  // A bare EENVELOPE with no reply code and no network symptom cannot be classified.
  if (envelopeCode === "EENVELOPE") return { kind: "unknown", smtpCode: null, reason }

  return { kind: "unknown", smtpCode: null, reason }
}
