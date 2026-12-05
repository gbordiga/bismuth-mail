import Dexie from "dexie"
import { db } from "@/lib/db"
import { normalizeEmail } from "@/lib/email"
import { normalizeTag, parseTagsCell } from "@/lib/tags"

function uniqueEmails(emails: readonly string[]): string[] {
  return [...new Set(emails.map((email) => normalizeEmail(email)).filter(Boolean))]
}

export async function listTagsByEmail(emails: readonly string[]): Promise<Map<string, string[]>> {
  const normalized = uniqueEmails(emails)
  const result = new Map<string, string[]>()
  if (normalized.length === 0) return result

  const rows = await db.contactTags.where("email").anyOf(normalized).toArray()
  const grouped = new Map<string, { tag: string; createdAt: Date | string }[]>()
  for (const row of rows) {
    const list = grouped.get(row.email) ?? []
    list.push({ tag: row.tag, createdAt: row.createdAt })
    grouped.set(row.email, list)
  }

  for (const [email, list] of grouped) {
    list.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))
    result.set(
      email,
      parseTagsCell(list.map((item) => item.tag).join(";")),
    )
  }
  return result
}

export async function addTagToEmails(emails: readonly string[], tag: string): Promise<void> {
  const clean = normalizeTag(tag)
  if (!clean) return
  const key = clean.toLowerCase()

  for (const email of uniqueEmails(emails)) {
    const rows = await db.contactTags.where("email").equals(email).toArray()
    if (rows.some((row) => row.tag.trim().toLowerCase() === key)) continue
    try {
      await db.contactTags.add({ email, tag: clean, createdAt: new Date() })
    } catch (error) {
      if (error instanceof Dexie.ConstraintError) continue
      throw error
    }
  }
}

export async function addTagsToEmails(emails: readonly string[], tags: readonly string[]): Promise<void> {
  for (const tag of parseTagsCell(tags.join(";"))) {
    await addTagToEmails(emails, tag)
  }
}

export async function removeTagFromEmails(emails: readonly string[], tag: string): Promise<void> {
  const key = normalizeTag(tag).toLowerCase()
  if (!key) return

  for (const email of uniqueEmails(emails)) {
    const rows = await db.contactTags.where("email").equals(email).toArray()
    const ids = rows
      .filter((row) => row.id != null && row.tag.trim().toLowerCase() === key)
      .map((row) => row.id!)
    if (ids.length > 0) await db.contactTags.bulkDelete(ids)
  }
}

export async function countOtherLists(listId: number, emails: readonly string[]): Promise<Map<string, number>> {
  const normalized = uniqueEmails(emails)
  const counts = new Map<string, number>()
  if (normalized.length === 0) return counts

  const rows = await db.contacts.where("email").anyOf(normalized).toArray()
  const listsByEmail = new Map<string, Set<number>>()
  for (const row of rows) {
    const email = normalizeEmail(row.email)
    const lists = listsByEmail.get(email) ?? new Set<number>()
    lists.add(row.listId)
    listsByEmail.set(email, lists)
  }

  for (const [email, lists] of listsByEmail) {
    lists.delete(listId)
    if (lists.size > 0) counts.set(email, lists.size)
  }
  return counts
}
