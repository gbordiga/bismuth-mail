import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readWindowState, windowStateFile, writeWindowState } from "./window-state"

const primary = { x: 0, y: 0, width: 1920, height: 1080 }

describe("window state file", () => {
  let dir = ""

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "bismuth-window-"))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("uses a centered default when no file exists yet", async () => {
    const state = await readWindowState(dir, [primary])
    expect(state.maximized).toBe(false)
    expect(state.bounds.width).toBe(1280)
  })

  it("round-trips the saved geometry", async () => {
    const saved = { bounds: { x: 120, y: 90, width: 1400, height: 900 }, maximized: true }
    await writeWindowState(dir, saved)
    expect(JSON.parse(readFileSync(windowStateFile(dir), "utf-8"))).toEqual(saved)
    expect(await readWindowState(dir, [primary])).toEqual(saved)
  })

  it("falls back to the default when the file is corrupt", async () => {
    writeFileSync(windowStateFile(dir), "{not json", "utf-8")
    const state = await readWindowState(dir, [primary])
    expect(state.bounds.width).toBe(1280)
    expect(state.maximized).toBe(false)
  })
})
