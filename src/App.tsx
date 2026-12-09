import { useEffect } from "react"
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router"
import { AppShell } from "@/components/app-shell"
import { BackupSection } from "@/components/backup-section"
import { CampaignList } from "@/components/campaign-list"
import { CampaignSendLogs } from "@/components/campaign-send-logs"
import { CampaignWorkspace } from "@/components/campaign-workspace"
import { EmailListSection } from "@/components/email-list-section"
import { CampaignCompose } from "@/components/newsletter-editor"
import { SenderSection } from "@/components/sender-section"
import { SmtpConfigSection } from "@/components/smtp-config"
import { DeliverabilitySection } from "@/components/deliverability-section"
import { db } from "@/lib/db"
import { campaignDefaultPhase, campaignListPath, campaignPhasePath, parseCampaignId } from "@/lib/operator"
import { SendingProvider, useSending } from "@/lib/sending-context"

function CampaignIndexPage() {
  const params = useParams<{ id: string }>()
  const navigate = useNavigate()
  useEffect(() => {
    const id = parseCampaignId(String(params.id ?? ""))
    if (id == null) {
      navigate(campaignListPath(), { replace: true })
      return
    }
    void db.newsletters.get(id).then((campaign) => {
      if (!campaign) {
        navigate(campaignListPath(), { replace: true })
        return
      }
      navigate(campaignPhasePath(id, campaignDefaultPhase(campaign.status)), { replace: true })
    })
  }, [params.id, navigate])
  return <p className="text-sm text-muted-foreground">Opening campaign…</p>
}

function CampaignComposePage() {
  const params = useParams<{ id: string }>()
  const navigate = useNavigate()
  const campaignId = parseCampaignId(String(params.id ?? ""))
  useEffect(() => {
    if (campaignId == null) navigate(campaignListPath(), { replace: true })
  }, [campaignId, navigate])
  if (campaignId == null) return null
  return (
    <CampaignWorkspace campaignId={campaignId} fill>
      <CampaignCompose campaignId={campaignId} />
    </CampaignWorkspace>
  )
}

function CampaignLogsPage() {
  const params = useParams<{ id: string }>()
  const navigate = useNavigate()
  const campaignId = parseCampaignId(String(params.id ?? ""))
  useEffect(() => {
    if (campaignId == null) navigate(campaignListPath(), { replace: true })
  }, [campaignId, navigate])
  if (campaignId == null) return null
  return (
    <CampaignWorkspace
      campaignId={campaignId}
      backHref={campaignPhasePath(campaignId, "compose")}
      backLabel="Message"
      title="Delivery"
    >
      <CampaignSendLogs campaignId={campaignId} />
    </CampaignWorkspace>
  )
}

function CampaignSendRedirectPage() {
  const params = useParams<{ id: string }>()
  const navigate = useNavigate()
  const campaignId = parseCampaignId(String(params.id ?? ""))
  useEffect(() => {
    if (campaignId == null) {
      navigate(campaignListPath(), { replace: true })
      return
    }
    navigate(campaignPhasePath(campaignId, "compose"), { replace: true })
  }, [campaignId, navigate])
  return <p className="text-sm text-muted-foreground">Opening message…</p>
}

function SendRedirectPage() {
  const navigate = useNavigate()
  const { sending, activeNewsletterId } = useSending()
  useEffect(() => {
    if (sending && activeNewsletterId != null) {
      navigate(campaignPhasePath(activeNewsletterId, "compose"), { replace: true })
      return
    }
    navigate(campaignListPath(), { replace: true })
  }, [sending, activeNewsletterId, navigate])
  return <p className="text-sm text-muted-foreground">Opening mail…</p>
}

export function App() {
  return (
    <SendingProvider>
      <AppShell>
        <Routes>
          <Route path="/" element={<Navigate to="/campaigns" replace />} />
          <Route path="/editor" element={<Navigate to="/campaigns" replace />} />
          <Route path="/send" element={<SendRedirectPage />} />
          <Route path="/campaigns" element={<CampaignList />} />
          <Route path="/campaigns/new" element={<CampaignWorkspace campaignId={null} fill><CampaignCompose campaignId={null} /></CampaignWorkspace>} />
          <Route path="/campaigns/:id" element={<CampaignIndexPage />} />
          <Route path="/campaigns/:id/compose" element={<CampaignComposePage />} />
          <Route path="/campaigns/:id/send" element={<CampaignSendRedirectPage />} />
          <Route path="/campaigns/:id/logs" element={<CampaignLogsPage />} />
          <Route path="/lists" element={<EmailListSection />} />
          <Route path="/deliverability" element={<DeliverabilitySection />} />
          {/* The screen was called Reports before it was narrowed to delivery; an old bookmark
              or a link from an earlier release still lands somewhere sensible. */}
          <Route path="/reports" element={<Navigate to="/deliverability" replace />} />
          <Route path="/smtp" element={<SmtpConfigSection />} />
          <Route path="/senders" element={<SenderSection />} />
          <Route path="/backup" element={<BackupSection />} />
          <Route path="*" element={<Navigate to="/campaigns" replace />} />
        </Routes>
      </AppShell>
    </SendingProvider>
  )
}
