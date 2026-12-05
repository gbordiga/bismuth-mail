import { filterContactsBySegment, type SegmentCriteria } from "@/lib/audience"
import { db, type Contact, type EmailList, type Newsletter, type Segment, type Sender, type SmtpConfig } from "@/lib/db"
import { normalizeEmail } from "@/lib/email"
import { getSuppressedEmailSet } from "@/lib/repositories/suppression-repository"
import { loadSendLogsByNewsletter } from "@/lib/repositories/send-log-repository"

export interface SendCampaignData {
  newsletters: Newsletter[]
  senders: Sender[]
  smtpConfigs: SmtpConfig[]
  lists: EmailList[]
}

export { loadSendLogsByNewsletter }

export async function loadSendCampaignData(): Promise<SendCampaignData> {
  const [newsletters, senders, smtpConfigs, lists] = await Promise.all([
    db.newsletters.orderBy("createdAt").reverse().toArray(),
    db.senders.toArray(),
    db.smtpConfigs.toArray(),
    db.emailLists.toArray(),
  ])

  return { newsletters, senders, smtpConfigs, lists }
}

export async function getUniqueActiveContacts(listIds: number[]): Promise<Contact[]> {
  const allContacts: Contact[] = []
  const seenEmails = new Set<string>()
  const suppressed = await getSuppressedEmailSet()

  for (const listId of listIds) {
    const contactsInList = await db.contacts
      .where("listId")
      .equals(listId)
      .filter((contact) => !contact.unsubscribed)
      .toArray()

    for (const contact of contactsInList) {
      const normalizedEmail = contact.email.trim().toLowerCase()
      if (seenEmails.has(normalizedEmail) || suppressed.has(normalizedEmail)) continue
      seenEmails.add(normalizedEmail)
      allContacts.push(contact)
    }
  }

  return allContacts
}

export async function countUniqueActiveRecipients(listIds: number[]): Promise<number> {
  const contacts = await getUniqueActiveContacts(listIds)
  return contacts.length
}

function segmentCriteria(segment: Segment): SegmentCriteria {
  const op = segment.fieldCondition?.op
  const fieldCondition =
    segment.fieldCondition && segment.fieldCondition.name.trim() && (op === "equals" || op === "contains")
      ? { name: segment.fieldCondition.name, op, value: segment.fieldCondition.value ?? "" }
      : undefined
  return {
    listIds: Array.isArray(segment.listIds) ? segment.listIds : [],
    tags: Array.isArray(segment.tags) ? segment.tags : [],
    tagMatch: segment.tagMatch === "all" ? "all" : "any",
    subscription: segment.subscription === "any" ? "any" : "subscribed",
    fieldCondition,
  }
}

export async function resolveCampaignRecipients(listIds: number[], segmentId: number | null): Promise<Contact[]> {
  const contacts = await getUniqueActiveContacts(listIds)
  if (segmentId == null) return contacts

  const segment = await db.segments.get(segmentId)
  if (!segment) return contacts

  const criteria = segmentCriteria(segment)
  const emails = contacts.map((contact) => normalizeEmail(contact.email))
  const tagRows = emails.length > 0 ? await db.contactTags.where("email").anyOf(emails).toArray() : []
  const tagsByEmail = new Map<string, string[]>()
  for (const row of tagRows) {
    const tags = tagsByEmail.get(row.email) ?? []
    tags.push(row.tag)
    tagsByEmail.set(row.email, tags)
  }

  const membership = new Map<string, number[]>()
  if (criteria.listIds.length > 0 && emails.length > 0) {
    const universe = new Set(listIds)
    const rows = await db.contacts.where("email").anyOf(emails).toArray()
    for (const row of rows) {
      if (!universe.has(row.listId)) continue
      const email = normalizeEmail(row.email)
      const lists = membership.get(email) ?? []
      if (!lists.includes(row.listId)) lists.push(row.listId)
      membership.set(email, lists)
    }
  }

  return filterContactsBySegment(
    contacts.map((contact) => ({
      ...contact,
      membershipListIds: membership.get(normalizeEmail(contact.email)) ?? [contact.listId],
    })),
    tagsByEmail,
    criteria,
  )
}

export async function countCampaignRecipients(listIds: number[], segmentId: number | null): Promise<number> {
  const contacts = await resolveCampaignRecipients(listIds, segmentId)
  return contacts.length
}

export async function saveCampaignDraft(input: {
  id?: number
  name: string
  subject: string
  htmlContent: string
  senderId: number | null
  listIds: number[]
  preheader?: string
  segmentId?: number | null
  utmEnabled?: boolean
}): Promise<number> {
  const core = {
    name: input.name,
    subject: input.subject,
    htmlContent: input.htmlContent,
    senderId: input.senderId,
    listIds: input.listIds,
  }

  if (input.id != null) {
    const existing = await db.newsletters.get(input.id)
    await db.newsletters.update(input.id, {
      ...core,
      preheader: input.preheader !== undefined ? input.preheader : (existing?.preheader ?? ""),
      segmentId: input.segmentId !== undefined ? input.segmentId : (existing?.segmentId ?? null),
      utmEnabled: input.utmEnabled !== undefined ? input.utmEnabled : (existing?.utmEnabled ?? false),
    })
    return input.id
  }

  const id = await db.newsletters.add({
    ...core,
    preheader: input.preheader ?? "",
    segmentId: input.segmentId ?? null,
    utmEnabled: input.utmEnabled ?? false,
    status: "draft",
    sentAt: null,
    createdAt: new Date(),
  })
  if (id == null) throw new Error("Could not save campaign")
  return id
}
