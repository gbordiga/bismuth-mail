import type { Newsletter } from "@/lib/db"
import { campaignStatusLabel } from "@/lib/send-engine"
import { cn } from "@/lib/utils"

export function CampaignStatusBadge({ status }: { status: Newsletter["status"] }) {
  const label = campaignStatusLabel(status)

  return (
    <span
      className={cn(
        "shrink-0 text-xs",
        status === "sent" && "text-success",
        status === "sending" && "text-primary",
        status === "sent_with_errors" && "text-warning-foreground",
        (status === "draft" || !status) && "text-muted-foreground",
      )}
    >
      {label}
    </span>
  )
}
