import { prepareRestorePayload, type BackupData, type BackupPayload } from "@/lib/backup"
import { db } from "@/lib/db"

/** Tables a snapshot covers, in the order they are written back. */
function backupTables() {
  return [
    db.smtpConfigs,
    db.senders,
    db.emailLists,
    db.contacts,
    db.newsletters,
    db.sendLogs,
    db.suppressedEmails,
    db.contactTags,
    db.segments,
    db.templates,
  ]
}

/** How many rows a snapshot holds across every table. */
export function backupRowCount(payload: BackupPayload): number {
  return (
    payload.smtpConfigs.length +
    payload.senders.length +
    payload.emailLists.length +
    payload.contacts.length +
    payload.newsletters.length +
    payload.sendLogs.length +
    payload.suppressedEmails.length +
    payload.contactTags.length +
    payload.segments.length +
    payload.templates.length
  )
}

/** True when this computer holds no rows at all, which is what a fresh profile looks like. */
export async function hasLocalData(): Promise<boolean> {
  const counts = await Promise.all(backupTables().map((table) => table.count()))
  return counts.some((count) => count > 0)
}

/** Replaces every table with the snapshot, or leaves the data untouched and rethrows. */
export async function restoreBackup(backup: BackupData): Promise<void> {
  const tables = backupTables()
  const payload = prepareRestorePayload(backup.payload)
  const snapshot = {
    smtpConfigs: await db.smtpConfigs.toArray(),
    senders: await db.senders.toArray(),
    emailLists: await db.emailLists.toArray(),
    contacts: await db.contacts.toArray(),
    newsletters: await db.newsletters.toArray(),
    sendLogs: await db.sendLogs.toArray(),
    suppressedEmails: await db.suppressedEmails.toArray(),
    contactTags: await db.contactTags.toArray(),
    segments: await db.segments.toArray(),
    templates: await db.templates.toArray(),
  }

  try {
    await db.transaction("rw", tables, async () => {
      await Promise.all(tables.map((table) => table.clear()))
      await db.smtpConfigs.bulkAdd(payload.smtpConfigs as Parameters<typeof db.smtpConfigs.bulkAdd>[0])
      await db.senders.bulkAdd(payload.senders as Parameters<typeof db.senders.bulkAdd>[0])
      await db.emailLists.bulkAdd(payload.emailLists as Parameters<typeof db.emailLists.bulkAdd>[0])
      await db.contacts.bulkAdd(payload.contacts as Parameters<typeof db.contacts.bulkAdd>[0])
      await db.newsletters.bulkAdd(payload.newsletters as Parameters<typeof db.newsletters.bulkAdd>[0])
      await db.sendLogs.bulkAdd(payload.sendLogs as Parameters<typeof db.sendLogs.bulkAdd>[0])
      if (payload.suppressedEmails.length > 0) {
        await db.suppressedEmails.bulkAdd(payload.suppressedEmails as Parameters<typeof db.suppressedEmails.bulkAdd>[0])
      }
      if (payload.contactTags.length > 0) {
        await db.contactTags.bulkAdd(payload.contactTags as Parameters<typeof db.contactTags.bulkAdd>[0])
      }
      if (payload.segments.length > 0) {
        await db.segments.bulkAdd(payload.segments as Parameters<typeof db.segments.bulkAdd>[0])
      }
      if (payload.templates.length > 0) {
        await db.templates.bulkAdd(payload.templates as Parameters<typeof db.templates.bulkAdd>[0])
      }
    })
  } catch (error) {
    try {
      await db.transaction("rw", tables, async () => {
        await Promise.all(tables.map((table) => table.clear()))
        await db.smtpConfigs.bulkAdd(snapshot.smtpConfigs)
        await db.senders.bulkAdd(snapshot.senders)
        await db.emailLists.bulkAdd(snapshot.emailLists)
        await db.contacts.bulkAdd(snapshot.contacts)
        await db.newsletters.bulkAdd(snapshot.newsletters)
        await db.sendLogs.bulkAdd(snapshot.sendLogs)
        if (snapshot.suppressedEmails.length > 0) {
          await db.suppressedEmails.bulkAdd(snapshot.suppressedEmails)
        }
        if (snapshot.contactTags.length > 0) {
          await db.contactTags.bulkAdd(snapshot.contactTags)
        }
        if (snapshot.segments.length > 0) {
          await db.segments.bulkAdd(snapshot.segments)
        }
        if (snapshot.templates.length > 0) {
          await db.templates.bulkAdd(snapshot.templates)
        }
      })
    } catch (rollbackError) {
      throw new Error(`Restore failed and rollback also failed: ${String(rollbackError)}`, { cause: error })
    }
    throw new Error(`Restore failed and the previous data was restored: ${String(error)}`, { cause: error })
  }
}
