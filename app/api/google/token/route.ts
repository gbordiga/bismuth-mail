const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
const GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo"

function clientCredentials() {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() || ""
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || ""
  return { clientId, clientSecret }
}

async function fetchUserProfile(accessToken: string): Promise<{ email?: string; name?: string }> {
  try {
    const res = await fetch(GOOGLE_USERINFO, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!res.ok) return {}
    const data = (await res.json()) as { email?: string; name?: string }
    return {
      email: typeof data.email === "string" ? data.email : undefined,
      name: typeof data.name === "string" ? data.name : undefined,
    }
  } catch {
    return {}
  }
}

export async function POST(req: Request) {
  if (process.env.NODE_ENV !== "development") {
    return Response.json(
      { error: "Google Drive backup is experimental and only available in development." },
      { status: 404 },
    )
  }

  const { clientId, clientSecret } = clientCredentials()
  if (!clientId || !clientSecret) {
    return Response.json(
      { error: "Google OAuth is not configured. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET." },
      { status: 503 },
    )
  }

  const body = await req.json().catch(() => null)
  const grantType = body?.grantType === "refresh_token" ? "refresh_token" : "authorization_code"

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: grantType,
  })

  if (grantType === "authorization_code") {
    if (
      typeof body?.code !== "string" ||
      typeof body?.codeVerifier !== "string" ||
      typeof body?.redirectUri !== "string"
    ) {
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

  const res = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data.access_token !== "string") {
    return Response.json(
      { error: data.error_description || data.error || "Google token exchange failed" },
      { status: 502 },
    )
  }

  const profile =
    grantType === "authorization_code" ? await fetchUserProfile(data.access_token) : {}

  return Response.json({
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : "",
    expiresIn: Number(data.expires_in ?? 3600),
    email: profile.email,
    name: profile.name,
  })
}
