import { db } from "@/lib/db"
import { RESEND_LEGACY_HOST, inferDeliveryKind } from "@/lib/delivery-channel"
import { desktopBridge, desktopFetch } from "@/lib/desktop"
import type { ResendConnectResult } from "@/lib/desktop"
const STORAGE_KEY = "bismuth-resend-oauth"
const PKCE_KEY = "bismuth-resend-pkce"
const CLIENT_KEY = "bismuth-resend-client"

export interface ResendSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
  clientId: string
}

export interface ResendPkce {
  verifier: string
  state: string
  redirectUri: string
  clientId: string
}

function base64url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

export function randomToken(size = 32): string {
  const bytes = new Uint8Array(size)
  crypto.getRandomValues(bytes)
  return base64url(bytes)
}

export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  return base64url(new Uint8Array(digest))
}

const LEGACY_KEY = STORAGE_KEY
let legacyMigrated = false

async function migrateLegacySession() {
  if (legacyMigrated || typeof window === "undefined") return
  const raw = window.localStorage.getItem(LEGACY_KEY)
  if (!raw) {
    legacyMigrated = true
    return
  }
  let parsed: Partial<ResendSession>
  try {
    parsed = JSON.parse(raw) as Partial<ResendSession>
  } catch {
    window.localStorage.removeItem(LEGACY_KEY)
    legacyMigrated = true
    return
  }
  if (!parsed.accessToken || !parsed.clientId) {
    window.localStorage.removeItem(LEGACY_KEY)
    legacyMigrated = true
    return
  }
  await desktopBridge().invoke("resend:session-write", {
    accessToken: parsed.accessToken,
    refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : "",
    expiresAt: typeof parsed.expiresAt === "number" ? parsed.expiresAt : 0,
    clientId: parsed.clientId,
  })
  window.localStorage.removeItem(LEGACY_KEY)
  legacyMigrated = true
}

export async function readResendSession(): Promise<ResendSession | null> {
  await migrateLegacySession()
  const session = (await desktopBridge().invoke("resend:session-read")) as ResendSession | null
  if (!session?.accessToken || !session.clientId) return null
  return session
}

export async function writeResendSession(session: ResendSession): Promise<{ persisted: boolean }> {
  const result = (await desktopBridge().invoke("resend:session-write", session)) as { persisted?: boolean }
  return { persisted: result?.persisted === true }
}

export async function clearResendSession() {
  if (typeof window !== "undefined") window.localStorage.removeItem(LEGACY_KEY)
  legacyMigrated = true
  await desktopBridge().invoke("resend:session-clear")
}

export function writeResendPkce(pkce: ResendPkce) {
  window.sessionStorage.setItem(PKCE_KEY, JSON.stringify(pkce))
}

export function readResendPkce(): ResendPkce | null {
  const raw = window.sessionStorage.getItem(PKCE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as ResendPkce
  } catch {
    return null
  }
}

export function clearResendPkce() {
  window.sessionStorage.removeItem(PKCE_KEY)
}

export function resendRedirectUri(): string {
  return `${window.location.origin}/resend/callback`
}

export async function resendClientId(redirectUri: string): Promise<string> {
  const saved = window.localStorage.getItem(CLIENT_KEY)
  if (saved) {
    try {
      const parsed = JSON.parse(saved) as { redirectUri: string; clientId: string }
      if (parsed.redirectUri === redirectUri && parsed.clientId) return parsed.clientId
    } catch {
      window.localStorage.removeItem(CLIENT_KEY)
    }
  }
  const res = await desktopFetch("/api/resend/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirectUri }),
  })
  const data = await res.json()
  if (!res.ok || !data.clientId) throw new Error(data.error || "Could not register with Resend")
  window.localStorage.setItem(CLIENT_KEY, JSON.stringify({ redirectUri, clientId: data.clientId }))
  return data.clientId as string
}

let resendConfigQueue: Promise<unknown> = Promise.resolve()

/** One Resend connection. Parallel connect and save share this so they cannot insert two rows. */
export function ensureResendSmtpConfig(): Promise<number> {
  const run = resendConfigQueue.then(async () => {
    const rows = await db.smtpConfigs.toArray()
    const existing = rows.find((item) => inferDeliveryKind(item) === "resend")
    if (existing?.id != null) return existing.id
    return Number(
      await db.smtpConfigs.add({
        kind: "resend",
        name: "Resend",
        host: RESEND_LEGACY_HOST,
        port: 465,
        secure: true,
        username: "resend",
        password: "",
        delayMs: 0,
        maxConnections: 1,
        createdAt: new Date(),
      }),
    )
  })
  resendConfigQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

export async function startResendConnect() {
  const data = (await desktopBridge().invoke("resend:connect")) as ResendConnectResult
  if (!data.ok || !data.accessToken || !data.clientId) {
    throw new Error(data.error || "Could not connect Resend")
  }
  const saved = await writeResendSession({
    accessToken: data.accessToken,
    refreshToken: data.refreshToken || "",
    expiresAt: Date.now() + Number(data.expiresIn ?? 3600) * 1000,
    clientId: data.clientId,
  })
  const configId = await ensureResendSmtpConfig()
  return { ...saved, configId }
}

export async function ensureResendAccessToken(): Promise<string | null> {
  const session = await readResendSession()
  if (!session) return null
  if (session.expiresAt > Date.now() + 30_000) return session.accessToken

  const res = await desktopFetch("/api/resend/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grantType: "refresh_token",
      refreshToken: session.refreshToken,
      clientId: session.clientId,
    }),
  })
  const data = await res.json()
  if (!res.ok || !data.accessToken) {
    await clearResendSession()
    return null
  }
  const next: ResendSession = {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken || session.refreshToken,
    expiresAt: Date.now() + Number(data.expiresIn ?? 3600) * 1000,
    clientId: session.clientId,
  }
  await writeResendSession(next)
  return next.accessToken
}
