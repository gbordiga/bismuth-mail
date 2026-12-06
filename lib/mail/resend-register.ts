const RESEND_REGISTER = "https://api.resend.com/oauth/register"

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const redirectUri = typeof body?.redirectUri === "string" ? body.redirectUri : ""
  let parsed: URL
  try {
    parsed = new URL(redirectUri)
  } catch {
    return Response.json({ error: "Invalid redirect URI" }, { status: 400 })
  }
  const loopback =
    parsed.protocol === "http:" &&
    parsed.hostname === "127.0.0.1" &&
    (parsed.pathname === "/callback" || parsed.pathname === "/resend/callback")
  if (!loopback) {
    return Response.json({ error: "Redirect URI must be the local callback" }, { status: 400 })
  }

  const res = await fetch(RESEND_REGISTER, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Bismuth Mail",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "emails:send",
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data.client_id !== "string") {
    return Response.json({ error: data.error_description || data.error || "Could not register with Resend" }, { status: 502 })
  }
  return Response.json({ clientId: data.client_id })
}
