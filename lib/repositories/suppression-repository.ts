import { db, type SuppressedEmail } from "@/lib/db"
import { normalizeEmail } from "@/lib/email"
import { normalizeSuppressionReason, preferredSuppressionReason, type SuppressionReason } from "@/lib/suppression"

export async function getSuppressedEmailSet(): Promise<Set<string>> {
  const rows = await db.suppressedEmails.toArray()
  return new Set(rows.map((row) => row.email))
}

export async function listSuppressedEmails(): Promise<SuppressedEmail[]> {
  return db.suppressedEmails.orderBy("createdAt").reverse().toArray()
}

/**
 * Adds an address to the global do-not-send list, or strengthens the reason already recorded.
 * The reason is a precedence ladder rather than a race: an unsubscribe is never overwritten by
 * a later bounce, and a bounce is upgraded when the person unsubscribes or an operator blocks
 * them by hand.
 */
export async function suppressEmail(email: string, reason: SuppressionReason): Promise<void> {
  const normalized = normalizeEmail(email)
  const existing = await db.suppressedEmails.where("email").equals(normalized).first()
  if (!existing) {
    await db.suppressedEmails.add({
      email: normalized,
      reason,
      createdAt: new Date(),
    })
    return
  }
  const current = normalizeSuppressionReason(existing.reason)
  const next = preferredSuppressionReason(current, reason)
  if (next !== current && existing.id != null) {
    await db.suppressedEmails.update(existing.id, { reason: next })
  }
}

export async function unsuppressEmail(email: string): Promise<void> {
  const normalized = normalizeEmail(email)
  await db.suppressedEmails.where("email").equals(normalized).delete()
}

export async function setEmailSubscription(email: string, unsubscribed: boolean): Promise<void> {
  const normalized = normalizeEmail(email)
  const contacts = await db.contacts.filter((contact) => contact.email === normalized).toArray()

  await Promise.all(
    contacts.map((contact) => {
      if (contact.id == null) return Promise.resolve()
      // Both fields move together: `unsubscribed` stays the on-disk truth older code reads,
      // and `status` is what the audience and the lists UI reason about.
      return db.contacts.update(contact.id, {
        unsubscribed,
        status: unsubscribed ? "unsubscribed" : "subscribed",
      })
    }),
  )

  if (unsubscribed) {
    await suppressEmail(normalized, "unsubscribed")
  } else {
    await unsuppressEmail(normalized)
  }
}
