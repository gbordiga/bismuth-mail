"use client"

import { useParams, useRouter } from "next/navigation"
import { useEffect } from "react"
import { campaignListPath, campaignPhasePath, parseCampaignId } from "@/lib/operator"

export default function CampaignSendRedirectPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const campaignId = parseCampaignId(String(params.id ?? ""))

  useEffect(() => {
    if (campaignId == null) {
      router.replace(campaignListPath())
      return
    }
    router.replace(campaignPhasePath(campaignId, "compose"))
  }, [campaignId, router])

  return <p className="text-sm text-muted-foreground">Opening message…</p>
}
