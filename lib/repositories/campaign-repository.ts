import { db, type Contact, type EmailList, type Newsletter, type Sender, type SmtpConfig } from "@/lib/db"
import { isSendableContact } from "@/lib/contact-status"
import { getSuppressedEmailSet } from "@/lib/repositories/suppression-repository"
import { loadSendLogsForRun, loadSendLogsByNewsletter } from "@/lib/repositories/send-log-repository"
import { loadSegmentContext, loadSegmentDefinition } from "@/lib/repositories/segment-repository"
import { evaluateSegment, type SegmentSubject } from "@/lib/segments"
import { normalizeEmail } from "@/lib/email"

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

export interface RecipientOptions {
  /** Narrows the lists with a stored segment. `null` or absent sends to the lists unfiltered. */
  segmentId?: number | null
  /** The campaign whose delivery history `campaignSent` / `campaignNotSent` read. */
  newsletterId?: number | null
  /** Which run counts as "already sent"; defaults to the campaign's current run. */
  run?: number | null
}

function segmentSubject(contact: Contact): SegmentSubject {
  return {
    email: normalizeEmail(contact.email),
    listId: contact.listId,
    subscribedAt: contact.subscribedAt ?? null,
    customData: contact.customData ?? {},
    status: contact.status,
    unsubscribed: contact.unsubscribed,
  }
}

async function sentEmailsFor(options: RecipientOptions): Promise<Set<string>> {
  if (options.newsletterId == null) return new Set()
  let run = options.run
  if (run == null) {
    const campaign = await db.newsletters.get(options.newsletterId)
    if (!campaign) return new Set()
    run = campaign.run ?? 0
  }
  const logs = await loadSendLogsForRun(options.newsletterId, run)
  return new Set(logs.map((log) => normalizeEmail(log.contactEmail)))
}

async function applySegment(contacts: Contact[], options: RecipientOptions): Promise<Contact[]> {
  if (options.segmentId == null) return contacts
  const definition = await loadSegmentDefinition(options.segmentId)
  if (!definition) return contacts
  const ctx = await loadSegmentContext(
    contacts.map((contact) => contact.email),
    await sentEmailsFor(options),
  )
  return contacts.filter((contact) => evaluateSegment(definition, segmentSubject(contact), ctx))
}

/**
 * Active contacts on the given lists. "Active" is the sendable status only: pending
 * confirmations, hard bounces and archived people stay out of the audience. Suppressed
 * addresses are removed last, because a suppression outranks a contact row in any state.
 */
export async function getUniqueActiveContacts(listIds: number[], options: RecipientOptions = {}): Promise<Contact[]> {
  const allContacts: Contact[] = []
  const seenEmails = new Set<string>()
  const suppressed = await getSuppressedEmailSet()

  for (const listId of listIds) {
    const contactsInList = await db.contacts
      .where("listId")
      .equals(listId)
      .filter((contact) => isSendableContact(contact))
      .toArray()

    for (const contact of contactsInList) {
      const normalizedEmail = normalizeEmail(contact.email)
      if (seenEmails.has(normalizedEmail) || suppressed.has(normalizedEmail)) continue
      seenEmails.add(normalizedEmail)
      allContacts.push(contact)
    }
  }

  return applySegment(allContacts, options)
}

export async function countUniqueActiveRecipients(listIds: number[], options: RecipientOptions = {}): Promise<number> {
  const contacts = await getUniqueActiveContacts(listIds, options)
  return contacts.length
}

export async function resolveCampaignRecipients(
  listIds: number[],
  options: RecipientOptions = {},
): Promise<Contact[]> {
  return getUniqueActiveContacts(listIds, options)
}

export async function countCampaignRecipients(listIds: number[], options: RecipientOptions = {}): Promise<number> {
  const contacts = await resolveCampaignRecipients(listIds, options)
  return contacts.length
}

/** Resolves a campaign's audience the way the send path does, segment included. */
export async function resolveNewsletterRecipients(newsletter: Newsletter, run?: number): Promise<Contact[]> {
  return resolveCampaignRecipients(newsletter.listIds, {
    segmentId: newsletter.segmentId ?? null,
    newsletterId: newsletter.id ?? null,
    run: run ?? newsletter.run ?? 0,
  })
}

export async function saveCampaignDraft(input: {
  id?: number
  name: string
  subject: string
  /** The authored envelope, already serialized deterministically. */
  contentJson: string
  /** Only meaningful in `html` mode: the operator's whole document. */
  htmlContent?: string
  senderId: number | null
  listIds: number[]
  segmentId?: number | null
  templateMode?: Newsletter["templateMode"]
  preheader?: string
  utmEnabled?: boolean
}): Promise<number> {
  const mode = input.templateMode ?? "document"
  const core = {
    name: input.name,
    subject: input.subject,
    // A document campaign keeps `htmlContent` empty: writing block JSON there is what the
    // document model replaces.
    htmlContent: mode === "html" ? (input.htmlContent ?? "") : "",
    contentJson: mode === "document" ? input.contentJson : "",
    senderId: input.senderId,
    listIds: input.listIds,
  }

  if (input.id != null) {
    const existing = await db.newsletters.get(input.id)
    await db.newsletters.update(input.id, {
      ...core,
      preheader: input.preheader !== undefined ? input.preheader : (existing?.preheader ?? ""),
      utmEnabled: input.utmEnabled !== undefined ? input.utmEnabled : (existing?.utmEnabled ?? false),
      segmentId: input.segmentId !== undefined ? input.segmentId : (existing?.segmentId ?? null),
      templateMode: input.templateMode !== undefined ? input.templateMode : (existing?.templateMode ?? "document"),
    })
    return input.id
  }

  const id = await db.newsletters.add({
    ...core,
    preheader: input.preheader ?? "",
    utmEnabled: input.utmEnabled ?? false,
    segmentId: input.segmentId ?? null,
    templateMode: mode,
    status: "draft",
    run: 0,
    sentAt: null,
    createdAt: new Date(),
  })
  if (id == null) throw new Error("Could not save campaign")
  return id
}
