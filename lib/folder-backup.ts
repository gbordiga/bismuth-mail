export const LATEST_BACKUP_NAME = "bismuth-mail-latest.json"

export interface FolderBackupSettings {
  folder: string | null
  autosave: boolean
  latestName: string
}
