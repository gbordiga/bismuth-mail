import { createServer, type Server } from "node:http"

export interface OAuthLoopback {
  redirectUri: string
  result: Promise<{ code: string; state: string }>
  close: () => void
}

export function openOAuthLoopback(timeoutMs = 180_000): Promise<OAuthLoopback> {
  return new Promise((resolve, reject) => {
    let resultResolve: (value: { code: string; state: string }) => void = () => undefined
    let resultReject: (error: Error) => void = () => undefined
    const result = new Promise<{ code: string; state: string }>((res, rej) => {
      resultResolve = res
      resultReject = rej
    })
    let settled = false
    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1")
      res.setHeader("content-type", "text/html; charset=utf-8")
      if (url.pathname !== "/callback") {
        res.statusCode = 404
        res.end("<p>Not found.</p>")
        return
      }
      const code = url.searchParams.get("code")
      const state = url.searchParams.get("state")
      const error = url.searchParams.get("error_description") || url.searchParams.get("error")
      if (!code || !state || error) {
        res.end("<p>Resend did not return a valid authorization. You can close this tab.</p>")
        if (!settled) {
          settled = true
          resultReject(new Error(error || "Missing authorization code"))
        }
      } else {
        res.end("<p>Connected. You can close this tab and return to Bismuth Mail.</p>")
        if (!settled) {
          settled = true
          resultResolve({ code, state })
        }
      }
      setTimeout(() => server.close(), 250)
    })
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resultReject(new Error("Timed out waiting for Resend"))
      }
      server.close()
    }, timeoutMs)
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (!address || typeof address === "string") {
        clearTimeout(timer)
        reject(new Error("Could not bind the Resend callback"))
        return
      }
      resolve({
        redirectUri: `http://127.0.0.1:${address.port}/callback`,
        result,
        close: () => {
          clearTimeout(timer)
          server.close()
        },
      })
    })
  })
}
