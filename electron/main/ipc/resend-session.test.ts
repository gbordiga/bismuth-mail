import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  dir: "",
  available: true,
}))

vi.mock("electron", () => ({
  app: {
    getPath: () => state.dir,
  },
  safeStorage: {
    isEncryptionAvailable: () => state.available,
    encryptString: (plain: string) => {
      const bytes = Buffer.from(plain, "utf8")
      for (let index = 0; index < bytes.length; index += 1) bytes[index] ^= 0x5a
      return bytes
    },
    decryptString: (encrypted: Buffer) => {
      const bytes = Buffer.from(encrypted)
      for (let index = 0; index < bytes.length; index += 1) bytes[index] ^= 0x5a
      return bytes.toString("utf8")
    },
  },
}))

import { clearResendSessionFile, readResendSessionFile, writeResendSessionFile } from "./resend-session"

const session = {
  accessToken: "re_access_token_value",
  refreshToken: "re_refresh_token_value",
  expiresAt: 1_800_000_000_000,
  clientId: "client_123",
}

describe("resend session file", () => {
  beforeEach(() => {
    state.dir = mkdtempSync(join(tmpdir(), "resend-session-"))
    state.available = true
    clearResendSessionFile()
  })

  afterEach(() => {
    clearResendSessionFile()
    rmSync(state.dir, { recursive: true, force: true })
  })

  it("stores the session encrypted and reads it back", () => {
    expect(writeResendSessionFile(session)).toEqual({ persisted: true })
    clearMemory()
    const stored = readFileSync(join(state.dir, "resend-session.bin"))
    expect(stored.includes(Buffer.from(session.accessToken))).toBe(false)
    expect(stored.includes(Buffer.from(session.refreshToken))).toBe(false)
    expect(readResendSessionFile()).toEqual(session)
  })

  it("keeps an unreadable file out of the session", () => {
    writeFileSync(join(state.dir, "resend-session.bin"), Buffer.from("not-a-session"))
    expect(readResendSessionFile()).toBeNull()
  })

  it("rejects a session without a token and leaves the previous one", () => {
    writeResendSessionFile(session)
    expect(() => writeResendSessionFile({ ...session, accessToken: "" })).toThrow(/Invalid Resend session/)
    expect(readResendSessionFile()?.accessToken).toBe(session.accessToken)
  })

  it("holds the session in memory when the keychain is unavailable", () => {
    state.available = false
    expect(writeResendSessionFile(session)).toEqual({ persisted: false })
    expect(readResendSessionFile()).toEqual(session)
    clearMemory()
    expect(readResendSessionFile()).toBeNull()
  })
})

function clearMemory() {
  const saved = state.available
  state.available = true
  const path = join(state.dir, "resend-session.bin")
  let bytes: Buffer | null = null
  try {
    bytes = readFileSync(path)
  } catch {
    bytes = null
  }
  clearResendSessionFile()
  if (bytes) writeFileSync(path, bytes)
  state.available = saved
}
