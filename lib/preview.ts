import { buildEmailShell } from "@/lib/email-shell"
import { serializeEmailBody } from "@/lib/email-serialize"
import type { EmailDocument, StoredContent } from "@/lib/email-document"
import { buildTemplateHtml } from "@/lib/html-template"
import { SAMPLE_MERGE_CONTACT, replaceMergeFields, type MergeContact } from "@/lib/merge-fields"
import { applyUtm } from "@/lib/utm"

export function buildUnsubscribeMailto(unsubscribeEmail: string, recipientEmail: string): string {
  return `mailto:${unsubscribeEmail}?subject=${encodeURIComponent("UNSUBSCRIBE")}&body=${encodeURIComponent(`Please remove ${recipientEmail} from this mailing list.`)}`
}

export type CampaignMode = "document" | "html"

export interface CampaignRenderInput {
  content: StoredContent
  signature: string
  unsubscribeHref: string
  contact: MergeContact
  preheader?: string
  postalAddress?: string
  /** `false` is the send path: uploaded images become `cid:` references. */
  preview?: boolean
  utmEnabled?: boolean
  campaignName?: string
  /** In `html` mode `content` is ignored and `templateHtml` is rendered instead. */
  templateMode?: CampaignMode
  templateHtml?: string
}

export function renderCampaignHtml(input: CampaignRenderInput): string {
  const html =
    input.templateMode === "html"
      ? buildTemplateHtml(input.templateHtml ?? "", {
          unsubscribeUrl: input.unsubscribeHref,
          preheader: input.preheader ?? "",
          postalAddress: input.postalAddress ?? "",
          campaignName: input.campaignName ?? "",
        })
      : buildEmailShell(serializeEmailBody(input.content.document, { cidMode: !(input.preview ?? false) }).html, {
          preheader: input.preheader ?? "",
          signature: input.signature,
          unsubscribeHref: input.unsubscribeHref,
          postalAddress: input.postalAddress ?? "",
        })
  // Merge fields come after the template placeholders so a contact's own data can never be
  // read as one of the operator's placeholders.
  const merged = replaceMergeFields(html, input.contact)
  if (!input.utmEnabled) return merged
  return applyUtm(merged, input.campaignName ?? "", input.unsubscribeHref)
}

export function buildCampaignPreviewHtml(args: {
  content: StoredContent
  signature: string
  unsubscribeEmail: string
  contact?: MergeContact
  preheader?: string
  postalAddress?: string
  utmEnabled?: boolean
  campaignName?: string
  templateMode?: CampaignMode
  templateHtml?: string
}): string {
  const contact = args.contact ?? SAMPLE_MERGE_CONTACT
  return renderCampaignHtml({
    content: args.content,
    signature: args.signature,
    unsubscribeHref: buildUnsubscribeMailto(args.unsubscribeEmail, contact.email),
    contact,
    preheader: args.preheader,
    postalAddress: args.postalAddress,
    utmEnabled: args.utmEnabled,
    campaignName: args.campaignName,
    preview: true,
    templateMode: args.templateMode,
    templateHtml: args.templateHtml,
  })
}

/** The merge tokens the serializer found split across nodes, so the composer can warn. */
export function campaignDocumentWarnings(document: EmailDocument): string[] {
  return serializeEmailBody(document, { cidMode: false }).warnings
}

export function buildCampaignPreviewSubject(subject: string, contact?: MergeContact): string {
  return replaceMergeFields(subject, contact ?? SAMPLE_MERGE_CONTACT, { escape: false })
}

export function buildCampaignPreviewPreheader(preheader: string, contact?: MergeContact): string {
  return replaceMergeFields(preheader, contact ?? SAMPLE_MERGE_CONTACT, { escape: false })
}
