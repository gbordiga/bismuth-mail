import { app, safeStorage } from "electron"
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export interface StoredResendSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
  clientId: string
}

let memory: StoredResendSession | null = null

function sessionPath() {
  return join(app.getPath("userData"), "resend-session.bin")
}

export function parseResendSession(value: unknown): StoredResendSession | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  const { accessToken, refreshToken, expiresAt, clientId } = record
  if (typeof accessToken !== "string" || accessToken.length === 0) return null
  if (typeof refreshToken !== "string") return null
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null
  if (typeof clientId !== "string" || clientId.length === 0) return null
  return { accessToken, refreshToken, expiresAt, clientId }
}

function persist(encrypted: Buffer) {
  const path = sessionPath()
  mkdirSync(app.getPath("userData"), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, encrypted, { mode: 0o600 })
  chmodSync(temporary, 0o600)
  try {
    renameSync(temporary, path)
  } catch {
    rmSync(path, { force: true })
    renameSync(temporary, path)
  }
  chmodSync(path, 0o600)
}

export function readResendSessionFile(): StoredResendSession | null {
  if (memory) return memory
  if (!safeStorage.isEncryptionAvailable()) return null
  let encrypted: Buffer
  try {
    encrypted = readFileSync(sessionPath())
  } catch {
    return null
  }
  try {
    const parsed = parseResendSession(JSON.parse(safeStorage.decryptString(encrypted)))
    if (!parsed) throw new Error("Invalid Resend session")
    memory = parsed
    return parsed
  } catch {
    rmSync(sessionPath(), { force: true })
    memory = null
    return null
  }
}

export function writeResendSessionFile(value: unknown): { persisted: boolean } {
  const session = parseResendSession(value)
  if (!session) throw new Error("Invalid Resend session")
  if (!safeStorage.isEncryptionAvailable()) {
    memory = session
    return { persisted: false }
  }
  persist(safeStorage.encryptString(JSON.stringify(session)))
  memory = session
  return { persisted: true }
}

export function clearResendSessionFile() {
  memory = null
  rmSync(sessionPath(), { force: true })
  rmSync(`${sessionPath()}.tmp`, { force: true })
}
