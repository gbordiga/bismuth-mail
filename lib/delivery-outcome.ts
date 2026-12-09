import type { ContactStatus } from "@/lib/contact-status"
import { reportsMailboxVerdict, type DeliveryKind } from "@/lib/delivery-channel"

export interface DeliveryAttemptResult {
  email: string
  status: "sent" | "failed"
  /** The server refused this recipient for good, so retrying it would fail the same way. */
  permanent?: boolean
  /**
   * Which channel produced this result. Absent is read as SMTP, the only channel that reports
   * mailbox verdicts today; passing `"resend"` makes a `permanent` flag impossible to honour.
   */
  channel?: DeliveryKind
}

export interface DeliveryFollowUp {
  /** Remember the address in the global suppression list. */
  suppress: boolean
  /** Status the contact rows should move to, when the failure implies one. */
  contactStatus: ContactStatus | null
}

/**
 * What a failed delivery means for the address itself. A permanent 5xx rejection is a fact
 * about the mailbox, not about one campaign, so the contact is marked `cleaned` (Mailchimp's
 * word for it) and suppressed. A transient or unknown failure changes nothing: the person may
 * well accept mail on the next run.
 *
 * The channel gate is not decoration. Resend answers an HTTP request, not a mailbox: a rejection
 * there says the API call failed, and the mailbox verdict would only arrive by webhook, which
 * this app does not record. Honouring `permanent` from Resend would clean and suppress an
 * address on the strength of a fact nobody observed.
 */
export function deliveryFollowUp(result: DeliveryAttemptResult): DeliveryFollowUp {
  if (result.status === "sent" || !result.permanent) {
    return { suppress: false, contactStatus: null }
  }
  if (!reportsMailboxVerdict(result.channel ?? "smtp")) {
    return { suppress: false, contactStatus: null }
  }
  return { suppress: true, contactStatus: "cleaned" }
}
