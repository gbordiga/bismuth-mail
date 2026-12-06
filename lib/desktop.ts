export interface DesktopHttpResult {
  status: number
  body: unknown
}

export interface ResendConnectResult {
  ok: boolean
  error?: string
  accessToken?: string
  refreshToken?: string
  expiresIn?: number
  clientId?: string
}

type UpdateListener = (payload: unknown) => void

export interface BismuthBridge {
  invoke(channel: string, payload?: unknown): Promise<unknown>
  on(channel: string, listener: UpdateListener): () => void
}

export function desktopBridge(): BismuthBridge {
  const bridge = window.bismuth
  if (!bridge) throw new Error("Desktop bridge is unavailable")
  return bridge
}

export async function desktopFetch(path: string, init?: RequestInit): Promise<Response> {
  const headers: Record<string, string> = {}
  new Headers(init?.headers).forEach((value, key) => {
    headers[key] = value
  })
  if (init?.signal?.aborted) {
    return new Response(JSON.stringify({ error: "Aborted" }), {
      status: 499,
      headers: { "content-type": "application/json" },
    })
  }
  const abort = () => {
    void desktopBridge().invoke("send:abort").catch(() => undefined)
  }
  init?.signal?.addEventListener("abort", abort, { once: true })
  try {
    const result = (await desktopBridge().invoke("http:call", {
      path,
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? init.body : null,
    })) as DesktopHttpResult
    return new Response(JSON.stringify(result.body ?? {}), {
      status: result.status,
      headers: { "content-type": "application/json" },
    })
  } finally {
    init?.signal?.removeEventListener("abort", abort)
  }
}
