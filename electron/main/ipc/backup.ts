import { app, dialog, shell } from "electron"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  LATEST_BACKUP_NAME,
  PREVIOUS_BACKUP_NAME,
  hasSnapshotRows,
  resolveBackupFolder,
  type FolderBackupSettings,
} from "@/lib/folder-backup"

interface StoredSettings {
  /** null means the app data folder. */
  folder: string | null
  autosave: boolean
}

const DEFAULT_SETTINGS: StoredSettings = { folder: null, autosave: true }

/** Bumped when the settings meaning changes; v1 files could only autosave with a chosen folder. */
const SETTINGS_VERSION = 2

function settingsFile() {
  return join(app.getPath("userData"), "backup-settings.json")
}

async function readStored(): Promise<StoredSettings> {
  try {
    const raw = await readFile(settingsFile(), "utf-8")
    const parsed = JSON.parse(raw) as Partial<StoredSettings> & { version?: number }
    const folder = typeof parsed.folder === "string" && parsed.folder ? parsed.folder : null
    const legacy = parsed.version !== SETTINGS_VERSION
    // Old versions wrote autosave: false just to mean "no folder chosen", never a real choice.
    const autosave = legacy && !folder ? true : (parsed.autosave ?? DEFAULT_SETTINGS.autosave)
    return { folder, autosave: Boolean(autosave) }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

async function writeStored(settings: StoredSettings) {
  await mkdir(app.getPath("userData"), { recursive: true })
  await writeFile(settingsFile(), JSON.stringify({ ...settings, version: SETTINGS_VERSION }), "utf-8")
}

function resolveFolder(settings: StoredSettings) {
  return resolveBackupFolder(app.getPath("userData"), settings.folder)
}

function publicSettings(settings: StoredSettings): FolderBackupSettings {
  return {
    folder: resolveFolder(settings),
    custom: settings.folder !== null,
    autosave: settings.autosave,
    latestName: LATEST_BACKUP_NAME,
  }
}

async function ensureFolder(folder: string) {
  await mkdir(folder, { recursive: true })
  return folder
}

export async function getBackupSettings() {
  return publicSettings(await readStored())
}

export async function pickBackupFolder() {
  const result = await dialog.showOpenDialog({
    title: "Choose folder",
    properties: ["openDirectory", "createDirectory"],
  })
  if (result.canceled || !result.filePaths[0]) return getBackupSettings()
  const current = await readStored()
  const next = { folder: result.filePaths[0], autosave: current.autosave }
  await writeStored(next)
  return publicSettings(next)
}

/** Go back to the app data folder instead of a folder the user picked. */
export async function clearBackupFolder() {
  const current = await readStored()
  const next = { ...current, folder: null }
  await writeStored(next)
  return publicSettings(next)
}

export async function setBackupAutosave(enabled: boolean) {
  const current = await readStored()
  const next = { ...current, autosave: enabled }
  await writeStored(next)
  return publicSettings(next)
}

export async function writeLatestBackup(json: string) {
  const folder = await ensureFolder(resolveFolder(await readStored()))
  const target = join(folder, LATEST_BACKUP_NAME)
  const previous = join(folder, PREVIOUS_BACKUP_NAME)
  const temp = `${target}.tmp`
  // An empty database only means the operator cleared it and no snapshot is worth keeping.
  if (!hasSnapshotRows(json)) {
    const existing =
      (await readSnapshot(folder, LATEST_BACKUP_NAME)) ?? (await readSnapshot(folder, PREVIOUS_BACKUP_NAME))
    if (existing && hasSnapshotRows(existing)) return { ok: true, folder, path: target, skipped: true }
  }
  await writeFile(temp, json, "utf-8")
  // Keep the snapshot being replaced, so a bad write cannot lose the only copy.
  try {
    await rename(target, previous)
  } catch {
    // First write into this folder: there is nothing to rotate.
  }
  await rename(temp, target)
  return { ok: true, folder, path: target, skipped: false }
}

async function readSnapshot(folder: string, name: string) {
  try {
    return await readFile(join(folder, name), "utf-8")
  } catch {
    return null
  }
}

export async function readLatestBackup() {
  const folder = resolveFolder(await readStored())
  const latest = await readSnapshot(folder, LATEST_BACKUP_NAME)
  const previous = await readSnapshot(folder, PREVIOUS_BACKUP_NAME)
  // An empty database can write an empty snapshot over a good one; keep the last with rows.
  if (latest && hasSnapshotRows(latest)) return { json: latest, folder }
  if (previous && hasSnapshotRows(previous)) return { json: previous, folder }
  return { json: latest ?? previous, folder }
}

export async function revealBackupFolder() {
  const folder = await ensureFolder(resolveFolder(await readStored()))
  const error = await shell.openPath(folder)
  if (error) throw new Error(error)
  return { folder }
}
