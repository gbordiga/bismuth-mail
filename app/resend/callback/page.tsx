"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { clearResendPkce, readResendPkce, writeResendSession } from "@/lib/resend-auth"
import { db } from "@/lib/db"

export default function ResendCallbackPage() {
  const router = useRouter()
  const [message, setMessage] = useState("Connecting Resend…")

  useEffect(() => {
    void (async () => {
      const params = new URLSearchParams(window.location.search)
      const pkce = readResendPkce()
      const error = params.get("error_description") || params.get("error")
      if (error || !pkce || params.get("state") !== pkce.state || !params.get("code")) {
        setMessage(error || "Resend did not return a valid authorization. Try connecting again.")
        return
      }

      const res = await fetch("/api/resend/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grantType: "authorization_code",
          code: params.get("code"),
          codeVerifier: pkce.verifier,
          redirectUri: pkce.redirectUri,
          clientId: pkce.clientId,
        }),
      })
      const data = await res.json()
      clearResendPkce()
      if (!res.ok || !data.accessToken) {
        setMessage(data.error || "Could not finish connecting Resend.")
        return
      }

      writeResendSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresAt: Date.now() + Number(data.expiresIn ?? 3600) * 1000,
        clientId: pkce.clientId,
      })

      const existing = await db.smtpConfigs.filter((item) => item.host === "smtp.resend.com").first()
      if (!existing) {
        await db.smtpConfigs.add({
          name: "Resend",
          host: "smtp.resend.com",
          port: 465,
          secure: true,
          username: "resend",
          password: "",
          delayMs: 0,
          maxConnections: 2,
          createdAt: new Date(),
        })
      }
      router.replace("/smtp")
    })()
  }, [router])

  return <p className="p-8 text-sm text-muted-foreground">{message}</p>
}
