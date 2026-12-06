import { APP_VERSION } from "@/lib/app-version"
import { type BackupData } from "@/lib/backup"
import { markBackupExported } from "@/lib/backup-state"
import { desktopBridge } from "@/lib/desktop"
import { DB_SCHEMA_VERSION, db } from "@/lib/db"

export {
  BACKUP_WARN_ON_CLOSE_KEY,
  DATA_CHANGED_KEY,
  LAST_BACKUP_KEY,
  isBackupWarnOnCloseEnabled,
  markDataChanged,
  needsBackupPrompt,
  setBackupWarnOnClose,
  shouldWarnBackupOnClose,
} from "@/lib/backup-state"

export async function collectBackup(): Promise<BackupData> {
  const [smtpConfigs, senders, emailLists, contacts, newsletters, sendLogs, suppressedEmails, contactTags, templates] =
    await Promise.all([
      db.smtpConfigs.toArray(),
      db.senders.toArray(),
      db.emailLists.toArray(),
      db.contacts.toArray(),
      db.newsletters.toArray(),
      db.sendLogs.toArray(),
      db.suppressedEmails.toArray(),
      db.contactTags.toArray(),
      db.templates.toArray(),
    ])

  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    dbSchemaVersion: DB_SCHEMA_VERSION,
    payload: {
      smtpConfigs,
      senders,
      emailLists,
      contacts,
      newsletters,
      sendLogs,
      suppressedEmails,
      contactTags,
      templates,
    },
  }
}

export async function saveBackupToFolder() {
  const json = JSON.stringify(await collectBackup())
  await desktopBridge().invoke("backup:write", { json })
  markBackupExported()
}

export function downloadBackupFile(backup: BackupData) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `bismuth-mail-backup-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  markBackupExported()
}
