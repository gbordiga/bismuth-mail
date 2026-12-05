import { buildFullHtml, type EditorBlock } from "@/lib/email-builder"
import { SAMPLE_MERGE_CONTACT, replaceMergeFields, type MergeContact } from "@/lib/merge-fields"
import { applyUtm } from "@/lib/utm"

export function parseCampaignBlocks(htmlContent: string): EditorBlock[] {
  try {
    return JSON.parse(htmlContent) as EditorBlock[]
  } catch {
    return [{ id: "raw", type: "html", content: htmlContent, props: {} }]
  }
}

export function buildUnsubscribeMailto(unsubscribeEmail: string, recipientEmail: string): string {
  return `mailto:${unsubscribeEmail}?subject=${encodeURIComponent("UNSUBSCRIBE")}&body=${encodeURIComponent(`Please remove ${recipientEmail} from this mailing list.`)}`
}

export interface CampaignRenderInput {
  blocks: EditorBlock[]
  signature: string
  unsubscribeHref: string
  contact: MergeContact
  preheader?: string
  postalAddress?: string
  preview?: boolean
  utmEnabled?: boolean
  campaignName?: string
}

export function renderCampaignHtml(input: CampaignRenderInput): string {
  const html = buildFullHtml(input.blocks, input.signature, input.unsubscribeHref, {
    preview: input.preview ?? false,
    preheader: input.preheader ?? "",
    postalAddress: input.postalAddress ?? "",
  })
  const merged = replaceMergeFields(html, input.contact)
  if (!input.utmEnabled) return merged
  return applyUtm(merged, input.campaignName ?? "", input.unsubscribeHref)
}

export function buildCampaignPreviewHtml(args: {
  blocks: EditorBlock[]
  signature: string
  unsubscribeEmail: string
  contact?: MergeContact
  preheader?: string
  postalAddress?: string
  utmEnabled?: boolean
  campaignName?: string
}): string {
  const contact = args.contact ?? SAMPLE_MERGE_CONTACT
  return renderCampaignHtml({
    blocks: args.blocks,
    signature: args.signature,
    unsubscribeHref: buildUnsubscribeMailto(args.unsubscribeEmail, contact.email),
    contact,
    preheader: args.preheader,
    postalAddress: args.postalAddress,
    utmEnabled: args.utmEnabled,
    campaignName: args.campaignName,
    preview: true,
  })
}

export function buildCampaignPreviewSubject(subject: string, contact?: MergeContact): string {
  return replaceMergeFields(subject, contact ?? SAMPLE_MERGE_CONTACT, { escape: false })
}

export function buildCampaignPreviewPreheader(preheader: string, contact?: MergeContact): string {
  return replaceMergeFields(preheader, contact ?? SAMPLE_MERGE_CONTACT, { escape: false })
}
