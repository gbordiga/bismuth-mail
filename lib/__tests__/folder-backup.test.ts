import { describe, expect, it } from "vitest"
import { LATEST_BACKUP_NAME, PREVIOUS_BACKUP_NAME, hasSnapshotRows, resolveBackupFolder } from "@/lib/folder-backup"

function snapshot(rows: number) {
  return JSON.stringify({
    version: 2,
    exportedAt: "2026-12-08T00:00:00.000Z",
    payload: {
      smtpConfigs: [],
      senders: [],
      emailLists: [],
      contacts: Array.from({ length: rows }, (_, index) => ({ email: `person${index}@example.com` })),
      newsletters: [],
      sendLogs: [],
      suppressedEmails: [],
      contactTags: [],
      templates: [],
    },
  })
}

describe("folder backup", () => {
  it("writes a stable latest snapshot name", () => {
    expect(LATEST_BACKUP_NAME).toBe("bismuth-mail-latest.json")
    expect(PREVIOUS_BACKUP_NAME).toBe("bismuth-mail-previous.json")
  })

  it("uses a backups folder inside the app data folder by default", () => {
    expect(resolveBackupFolder("/home/ada/.config/Bismuth Mail", null)).toBe("/home/ada/.config/Bismuth Mail/backups")
    expect(resolveBackupFolder("/home/ada/.config/Bismuth Mail/", null)).toBe("/home/ada/.config/Bismuth Mail/backups")
  })

  it("keeps a folder the user picked", () => {
    expect(resolveBackupFolder("/home/ada/.config/Bismuth Mail", "/media/drive/Bismuth")).toBe("/media/drive/Bismuth")
  })

  it("builds a Windows path when the app data folder is a Windows path", () => {
    expect(resolveBackupFolder("C:\\Users\\ada\\AppData\\Roaming\\Bismuth Mail", null)).toBe(
      "C:\\Users\\ada\\AppData\\Roaming\\Bismuth Mail\\backups",
    )
  })

  it("recognizes a snapshot that holds records", () => {
    expect(hasSnapshotRows(snapshot(2))).toBe(true)
  })

  it("treats an empty or unreadable snapshot as having no records", () => {
    expect(hasSnapshotRows(snapshot(0))).toBe(false)
    expect(hasSnapshotRows(null)).toBe(false)
    expect(hasSnapshotRows("")).toBe(false)
    expect(hasSnapshotRows("not json")).toBe(false)
    expect(hasSnapshotRows(JSON.stringify({ version: 2 }))).toBe(false)
  })
})
