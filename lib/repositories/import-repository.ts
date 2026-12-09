import { db, type Contact } from "@/lib/db"
import { addTagsToEmails } from "@/lib/repositories/tag-repository"
import { suppressEmail } from "@/lib/repositories/suppression-repository"
import type { ContactImportUpdate, ContactTagAssignment, ImportOutcome } from "@/lib/import-contacts"
import { normalizeEmail } from "@/lib/email"

/**
 * Writes an import plan's outcome. The contact rows, the tags and the global suppressions land
 * together so an import cannot write a status without the suppression that belongs with it —
 * the pairing is decided in `buildImportOutcome` and applied here, once, for both file formats.
 */
export async function applyImportOutcome(
  outcome: ImportOutcome,
  tags: readonly ContactTagAssignment[] = [],
): Promise<{ imported: number; suppressed: number }> {
  if (outcome.contacts.length > 0) {
    await db.contacts.bulkAdd(outcome.contacts)
  }
  for (const assignment of tags) {
    await addTagsToEmails([assignment.email], assignment.tags)
  }
  for (const row of outcome.suppressions) {
    await suppressEmail(row.email, row.reason)
  }
  return { imported: outcome.contacts.length, suppressed: outcome.suppressions.length }
}

/**
 * Applies the updates an import's upsert mode allows to contacts that were already on the list.
 *
 * One function for both files: the mode already decided *which* keys may be written, and this
 * only has to put them down. Tags stay additive — an import has no way to say "this contact has
 * no tags", so it never removes one.
 */
export async function applyImportUpdates(
  listId: number,
  updates: readonly ContactImportUpdate[],
): Promise<{ updated: number }> {
  if (updates.length === 0) return { updated: 0 }
  const contacts = await db.contacts.where("listId").equals(listId).toArray()
  const byEmail = new Map<string, typeof contacts>()
  for (const contact of contacts) {
    const email = normalizeEmail(contact.email)
    const bucket = byEmail.get(email) ?? []
    bucket.push(contact)
    byEmail.set(email, bucket)
  }

  let updated = 0
  for (const update of updates) {
    const email = normalizeEmail(update.email)
    for (const contact of byEmail.get(email) ?? []) {
      if (contact.id == null) continue
      const patch: Partial<Contact> = {}
      if (Object.keys(update.customData).length > 0) {
        // Existing keys the mode refused to write keep their value, so a merge is required
        // rather than a replacement of the whole record.
        patch.customData = { ...(contact.customData ?? {}), ...update.customData }
      }
      if (update.firstName !== undefined) patch.firstName = update.firstName
      if (update.lastName !== undefined) patch.lastName = update.lastName
      if (Object.keys(patch).length === 0) continue
      await db.contacts.update(contact.id, patch)
      updated++
    }
  }

  // Tags live on the address, not on the list row, so they are written even when no contact row
  // needed a change — and only for the addresses this import was allowed to touch.
  for (const update of updates) {
    if (update.tags.length > 0) await addTagsToEmails([update.email], update.tags)
  }
  return { updated }
}
