import { db, type Contact, type EmailList, type Newsletter, type Sender, type SmtpConfig } from "@/lib/db"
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

export async function resolveCampaignRecipients(listIds: number[]): Promise<Contact[]> {
  return getUniqueActiveContacts(listIds)
}

export async function countCampaignRecipients(listIds: number[]): Promise<number> {
  const contacts = await resolveCampaignRecipients(listIds)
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
      utmEnabled: input.utmEnabled !== undefined ? input.utmEnabled : (existing?.utmEnabled ?? false),
    })
    return input.id
  }

  const id = await db.newsletters.add({
    ...core,
    preheader: input.preheader ?? "",
    utmEnabled: input.utmEnabled ?? false,
    status: "draft",
    sentAt: null,
    createdAt: new Date(),
  })
  if (id == null) throw new Error("Could not save campaign")
  return id
}
