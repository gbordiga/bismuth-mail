import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { sanitizeWindowState, type StoredWindowState, type WorkArea } from "@/lib/window-state"

export function windowStateFile(baseDir: string) {
  return join(baseDir, "window-state.json")
}

export async function readWindowState(baseDir: string, workAreas: WorkArea[]): Promise<StoredWindowState> {
  let raw: unknown = null
  try {
    raw = JSON.parse(await readFile(windowStateFile(baseDir), "utf-8"))
  } catch {
    raw = null
  }
  return sanitizeWindowState(raw, workAreas)
}

export async function writeWindowState(baseDir: string, state: StoredWindowState) {
  const target = windowStateFile(baseDir)
  const temp = `${target}.tmp`
  await mkdir(baseDir, { recursive: true })
  await writeFile(temp, JSON.stringify(state), "utf-8")
  await rename(temp, target)
}
