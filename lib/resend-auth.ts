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

export function readResendSession(): ResendSession | null {
  if (typeof window === "undefined") return null
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as ResendSession
    if (!parsed.accessToken || !parsed.refreshToken || !parsed.clientId) return null
    return parsed
  } catch {
    return null
  }
}

export function writeResendSession(session: ResendSession) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
}

export function clearResendSession() {
  window.localStorage.removeItem(STORAGE_KEY)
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
  const res = await fetch("/api/resend/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirectUri }),
  })
  const data = await res.json()
  if (!res.ok || !data.clientId) throw new Error(data.error || "Could not register with Resend")
  window.localStorage.setItem(CLIENT_KEY, JSON.stringify({ redirectUri, clientId: data.clientId }))
  return data.clientId as string
}

export async function startResendConnect() {
  const redirectUri = resendRedirectUri()
  const clientId = await resendClientId(redirectUri)
  const verifier = randomToken(64)
  const state = randomToken(24)
  writeResendPkce({ verifier, state, redirectUri, clientId })
  const url = new URL("https://api.resend.com/oauth/authorize")
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("scope", "emails:send")
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", await codeChallenge(verifier))
  url.searchParams.set("code_challenge_method", "S256")
  window.location.assign(url.toString())
}

export async function ensureResendAccessToken(): Promise<string | null> {
  const session = readResendSession()
  if (!session) return null
  if (session.expiresAt > Date.now() + 30_000) return session.accessToken

  const res = await fetch("/api/resend/token", {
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
    clearResendSession()
    return null
  }
  const next: ResendSession = {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken || session.refreshToken,
    expiresAt: Date.now() + Number(data.expiresIn ?? 3600) * 1000,
    clientId: session.clientId,
  }
  writeResendSession(next)
  return next.accessToken
}
