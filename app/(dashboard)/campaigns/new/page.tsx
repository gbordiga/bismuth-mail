import { CampaignCompose } from "@/components/newsletter-editor"
import { CampaignWorkspace } from "@/components/campaign-workspace"

export default function NewCampaignPage() {
  return (
    <CampaignWorkspace campaignId={null}>
      <CampaignCompose campaignId={null} />
    </CampaignWorkspace>
  )
}
