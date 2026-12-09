import { db } from "@/lib/db"
import { effectiveContactStatus, unsubscribedFromStatus, type ContactStatus } from "@/lib/contact-status"
import { normalizeEmail } from "@/lib/email"

/**
 * Status changes go through here so `unsubscribed` and `status` can never disagree. The
 * boolean is the pre-v12 field several call sites still read, so it is written alongside.
 */
export async function setContactStatusForEmail(email: string, status: ContactStatus): Promise<number> {
  const normalized = normalizeEmail(email)
  const contacts = await db.contacts.filter((contact) => normalizeEmail(contact.email) === normalized).toArray()
  let updated = 0
  for (const contact of contacts) {
    if (contact.id == null) continue
    if (effectiveContactStatus(contact) === status) continue
    await db.contacts.update(contact.id, { status, unsubscribed: unsubscribedFromStatus(status) })
    updated++
  }
  return updated
}

export async function setContactStatusByIds(ids: readonly number[], status: ContactStatus): Promise<number> {
  const unsubscribed = unsubscribedFromStatus(status)
  for (const id of ids) {
    await db.contacts.update(id, { status, unsubscribed })
  }
  return ids.length
}

/**
 * A hard bounce is a property of the address, not of one list membership: every copy of that
 * email is marked cleaned, which also removes it from the sendable audience.
 */
export async function markContactsCleaned(email: string): Promise<number> {
  return setContactStatusForEmail(email, "cleaned")
}
