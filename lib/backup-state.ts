export const LAST_BACKUP_KEY = "bismuth-last-backup-at"
export const DATA_CHANGED_KEY = "bismuth-data-changed-at"
export const BACKUP_WARN_ON_CLOSE_KEY = "bismuth-backup-warn-on-close"

type DataChangedListener = () => void

let dataChangedListener: DataChangedListener | null = null

export function setDataChangedListener(listener: DataChangedListener | null) {
  dataChangedListener = listener
}

export function markDataChanged() {
  if (typeof window === "undefined") return
  window.localStorage.setItem(DATA_CHANGED_KEY, new Date().toISOString())
  dataChangedListener?.()
}

export function markBackupExported() {
  if (typeof window === "undefined") return
  window.localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString())
}

/** Off by default — avoids blocking every tab close for normal use. */
export function isBackupWarnOnCloseEnabled() {
  if (typeof window === "undefined") return false
  return window.localStorage.getItem(BACKUP_WARN_ON_CLOSE_KEY) === "1"
}

export function setBackupWarnOnClose(enabled: boolean) {
  if (typeof window === "undefined") return
  if (enabled) window.localStorage.setItem(BACKUP_WARN_ON_CLOSE_KEY, "1")
  else window.localStorage.removeItem(BACKUP_WARN_ON_CLOSE_KEY)
}

export function needsBackupPrompt() {
  if (typeof window === "undefined") return false
  const changed = window.localStorage.getItem(DATA_CHANGED_KEY)
  const backedUp = window.localStorage.getItem(LAST_BACKUP_KEY)
  if (!changed) return false
  if (!backedUp) return true
  return changed > backedUp
}

export function shouldWarnBackupOnClose() {
  return isBackupWarnOnCloseEnabled() && needsBackupPrompt()
}
