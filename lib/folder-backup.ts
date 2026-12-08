export const LATEST_BACKUP_NAME = "bismuth-mail-latest.json"

/** The snapshot replaced by the last write, kept so one bad write cannot lose everything. */
export const PREVIOUS_BACKUP_NAME = "bismuth-mail-previous.json"

export interface FolderBackupSettings {
  /** Absolute path of the folder that holds the latest snapshot. */
  folder: string
  /** True when the folder is the app data folder rather than one the user picked. */
  custom: boolean
  autosave: boolean
  latestName: string
}

/** The app data folder holds backups unless the user picks another folder. */
export function resolveBackupFolder(userData: string, custom: string | null): string {
  if (custom) return custom
  const trimmed = userData.replace(/[/\\]+$/, "")
  const separator = userData.includes("\\") ? "\\" : "/"
  return `${trimmed}${separator}backups`
}

/**
 * True when a snapshot file holds at least one record. Used to fall back to the previous
 * snapshot instead of showing an empty file that a cleared database wrote over the good one.
 */
export function hasSnapshotRows(json: string | null): boolean {
  if (!json) return false
  try {
    const parsed = JSON.parse(json) as { payload?: Record<string, unknown> } | null
    const payload = parsed?.payload
    if (!payload || typeof payload !== "object") return false
    return Object.values(payload).some((value) => Array.isArray(value) && value.length > 0)
  } catch {
    return false
  }
}
