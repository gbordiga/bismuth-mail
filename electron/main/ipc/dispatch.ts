import { app } from "electron"
import { join } from "node:path"
import { readChangelogFile } from "@/lib/mail/changelog"
import { POST as resendRegister } from "@/lib/mail/resend-register"
import { POST as resendSend } from "@/lib/mail/resend-send"
import { POST as resendSendBatch } from "@/lib/mail/resend-send-batch"
import { POST as resendTest } from "@/lib/mail/resend-test"
import { POST as resendToken } from "@/lib/mail/resend-token"
import { abortActiveSend, POST as smtpSendBatch } from "@/lib/mail/smtp-send-batch"
import { POST as smtpSend } from "@/lib/mail/smtp-send"
import { POST as smtpTest } from "@/lib/mail/smtp-test"

export interface HttpCall {
  path: string
  method?: string
  headers?: Record<string, string>
  body?: string | null
}

function changelogPath() {
  if (app.isPackaged) return join(process.resourcesPath, "changelog.yaml")
  return join(process.cwd(), "changelog.yaml")
}

async function toResult(res: Response) {
  const body = await res.json().catch(() => ({}))
  return { status: res.status, body }
}

export async function dispatchHttp(input: HttpCall) {
  const method = input.method ?? "GET"
  const req = new Request(`http://127.0.0.1${input.path}`, {
    method,
    headers: input.headers,
    body: method === "GET" || method === "HEAD" ? undefined : (input.body ?? undefined),
  })
  switch (input.path) {
    case "/api/smtp/test":
      return toResult(await smtpTest(req))
    case "/api/smtp/send":
      return toResult(await smtpSend(req))
    case "/api/smtp/send-batch":
      return toResult(await smtpSendBatch(req))
    case "/api/resend/test":
      return toResult(await resendTest(req))
    case "/api/resend/send":
      return toResult(await resendSend(req))
    case "/api/resend/send-batch":
      return toResult(await resendSendBatch(req))
    case "/api/resend/register":
      return toResult(await resendRegister(req))
    case "/api/resend/token":
      return toResult(await resendToken(req))
    case "/api/changelog":
      try {
        return { status: 200, body: readChangelogFile(changelogPath()) }
      } catch {
        return { status: 500, body: { error: "Failed to load changelog" } }
      }
    default:
      return { status: 404, body: { error: "Not found" } }
  }
}

export function abortSend() {
  abortActiveSend()
  return { ok: true }
}
