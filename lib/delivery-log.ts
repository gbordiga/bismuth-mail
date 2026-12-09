import { deliveryFollowUp, type DeliveryAttemptResult } from "@/lib/delivery-outcome"
import { markContactsCleaned } from "@/lib/repositories/contact-repository"
import { suppressEmail } from "@/lib/repositories/suppression-repository"

/**
 * Writes what a failed delivery means for the address itself. Kept apart from the send loop so
 * the rule can be exercised without mounting the sending provider.
 *
 * Only a channel that reports mailbox verdicts per recipient reaches here with `permanent` set,
 * which today means SMTP. Resend answers a request, not a mailbox, so a Resend failure is
 * recorded as an outcome unknown and never cleans or suppresses the address.
 */
export async function applyDeliveryOutcome(result: DeliveryAttemptResult): Promise<void> {
  const followUp = deliveryFollowUp(result)
  if (followUp.suppress) await suppressEmail(result.email, "bounced")
  if (followUp.contactStatus) await markContactsCleaned(result.email)
}