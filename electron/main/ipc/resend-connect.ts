import { createHash, randomBytes } from "node:crypto"
import { shell } from "electron"
import { POST as registerPost } from "@/lib/mail/resend-register"
import { POST as tokenPost } from "@/lib/mail/resend-token"
import { openOAuthLoopback } from "../oauth-loopback"

function base64url(bytes: Buffer): string {
  return bytes.toString("base64url")
}

export async function connectResend() {
  const loopback = await openOAuthLoopback()
  try {
    const registerRes = await registerPost(
      new Request("http://127.0.0.1/api/resend/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirectUri: loopback.redirectUri }),
      }),
    )
    const registered = (await registerRes.json()) as { clientId?: string; error?: string }
    if (!registerRes.ok || !registered.clientId) {
      return { ok: false as const, error: registered.error || "Could not register with Resend" }
    }

    const verifier = base64url(randomBytes(64))
    const state = base64url(randomBytes(24))
    const challenge = base64url(createHash("sha256").update(verifier).digest())
    const url = new URL("https://api.resend.com/oauth/authorize")
    url.searchParams.set("client_id", registered.clientId)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("redirect_uri", loopback.redirectUri)
    url.searchParams.set("scope", "emails:send")
    url.searchParams.set("state", state)
    url.searchParams.set("code_challenge", challenge)
    url.searchParams.set("code_challenge_method", "S256")
    await shell.openExternal(url.toString())

    const callback = await loopback.result
    if (callback.state !== state) return { ok: false as const, error: "Resend state did not match" }

    const tokenRes = await tokenPost(
      new Request("http://127.0.0.1/api/resend/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          grantType: "authorization_code",
          code: callback.code,
          codeVerifier: verifier,
          redirectUri: loopback.redirectUri,
          clientId: registered.clientId,
        }),
      }),
    )
    const tokens = (await tokenRes.json()) as {
      accessToken?: string
      refreshToken?: string
      expiresIn?: number
      error?: string
    }
    if (!tokenRes.ok || !tokens.accessToken) {
      return { ok: false as const, error: tokens.error || "Could not finish connecting Resend" }
    }
    return {
      ok: true as const,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? "",
      expiresIn: tokens.expiresIn ?? 3600,
      clientId: registered.clientId,
    }
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Could not connect Resend" }
  } finally {
    loopback.close()
  }
}
