"use client"

import { useEffect, useState, type MouseEvent, type ReactNode } from "react"
import { useRouter } from "@/components/router-compat"
import { liveQuery } from "dexie"
import { CampaignLeaveProvider, useCampaignLeave } from "@/components/campaign-leave-context"
import { CampaignStatusBadge } from "@/components/campaign-status-badge"
import { Page, PageHeader } from "@/components/page-layout"
import { db, type Newsletter } from "@/lib/db"
import { campaignListPath } from "@/lib/operator"

export function CampaignWorkspace({
  campaignId,
  children,
  backHref,
  backLabel = "Mail",
  title,
  fill = false,
}: {
  campaignId: number | null
  children: ReactNode
  backHref?: string
  backLabel?: string
  title?: ReactNode
  fill?: boolean
}) {
  return (
    <CampaignLeaveProvider>
      <CampaignWorkspaceChrome
        campaignId={campaignId}
        backHref={backHref}
        backLabel={backLabel}
        title={title}
        fill={fill}
      >
        {children}
      </CampaignWorkspaceChrome>
    </CampaignLeaveProvider>
  )
}

function CampaignWorkspaceChrome({
  campaignId,
  children,
  backHref,
  backLabel,
  title,
  fill,
}: {
  campaignId: number | null
  children: ReactNode
  backHref?: string
  backLabel: string
  title?: ReactNode
  fill: boolean
}) {
  const router = useRouter()
  const { hasLeaveGuard, tryLeave } = useCampaignLeave()
  const [campaign, setCampaign] = useState<Newsletter | null>(null)
  const resolvedBack = backHref ?? campaignListPath()

  useEffect(() => {
    if (campaignId == null) return
    const subscription = liveQuery(() => db.newsletters.get(campaignId)).subscribe({
      next: (row) => setCampaign(row ?? null),
    })
    return () => subscription.unsubscribe()
  }, [campaignId])

  function handleGuardedNav(event: MouseEvent<HTMLAnchorElement | HTMLButtonElement>, href: string) {
    if (!hasLeaveGuard) return
    event.preventDefault()
    void tryLeave().then((ok) => {
      if (ok) router.push(href)
    })
  }

  return (
    <Page className={fill ? "h-full min-h-0 w-full overflow-hidden" : "w-full"}>
      <PageHeader
        title={title}
        meta={
          campaign && campaign.status !== "draft" ? <CampaignStatusBadge status={campaign.status} /> : null
        }
        backHref={resolvedBack}
        backLabel={backLabel}
        onBack={(event) => handleGuardedNav(event, resolvedBack)}
      />
      {children}
    </Page>
  )
}
