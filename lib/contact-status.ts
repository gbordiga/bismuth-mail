/**
 * Contact lifecycle. Mailchimp exposes the same five states, and the difference matters for
 * delivery: only `subscribed` may receive a campaign. `pending` is a double opt-in that has
 * not been confirmed — and with no relay there is no confirmation link, so this app can only
 * import it and never resolve it. `cleaned` is a hard bounce, `archived` is a person the
 * operator shelved.
 *
 * The boolean `Contact.unsubscribed` stays the on-disk truth for pre-v12 rows, so the status
 * is always read through `effectiveContactStatus` instead of the raw field.
 */
export type ContactStatus = "subscribed" | "pending" | "unsubscribed" | "cleaned" | "archived"

export const CONTACT_STATUSES: readonly ContactStatus[] = [
  "subscribed",
  "pending",
  "unsubscribed",
  "cleaned",
  "archived",
]

export const CONTACT_STATUS_LABELS: Record<ContactStatus, string> = {
  subscribed: "Subscribed",
  pending: "Pending",
  unsubscribed: "Unsubscribed",
  cleaned: "Suspended",
  archived: "Archived",
}

/**
 * What each state means for an operator. `pending` is called out because there is no relay and
 * no confirmation URL, so nothing in this app can ever move an address out of it: it can only
 * arrive by import and leave by hand.
 */
export const CONTACT_STATUS_HINTS: Record<ContactStatus, string> = {
  subscribed: "Receives campaigns.",
  pending: "Imported as unconfirmed. Not locally confirmable — mark it subscribed by hand once you have the opt-in.",
  unsubscribed: "Asked to stop. Also on the global suppression list.",
  cleaned: "Not mailed. The reason is stored on the suppression list.",
  archived: "Shelved. Not mailed, but still reachable if restored.",
}

export interface ContactStatusInput {
  status?: ContactStatus | null
  unsubscribed?: boolean
}

export function isContactStatus(value: unknown): value is ContactStatus {
  return typeof value === "string" && (CONTACT_STATUSES as readonly string[]).includes(value)
}

export function contactStatusFromUnsubscribed(unsubscribed: boolean): ContactStatus {
  return unsubscribed ? "unsubscribed" : "subscribed"
}

export function effectiveContactStatus(contact: ContactStatusInput): ContactStatus {
  if (isContactStatus(contact.status)) return contact.status
  return contactStatusFromUnsubscribed(Boolean(contact.unsubscribed))
}

/** `unsubscribed` mirrors the boolean so older code keeps reading the same answer. */
export function unsubscribedFromStatus(status: ContactStatus): boolean {
  return status === "unsubscribed"
}

export function isSendableStatus(status: ContactStatus): boolean {
  return status === "subscribed"
}

export function isSendableContact(contact: ContactStatusInput): boolean {
  return isSendableStatus(effectiveContactStatus(contact))
}

/**
 * Reads a status label from a file or a form. Mailchimp's exports write the same words, and a
 * few of its API values ("transactional") have no local equivalent.
 */
export function parseContactStatus(value: string | undefined | null): ContactStatus | null {
  const normalized = (value ?? "").trim().toLowerCase()
  if (!normalized) return null
  if (isContactStatus(normalized)) return normalized
  // A transactional address exists in Mailchimp but may not receive campaigns, so it is kept
  // out of the sendable audience without being recorded as an unsubscribe.
  if (normalized === "transactional") return "archived"
  return null
}

export function contactStatusLabel(status: ContactStatus): string {
  return CONTACT_STATUS_LABELS[status]
}
