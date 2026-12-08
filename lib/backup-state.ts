export const DATA_CHANGED_KEY = "bismuth-data-changed-at"
export const RESTORE_DISMISSED_KEY = "bismuth-restore-dismissed"

type DataChangedListener = () => void

let dataChangedListener: DataChangedListener | null = null

export function setDataChangedListener(listener: DataChangedListener | null) {
  dataChangedListener = listener
}

/** Records that something changed, which schedules the next automatic snapshot. */
export function markDataChanged() {
  if (typeof window === "undefined") return
  window.localStorage.setItem(DATA_CHANGED_KEY, new Date().toISOString())
  dataChangedListener?.()
}

/** Snapshots the operator chose to skip, so the restore prompt asks once per snapshot. */
export function isRestoreDismissed(exportedAt: string) {
  if (typeof window === "undefined") return false
  return (window.localStorage.getItem(RESTORE_DISMISSED_KEY) ?? "").split("\n").includes(exportedAt)
}

const MAX_DISMISSED = 20

export function dismissRestore(exportedAt: string) {
  if (typeof window === "undefined") return
  const current = (window.localStorage.getItem(RESTORE_DISMISSED_KEY) ?? "").split("\n").filter(Boolean)
  if (current.includes(exportedAt)) return
  window.localStorage.setItem(RESTORE_DISMISSED_KEY, [...current, exportedAt].slice(-MAX_DISMISSED).join("\n"))
}
