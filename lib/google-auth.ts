const STORAGE_KEY = "bismuth-google-oauth"
const PKCE_KEY = "bismuth-google-pkce"
const AUTOSAVE_KEY = "bismuth-google-drive-autosave"
const FILE_ID_KEY = "bismuth-google-drive-latest-file-id"
const FOLDER_ID_KEY = "bismuth-google-drive-folder-id"

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/drive.file",
].join(" ")

export interface GoogleSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
  email?: string
  name?: string
}

export interface GooglePkce {
  verifier: string
  state: string
  redirectUri: string
}

function base64url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

function randomToken(size = 32): string {
  const bytes = new Uint8Array(size)
  crypto.getRandomValues(bytes)
  return base64url(bytes)
}

async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  return base64url(new Uint8Array(digest))
}

/** Dev-only experimental flag — never enabled in production builds. */
export function isGoogleDriveExperimentalEnabled(): boolean {
  return process.env.NODE_ENV === "development"
}

export function googleClientId(): string {
  if (!isGoogleDriveExperimentalEnabled()) return ""
  return process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() || ""
}

export function isGoogleOAuthConfigured(): boolean {
  return isGoogleDriveExperimentalEnabled() && googleClientId().length > 0
}

export function googleRedirectUri(): string {
  return `${window.location.origin}/google/callback`
}

export function readGoogleSession(): GoogleSession | null {
  if (typeof window === "undefined") return null
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as GoogleSession
    if (!parsed.accessToken || !parsed.refreshToken) return null
    return parsed
  } catch {
    return null
  }
}

export function writeGoogleSession(session: GoogleSession) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
}

export function clearGoogleSession() {
  window.localStorage.removeItem(STORAGE_KEY)
  window.localStorage.removeItem(FILE_ID_KEY)
  window.localStorage.removeItem(FOLDER_ID_KEY)
}

export function writeGooglePkce(pkce: GooglePkce) {
  window.sessionStorage.setItem(PKCE_KEY, JSON.stringify(pkce))
}

export function readGooglePkce(): GooglePkce | null {
  const raw = window.sessionStorage.getItem(PKCE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as GooglePkce
  } catch {
    return null
  }
}

export function clearGooglePkce() {
  window.sessionStorage.removeItem(PKCE_KEY)
}

export function isGoogleDriveAutosaveEnabled(): boolean {
  if (typeof window === "undefined") return false
  return window.localStorage.getItem(AUTOSAVE_KEY) === "1"
}

export function setGoogleDriveAutosaveEnabled(enabled: boolean) {
  if (typeof window === "undefined") return
  if (enabled) window.localStorage.setItem(AUTOSAVE_KEY, "1")
  else window.localStorage.removeItem(AUTOSAVE_KEY)
}

export function readDriveLatestFileId(): string | null {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(FILE_ID_KEY)
}

export function writeDriveLatestFileId(fileId: string) {
  window.localStorage.setItem(FILE_ID_KEY, fileId)
}

export function clearDriveLatestFileId() {
  window.localStorage.removeItem(FILE_ID_KEY)
}

export function readDriveFolderId(): string | null {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(FOLDER_ID_KEY)
}

export function writeDriveFolderId(folderId: string) {
  window.localStorage.setItem(FOLDER_ID_KEY, folderId)
}

export async function startGoogleConnect() {
  if (!isGoogleDriveExperimentalEnabled()) {
    throw new Error("Google Drive backup is experimental and only available in development.")
  }
  const clientId = googleClientId()
  if (!clientId) {
    throw new Error("Google OAuth is not configured. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID.")
  }
  const redirectUri = googleRedirectUri()
  const verifier = randomToken(64)
  const state = randomToken(24)
  writeGooglePkce({ verifier, state, redirectUri })

  const url = new URL(GOOGLE_AUTH)
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", SCOPES)
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", await codeChallenge(verifier))
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("access_type", "offline")
  url.searchParams.set("prompt", "consent")
  window.location.assign(url.toString())
}

export async function ensureGoogleAccessToken(): Promise<string | null> {
  if (!isGoogleDriveExperimentalEnabled()) return null
  const session = readGoogleSession()
  if (!session) return null
  if (session.expiresAt > Date.now() + 60_000) return session.accessToken

  const res = await fetch("/api/google/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grantType: "refresh_token",
      refreshToken: session.refreshToken,
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data.accessToken !== "string") {
    clearGoogleSession()
    return null
  }

  const next: GoogleSession = {
    accessToken: data.accessToken,
    refreshToken: typeof data.refreshToken === "string" && data.refreshToken ? data.refreshToken : session.refreshToken,
    expiresAt: Date.now() + Number(data.expiresIn ?? 3600) * 1000,
    email: typeof data.email === "string" ? data.email : session.email,
    name: typeof data.name === "string" ? data.name : session.name,
  }
  writeGoogleSession(next)
  return next.accessToken
}
