import { APP_VERSION } from "@/lib/app-version"
import { type BackupData, redactConfigSecrets } from "@/lib/backup"
import { desktopBridge } from "@/lib/desktop"
import { DB_SCHEMA_VERSION, db } from "@/lib/db"

export { DATA_CHANGED_KEY, markDataChanged } from "@/lib/backup-state"

export async function collectBackup(): Promise<BackupData> {
  const [
    smtpConfigs,
    senders,
    emailLists,
    contacts,
    newsletters,
    sendLogs,
    suppressedEmails,
    contactTags,
    segments,
    templates,
  ] = await Promise.all([
    db.smtpConfigs.toArray(),
    db.senders.toArray(),
    db.emailLists.toArray(),
    db.contacts.toArray(),
    db.newsletters.toArray(),
    db.sendLogs.toArray(),
    db.suppressedEmails.toArray(),
    db.contactTags.toArray(),
    db.segments.toArray(),
    db.templates.toArray(),
  ])

  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    dbSchemaVersion: DB_SCHEMA_VERSION,
    payload: {
      smtpConfigs: smtpConfigs.map((config) => redactConfigSecrets(config)),
      senders,
      emailLists,
      contacts,
      newsletters,
      sendLogs,
      suppressedEmails,
      contactTags,
      segments,
      templates,
    },
  }
}

export async function saveBackupToFolder() {
  const json = JSON.stringify(await collectBackup())
  const result = (await desktopBridge().invoke("backup:write", { json })) as {
    folder?: string
    skipped?: boolean
  }
  return { folder: result?.folder ?? "", skipped: Boolean(result?.skipped) }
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
}
