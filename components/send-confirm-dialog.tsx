"use client"

import { useState } from "react"
import { AlertTriangle, Check, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { FREQUENCY_CAP_THRESHOLD, frequencyCapMessage, type FrequencyCapSummary } from "@/lib/frequency-cap"
import { isSendReady } from "@/lib/operator"
import { cn } from "@/lib/utils"

export type SendConfirmFlags = {
  senderReady: boolean
  smtpReady: boolean
  listsReady: boolean
  hasRecipients: boolean
  subjectReady: boolean
  subject: string
  recipientCount: number
  listCount: number
  subjectLong: boolean
  /** A segment attached to the campaign cannot be saved half built, but an old one can be. */
  segmentReady?: boolean
}

function CheckRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-2.5">
      <span
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full",
          ok ? "bg-success/15 text-success" : "bg-destructive/10 text-destructive",
        )}
        aria-hidden
      >
        {ok ? <Check className="size-2.5 stroke-[3]" /> : <X className="size-2.5 stroke-[3]" />}
      </span>
      <span className="min-w-0 flex-1 text-sm leading-snug">
        <span className="text-muted-foreground">{label}</span>
        <span className={cn("mt-0.5 block font-medium", ok ? "text-foreground" : "text-destructive")}>{detail}</span>
      </span>
    </li>
  )
}

export function SendConfirmDialog({
  open,
  onOpenChange,
  flags,
  frequencyCap = null,
  onConfirm,
  confirming = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  flags: SendConfirmFlags
  /** Per-address sends in the last 7 and 30 days, for the recipients about to be mailed. */
  frequencyCap?: FrequencyCapSummary | null
  onConfirm: (options: { holdBackFrequent: boolean }) => void
  confirming?: boolean
}) {
  const ready = isSendReady(flags)
  const subject = flags.subject.trim() || "(no subject)"
  const recipientLabel = flags.recipientCount === 1 ? "recipient" : "recipients"
  const listLabel = flags.listCount === 1 ? "list" : "lists"
  // Opt-in, never silent: the operator may have a reason to mail the same person again.
  const [holdBackFrequent, setHoldBackFrequent] = useState(false)

  function handleOpenChange(next: boolean) {
    // Clearing on the closing edge keeps the next opening honest without an effect that writes
    // state during render.
    if (!next) setHoldBackFrequent(false)
    onOpenChange(next)
  }

  const warnings = [
    flags.subjectLong ? "Subject is over 78 characters — some clients may truncate it." : null,
    flags.segmentReady === false
      ? "The attached segment has a condition with no value, so it would match everyone. Fix the segment first."
      : null,
  ].filter(Boolean) as string[]

  const cappedCount = frequencyCap?.overCapCount ?? 0
  const deliverableCount =
    holdBackFrequent && cappedCount > 0 ? Math.max(0, flags.recipientCount - cappedCount) : flags.recipientCount

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-md">
        <div className="border-b bg-[#241820] px-5 py-5 text-[#EDE6E0]">
          <DialogHeader className="gap-3 text-left">
            <DialogTitle className="font-display text-[1.35rem] leading-none tracking-[-0.03em] text-[#EDE6E0]">
              {ready ? "Send this message?" : "Not ready to send"}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Confirm sending {subject} to {deliverableCount} {recipientLabel}.
            </DialogDescription>
            <div className="space-y-1">
              <p className="font-display text-3xl leading-none tracking-[-0.04em] tabular-nums">
                {deliverableCount}
                <span className="ml-2 font-sans text-sm font-normal tracking-normal text-[#EDE6E0]/70">
                  {recipientLabel}
                </span>
              </p>
              <p className="truncate text-sm text-[#EDE6E0]/70" title={subject}>
                {subject}
              </p>
              <p className="text-xs text-[#EDE6E0]/50">
                Across {flags.listCount} {listLabel} · cannot be undone
              </p>
            </div>
          </DialogHeader>
        </div>

        <div className="space-y-4 px-5 py-4">
          <ul className="grid gap-3 sm:grid-cols-2">
            <CheckRow ok={flags.subjectReady} label="Subject" detail={flags.subjectReady ? "Set" : "Missing"} />
            <CheckRow ok={flags.senderReady} label="Sender" detail={flags.senderReady ? "Ready" : "Missing"} />
            <CheckRow ok={flags.smtpReady} label="Delivery" detail={flags.smtpReady ? "Connected" : "Missing"} />
            <CheckRow
              ok={flags.listsReady && flags.hasRecipients}
              label="Audience"
              detail={
                flags.listsReady && flags.hasRecipients
                  ? `${deliverableCount} on ${flags.listCount} ${listLabel}`
                  : flags.listsReady
                    ? "No contacts"
                    : "No lists"
              }
            />
          </ul>

          {frequencyCap && frequencyCap.overCapCount > 0 ? (
            <div className="space-y-3 rounded-sm border border-warning/30 bg-warning/5 px-3 py-2.5">
              <div className="flex gap-2 text-xs leading-relaxed text-warning-foreground">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                <div className="space-y-1">
                  <p>{frequencyCapMessage(frequencyCap)} Mailing them again raises complaint and spam-rate risk.</p>
                  {frequencyCap.maxLast7Days > FREQUENCY_CAP_THRESHOLD ? (
                    <p className="text-warning-foreground/70">
                      The most frequent address received {frequencyCap.maxLast7Days} messages in that window.
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex items-start gap-2 pl-5">
                <Checkbox
                  id="send-hold-back-frequent"
                  checked={holdBackFrequent}
                  onCheckedChange={(checked) => setHoldBackFrequent(checked === true)}
                />
                <Label htmlFor="send-hold-back-frequent" className="text-xs font-normal leading-snug">
                  Hold back these {cappedCount} {cappedCount === 1 ? "recipient" : "recipients"} for this send
                </Label>
              </div>
            </div>
          ) : null}

          {warnings.length > 0 ? (
            <div className="space-y-1.5 rounded-sm border border-warning/30 bg-warning/5 px-3 py-2.5">
              {warnings.map((warning) => (
                <p key={warning} className="flex gap-2 text-xs leading-relaxed text-warning-foreground">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                  <span>{warning}</span>
                </p>
              ))}
            </div>
          ) : null}
        </div>

        <DialogFooter className="border-t bg-muted/20 px-5 py-3 sm:justify-between">
          <Button variant="ghost" onClick={() => handleOpenChange(false)} disabled={confirming}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              const holdBack = holdBackFrequent && cappedCount > 0
              // Reset here as well as on close, because confirming closes the dialog through the
              // parent rather than through `handleOpenChange`.
              setHoldBackFrequent(false)
              onConfirm({ holdBackFrequent: holdBack })
            }}
            disabled={!ready || confirming || deliverableCount === 0}
            className="min-w-32"
          >
            <Send className="size-4" />
            {confirming ? "Sending…" : "Send now"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
