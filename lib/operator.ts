import { effectiveContactStatus, type ContactStatus } from "@/lib/contact-status"
import type { TemplateMode } from "@/lib/db"

export function copyName(name: string): string {
  const trimmed = name.trim() || "Untitled"
  return `${trimmed} (copy)`
}

export function matchesQuery(query: string, ...fields: Array<string | null | undefined>): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return fields.some((field) => (field ?? "").toLowerCase().includes(needle))
}

export function filterByQuery<T>(
  items: T[],
  query: string,
  getFields: (item: T) => Array<string | null | undefined>,
): T[] {
  return items.filter((item) => matchesQuery(query, ...getFields(item)))
}

export function filterCampaigns<T extends { id?: number; name: string; subject: string }>(
  campaigns: T[],
  query: string,
  selectedId?: number | null,
): T[] {
  const filtered = filterByQuery(campaigns, query, (campaign) => [campaign.subject, campaign.name])
  if (selectedId == null || filtered.some((campaign) => campaign.id === selectedId)) {
    return filtered
  }
  const selected = campaigns.find((campaign) => campaign.id === selectedId)
  return selected ? [selected, ...filtered] : filtered
}

export type SendLogFilter = "all" | "sent" | "failed"

export function filterSendLogs<
  T extends { status: string; contactEmail: string; contactName: string; error?: string; errorDetail?: string },
>(logs: T[], filter: SendLogFilter, query: string): T[] {
  return logs.filter((log) => {
    if (filter === "sent" && log.status !== "sent") return false
    if (filter === "failed" && log.status !== "failed") return false
    return matchesQuery(query, log.contactEmail, log.contactName, log.error, log.errorDetail)
  })
}

export type SubscriptionFilter = "all" | "subscribed" | "pending" | "unsubscribed" | "cleaned" | "archived"

export function filterContacts<
  T extends { email: string; firstName: string; lastName: string; unsubscribed: boolean; status?: ContactStatus },
>(contacts: T[], query: string, subscription: SubscriptionFilter): T[] {
  return contacts.filter((contact) => {
    // `unsubscribed` stays the on-disk truth for pre-v12 rows, so the status is always read
    // through `effectiveContactStatus` rather than the raw field.
    if (subscription !== "all" && effectiveContactStatus(contact) !== subscription) return false
    return matchesQuery(query, contact.email, contact.firstName, contact.lastName)
  })
}

export function isSendReady(flags: {
  senderReady: boolean
  smtpReady: boolean
  listsReady: boolean
  hasRecipients: boolean
  subjectReady: boolean
  /** Absent means no segment is attached, which is always a usable audience. */
  segmentReady?: boolean
}): boolean {
  return (
    flags.senderReady &&
    flags.smtpReady &&
    flags.listsReady &&
    flags.hasRecipients &&
    flags.subjectReady &&
    flags.segmentReady !== false
  )
}

export type CampaignDraftFields = {
  name: string
  subject: string
  preheader: string
  senderId: number | null
  listIds: number[]
  segmentId?: number | null
  templateMode?: TemplateMode
  utmEnabled: boolean
  /** The stored envelope, already serialized deterministically by `serializeStoredContent`. */
  contentJson: string
}

export function campaignDraftSnapshot(draft: CampaignDraftFields): string {
  return JSON.stringify({
    name: draft.name,
    subject: draft.subject,
    preheader: draft.preheader ?? "",
    senderId: draft.senderId,
    listIds: draft.listIds,
    segmentId: draft.segmentId ?? null,
    templateMode: draft.templateMode ?? "document",
    utmEnabled: draft.utmEnabled ?? false,
    contentJson: draft.contentJson,
  })
}

export function isCampaignDraftDirty(current: CampaignDraftFields, baseline: string): boolean {
  return campaignDraftSnapshot(current) !== baseline
}

export function canPersistCampaignDraft(draft: Pick<CampaignDraftFields, "name" | "subject">): boolean {
  return draft.subject.trim().length > 0 || draft.name.trim().length > 0
}

export type CampaignLeaveAction = "close" | "save" | "confirm"

export function campaignLeaveAction(isDirty: boolean, canPersist: boolean): CampaignLeaveAction {
  if (!isDirty) return "close"
  if (canPersist) return "save"
  return "confirm"
}

export type CampaignPhase = "compose" | "send" | "logs"

export function campaignDefaultPhase(
  _status: "draft" | "sending" | "sent" | "sent_with_errors",
): CampaignPhase {
  return "compose"
}

export function campaignListPath(): string {
  return "/campaigns"
}

export function campaignNewPath(): string {
  return "/campaigns/new"
}

export function campaignWorkspacePath(id: number): string {
  return `/campaigns/${id}`
}

export function campaignPhasePath(id: number, phase: CampaignPhase): string {
  return `/campaigns/${id}/${phase}`
}

export function parseCampaignId(raw: string): number | null {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}
