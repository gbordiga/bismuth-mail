"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  clearGooglePkce,
  isGoogleDriveExperimentalEnabled,
  readGooglePkce,
  writeGoogleSession,
} from "@/lib/google-auth"

export default function GoogleCallbackPage() {
  const router = useRouter()
  const [message, setMessage] = useState("Connecting Google Drive…")

  useEffect(() => {
    void (async () => {
      if (!isGoogleDriveExperimentalEnabled()) {
        setMessage("Google Drive backup is experimental and only available in development.")
        return
      }

      const params = new URLSearchParams(window.location.search)
      const pkce = readGooglePkce()
      const error = params.get("error_description") || params.get("error")
      if (error || !pkce || params.get("state") !== pkce.state || !params.get("code")) {
        setMessage(error || "Google did not return a valid authorization. Try connecting again.")
        return
      }

      const res = await fetch("/api/google/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grantType: "authorization_code",
          code: params.get("code"),
          codeVerifier: pkce.verifier,
          redirectUri: pkce.redirectUri,
        }),
      })
      const data = await res.json().catch(() => ({}))
      clearGooglePkce()
      if (!res.ok || typeof data.accessToken !== "string" || typeof data.refreshToken !== "string" || !data.refreshToken) {
        setMessage(
          data.error ||
            "Could not finish connecting Google Drive. Make sure offline access is granted and try again.",
        )
        return
      }

      writeGoogleSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresAt: Date.now() + Number(data.expiresIn ?? 3600) * 1000,
        email: typeof data.email === "string" ? data.email : undefined,
        name: typeof data.name === "string" ? data.name : undefined,
      })

      router.replace("/backup")
    })()
  }, [router])

  return <p className="p-8 text-sm text-muted-foreground">{message}</p>
}
