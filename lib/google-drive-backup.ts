import type { BackupData } from "@/lib/backup"
import { normalizeBackup } from "@/lib/backup"
import { collectBackup } from "@/lib/backup-export"
import { markBackupExported } from "@/lib/backup-state"
import {
  clearDriveLatestFileId,
  ensureGoogleAccessToken,
  readDriveFolderId,
  readDriveLatestFileId,
  writeDriveFolderId,
  writeDriveLatestFileId,
} from "@/lib/google-auth"

export const DRIVE_FOLDER_NAME = "Bismuth Mail"
export const DRIVE_LATEST_NAME = "bismuth-mail-latest.json"

const DRIVE_API = "https://www.googleapis.com/drive/v3"
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3"

export interface DriveBackupMeta {
  id: string
  name: string
  modifiedTime: string
  webViewLink?: string
}

async function driveFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await ensureGoogleAccessToken()
  if (!token) throw new Error("Google Drive is not connected")
  const headers = new Headers(init.headers)
  headers.set("Authorization", `Bearer ${token}`)
  return fetch(`${DRIVE_API}${path}`, { ...init, headers })
}

async function driveUpload(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await ensureGoogleAccessToken()
  if (!token) throw new Error("Google Drive is not connected")
  const headers = new Headers(init.headers)
  headers.set("Authorization", `Bearer ${token}`)
  return fetch(`${DRIVE_UPLOAD}${path}`, { ...init, headers })
}

function escapeDriveQuery(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")
}

export async function ensureDriveBackupFolder(): Promise<string> {
  const cached = readDriveFolderId()
  if (cached) return cached

  const query = [
    `name = '${escapeDriveQuery(DRIVE_FOLDER_NAME)}'`,
    "mimeType = 'application/vnd.google-apps.folder'",
    "trashed = false",
  ].join(" and ")

  const listRes = await driveFetch(
    `/files?q=${encodeURIComponent(query)}&spaces=drive&fields=files(id,name)&pageSize=1`,
  )
  const listData = await listRes.json().catch(() => ({}))
  if (!listRes.ok) {
    throw new Error(listData.error?.message || "Could not search Google Drive")
  }

  const existingId = Array.isArray(listData.files) ? listData.files[0]?.id : null
  if (typeof existingId === "string" && existingId) {
    writeDriveFolderId(existingId)
    return existingId
  }

  const createRes = await driveFetch("/files?fields=id", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: DRIVE_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder",
    }),
  })
  const created = await createRes.json().catch(() => ({}))
  if (!createRes.ok || typeof created.id !== "string") {
    throw new Error(created.error?.message || "Could not create Bismuth Mail folder on Drive")
  }
  writeDriveFolderId(created.id)
  return created.id
}

async function findLatestBackupFile(folderId: string): Promise<string | null> {
  const cached = readDriveLatestFileId()
  if (cached) return cached

  const query = [
    `name = '${escapeDriveQuery(DRIVE_LATEST_NAME)}'`,
    `'${escapeDriveQuery(folderId)}' in parents`,
    "trashed = false",
  ].join(" and ")

  const res = await driveFetch(
    `/files?q=${encodeURIComponent(query)}&spaces=drive&fields=files(id)&pageSize=1`,
  )
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error?.message || "Could not find Drive backup")
  const id = Array.isArray(data.files) ? data.files[0]?.id : null
  if (typeof id === "string" && id) {
    writeDriveLatestFileId(id)
    return id
  }
  return null
}

export async function uploadBackupToDrive(backup?: BackupData): Promise<DriveBackupMeta> {
  const payload = backup ?? (await collectBackup())
  const folderId = await ensureDriveBackupFolder()
  const body = JSON.stringify(payload, null, 2)
  const existingId = await findLatestBackupFile(folderId)

  if (existingId) {
    const res = await driveUpload(`/files/${existingId}?uploadType=media&fields=id,name,modifiedTime,webViewLink`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok && typeof data.id === "string") {
      writeDriveLatestFileId(data.id)
      markBackupExported()
      return {
        id: data.id,
        name: data.name || DRIVE_LATEST_NAME,
        modifiedTime: data.modifiedTime || new Date().toISOString(),
        webViewLink: data.webViewLink,
      }
    }
    // Stale cached file id (deleted in Drive) — fall through and create a new file.
    clearDriveLatestFileId()
  }

  const metadata = {
    name: DRIVE_LATEST_NAME,
    parents: [folderId],
    mimeType: "application/json",
  }
  const form = new FormData()
  form.append(
    "metadata",
    new Blob([JSON.stringify(metadata)], { type: "application/json" }),
  )
  form.append("file", new Blob([body], { type: "application/json" }), DRIVE_LATEST_NAME)

  const res = await driveUpload("/files?uploadType=multipart&fields=id,name,modifiedTime,webViewLink", {
    method: "POST",
    body: form,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data.id !== "string") {
    throw new Error(data.error?.message || "Could not upload Drive backup")
  }
  writeDriveLatestFileId(data.id)
  markBackupExported()
  return {
    id: data.id,
    name: data.name || DRIVE_LATEST_NAME,
    modifiedTime: data.modifiedTime || new Date().toISOString(),
    webViewLink: data.webViewLink,
  }
}

export async function downloadBackupFromDrive(fileId?: string): Promise<BackupData> {
  const folderId = await ensureDriveBackupFolder()
  const id = fileId || (await findLatestBackupFile(folderId))
  if (!id) throw new Error("No backup found on Google Drive yet")

  const res = await driveFetch(`/files/${id}?alt=media`)
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error?.message || "Could not download Drive backup")
  }
  const raw = await res.json()
  const backup = normalizeBackup(raw)
  if (!backup) throw new Error("Drive file is not a valid Bismuth Mail backup")
  return backup
}

export async function getDriveLatestBackupMeta(): Promise<DriveBackupMeta | null> {
  const folderId = await ensureDriveBackupFolder()
  const id = await findLatestBackupFile(folderId)
  if (!id) return null

  const res = await driveFetch(`/files/${id}?fields=id,name,modifiedTime,webViewLink`)
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data.id !== "string") return null
  return {
    id: data.id,
    name: data.name || DRIVE_LATEST_NAME,
    modifiedTime: data.modifiedTime || "",
    webViewLink: data.webViewLink,
  }
}
