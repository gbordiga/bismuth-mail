export async function POST(req: Request) {
  // A bare "Bearer" with nothing after it must not be treated as a token.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s*/i, "").trim() ?? ""
  if (!token) {
    return Response.json({ success: false, message: "Connect Resend or paste an API key" }, { status: 401 })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch("https://api.resend.com/domains", {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
    if (res.ok || res.status === 403) {
      return Response.json({ success: true })
    }
    const data = await res.json().catch(() => ({}))
    return Response.json({
      success: false,
      message: data.message || data.error || `Resend returned ${res.status}`,
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError"
    return Response.json({
      success: false,
      message: timedOut ? "Resend API timed out" : "Could not reach Resend",
    })
  } finally {
    clearTimeout(timer)
  }
}
