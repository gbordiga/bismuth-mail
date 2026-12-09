/**
 * Why an address is on the global do-not-send list. The order matters: a person who asked to
 * stop outranks an operator blocking them, which outranks a mailbox that refused mail. Keeping
 * the strongest reason means a restore, an import that runs before a send, or a bounce after an
 * unsubscribe can never downgrade the record that explains why the address is unreachable.
 */
export const SUPPRESSION_REASONS = ["unsubscribed", "manual", "bounced"] as const

export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number]

/** Strongest first. */
const RANKS: Record<SuppressionReason, number> = {
  unsubscribed: 3,
  manual: 2,
  bounced: 1,
}

export const SUPPRESSION_REASON_LABELS: Record<SuppressionReason, string> = {
  unsubscribed: "Unsubscribed",
  manual: "Blocked manually",
  bounced: "Bounced — the mailbox refused mail",
}

export function isSuppressionReason(value: unknown): value is SuppressionReason {
  return typeof value === "string" && (SUPPRESSION_REASONS as readonly string[]).includes(value)
}

/**
 * `invalid` was the old name for a hard bounce, and it read as "malformed address" — something
 * that is rejected at import instead. Rows written before the rename, and backups that carry
 * them, are read through here.
 */
export function normalizeSuppressionReason(value: unknown): SuppressionReason {
  if (value === "invalid") return "bounced"
  return isSuppressionReason(value) ? value : "manual"
}

export function suppressionRank(reason: SuppressionReason): number {
  return RANKS[reason]
}

/**
 * The reason a row should carry after `incoming` arrives. A stronger existing reason is never
 * downgraded; a stronger incoming reason replaces a weaker one.
 */
export function preferredSuppressionReason(
  existing: SuppressionReason | null,
  incoming: SuppressionReason,
): SuppressionReason {
  if (existing == null) return incoming
  return suppressionRank(incoming) > suppressionRank(existing) ? incoming : existing
}
