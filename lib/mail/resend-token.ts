const RESEND_TOKEN = "https://api.resend.com/oauth/token"

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const clientId = typeof body?.clientId === "string" ? body.clientId : ""
  const grantType = body?.grantType === "refresh_token" ? "refresh_token" : "authorization_code"
  if (!clientId) return Response.json({ error: "Missing client" }, { status: 400 })

  const params = new URLSearchParams({
    grant_type: grantType,
    client_id: clientId,
  })
  if (grantType === "authorization_code") {
    if (typeof body?.code !== "string" || typeof body?.codeVerifier !== "string" || typeof body?.redirectUri !== "string") {
      return Response.json({ error: "Missing authorization code" }, { status: 400 })
    }
    params.set("code", body.code)
    params.set("code_verifier", body.codeVerifier)
    params.set("redirect_uri", body.redirectUri)
  } else {
    if (typeof body?.refreshToken !== "string") {
      return Response.json({ error: "Missing refresh token" }, { status: 400 })
    }
    params.set("refresh_token", body.refreshToken)
  }

  const res = await fetch(RESEND_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data.access_token !== "string") {
    return Response.json({ error: data.error_description || data.error || "Resend token exchange failed" }, { status: 502 })
  }
  return Response.json({
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : "",
    expiresIn: Number(data.expires_in ?? 3600),
  })
}
