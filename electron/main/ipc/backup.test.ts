import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ dir: "", opened: [] as string[] }))

vi.mock("electron", () => ({
  app: { getPath: () => state.dir },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  },
  shell: {
    openPath: async (path: string) => {
      state.opened.push(path)
      return ""
    },
  },
}))

import {
  clearBackupFolder,
  getBackupSettings,
  readLatestBackup,
  revealBackupFolder,
  setBackupAutosave,
  writeLatestBackup,
} from "./backup"

function snapshot(rows: number, exportedAt = "2026-12-08T00:00:00.000Z") {
  return JSON.stringify({
    version: 2,
    exportedAt,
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

function backupFolder() {
  return join(state.dir, "backups")
}

function writeSettings(value: unknown) {
  writeFileSync(join(state.dir, "backup-settings.json"), JSON.stringify(value), "utf-8")
}

describe("backup settings", () => {
  beforeEach(() => {
    state.dir = mkdtempSync(join(tmpdir(), "bismuth-backup-"))
  })

  afterEach(() => {
    rmSync(state.dir, { recursive: true, force: true })
  })

  it("uses the app data folder with autosave on for a fresh install", async () => {
    expect(await getBackupSettings()).toEqual({
      folder: backupFolder(),
      custom: false,
      autosave: true,
      latestName: "bismuth-mail-latest.json",
    })
  })

  it("turns autosave back on for a settings file written before the folder default", async () => {
    writeSettings({ folder: null, autosave: false })
    const settings = await getBackupSettings()
    expect(settings.autosave).toBe(true)
    expect(settings.custom).toBe(false)
  })

  it("keeps autosave off when the operator turns it off now", async () => {
    await setBackupAutosave(false)
    expect((await getBackupSettings()).autosave).toBe(false)
    await setBackupAutosave(true)
    expect((await getBackupSettings()).autosave).toBe(true)
  })

  it("writes the app data folder without asking for one first", async () => {
    const result = await writeLatestBackup(snapshot(1))
    expect(result).toMatchObject({ ok: true, folder: backupFolder(), skipped: false })
    expect(JSON.parse(readFileSync(join(backupFolder(), "bismuth-mail-latest.json"), "utf-8"))).toMatchObject({
      version: 2,
    })
  })

  it("reveals the backup folder, creating it when it does not exist yet", async () => {
    state.opened.length = 0
    await revealBackupFolder()
    expect(state.opened).toEqual([backupFolder()])
    expect(readdirSync(state.dir)).toContain("backups")
  })
})

describe("backup snapshots", () => {
  beforeEach(() => {
    state.dir = mkdtempSync(join(tmpdir(), "bismuth-backup-"))
  })

  afterEach(() => {
    rmSync(state.dir, { recursive: true, force: true })
  })

  it("keeps the previous snapshot when it writes a new one", async () => {
    await writeLatestBackup(snapshot(1, "2026-12-08T10:00:00.000Z"))
    await writeLatestBackup(snapshot(2, "2026-12-08T11:00:00.000Z"))

    const latest = JSON.parse(readFileSync(join(backupFolder(), "bismuth-mail-latest.json"), "utf-8"))
    const previous = JSON.parse(readFileSync(join(backupFolder(), "bismuth-mail-previous.json"), "utf-8"))
    expect(latest.payload.contacts).toHaveLength(2)
    expect(previous.payload.contacts).toHaveLength(1)
  })

  it("does not replace a snapshot that holds records with an empty database", async () => {
    await writeLatestBackup(snapshot(2))
    const result = await writeLatestBackup(snapshot(0, "2026-12-08T12:00:00.000Z"))

    expect(result.skipped).toBe(true)
    const { json } = await readLatestBackup()
    expect(JSON.parse(String(json)).payload.contacts).toHaveLength(2)
  })

  it("still writes the first snapshot when the database is empty", async () => {
    const result = await writeLatestBackup(snapshot(0))
    expect(result.skipped).toBe(false)
    expect((await readLatestBackup()).json).not.toBeNull()
  })

  it("reads the previous snapshot when the latest one is empty", async () => {
    await writeLatestBackup(snapshot(3, "2026-12-08T10:00:00.000Z"))
    await writeLatestBackup(snapshot(5, "2026-12-08T11:00:00.000Z"))
    // A write that bypassed the guard, or a truncated file, leaves an empty latest behind.
    writeFileSync(join(backupFolder(), "bismuth-mail-latest.json"), snapshot(0), "utf-8")

    const { json } = await readLatestBackup()
    expect(JSON.parse(String(json)).payload.contacts).toHaveLength(3)
  })

  it("reports no snapshot for a folder that was never written", async () => {
    expect(await readLatestBackup()).toEqual({ json: null, folder: backupFolder() })
  })

  it("moves back to the app data folder and keeps autosave", async () => {
    writeSettings({ folder: "/media/drive/Bismuth", autosave: true, version: 2 })
    const settings = await clearBackupFolder()
    expect(settings).toMatchObject({ folder: backupFolder(), custom: false, autosave: true })
  })
})
