import { app, dialog } from "electron"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { LATEST_BACKUP_NAME, type FolderBackupSettings } from "@/lib/folder-backup"

interface StoredSettings {
  folder: string | null
  autosave: boolean
}

function settingsFile() {
  return join(app.getPath("userData"), "backup-settings.json")
}

async function readStored(): Promise<StoredSettings> {
  try {
    const raw = await readFile(settingsFile(), "utf-8")
    const parsed = JSON.parse(raw) as StoredSettings
    return { folder: parsed.folder ?? null, autosave: Boolean(parsed.autosave) }
  } catch {
    return { folder: null, autosave: false }
  }
}

async function writeStored(settings: StoredSettings) {
  await mkdir(app.getPath("userData"), { recursive: true })
  await writeFile(settingsFile(), JSON.stringify(settings), "utf-8")
}

function publicSettings(settings: StoredSettings): FolderBackupSettings {
  return { ...settings, latestName: LATEST_BACKUP_NAME }
}

export async function getBackupSettings() {
  return publicSettings(await readStored())
}

export async function pickBackupFolder() {
  const result = await dialog.showOpenDialog({
    title: "Choose backup folder",
    properties: ["openDirectory", "createDirectory"],
  })
  if (result.canceled || !result.filePaths[0]) return getBackupSettings()
  const current = await readStored()
  const next = { folder: result.filePaths[0], autosave: current.autosave }
  await writeStored(next)
  return publicSettings(next)
}

export async function clearBackupFolder() {
  const current = await readStored()
  const next = { folder: null, autosave: false }
  await writeStored({ ...current, ...next })
  return publicSettings(next)
}

export async function setBackupAutosave(enabled: boolean) {
  const current = await readStored()
  if (!current.folder) throw new Error("Choose a backup folder first")
  const next = { ...current, autosave: enabled }
  await writeStored(next)
  return publicSettings(next)
}

export async function writeLatestBackup(json: string) {
  const { folder } = await readStored()
  if (!folder) throw new Error("Choose a backup folder first")
  const target = join(folder, LATEST_BACKUP_NAME)
  const temp = `${target}.tmp`
  await writeFile(temp, json, "utf-8")
  await rename(temp, target)
  return { ok: true }
}

export async function readLatestBackup() {
  const { folder } = await readStored()
  if (!folder) return { json: null as string | null }
  try {
    const json = await readFile(join(folder, LATEST_BACKUP_NAME), "utf-8")
    return { json }
  } catch {
    return { json: null as string | null }
  }
}
