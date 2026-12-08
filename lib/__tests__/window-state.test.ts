import { describe, expect, it } from "vitest"
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  sanitizeWindowState,
} from "@/lib/window-state"

const primary = { x: 0, y: 0, width: 1920, height: 1080 }
const secondary = { x: 1920, y: 0, width: 1920, height: 1080 }

describe("sanitizeWindowState", () => {
  it("centers a default window when nothing was saved", () => {
    const state = sanitizeWindowState(null, [primary])
    expect(state.maximized).toBe(false)
    expect(state.bounds).toEqual({
      x: Math.round((1920 - DEFAULT_WINDOW_WIDTH) / 2),
      y: Math.round((1080 - DEFAULT_WINDOW_HEIGHT) / 2),
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
    })
  })

  it("restores a window that is on screen", () => {
    const state = sanitizeWindowState({ bounds: { x: 100, y: 80, width: 1280, height: 840 }, maximized: true }, [
      primary,
    ])
    expect(state).toEqual({ bounds: { x: 100, y: 80, width: 1280, height: 840 }, maximized: true })
  })

  it("restores a window on a second display", () => {
    const state = sanitizeWindowState({ bounds: { x: 2000, y: 100, width: 1280, height: 840 } }, [primary, secondary])
    expect(state.bounds).toEqual({ x: 2000, y: 100, width: 1280, height: 840 })
    expect(state.maximized).toBe(false)
  })

  it("falls back to the primary display when that monitor is gone", () => {
    const saved = { bounds: { x: 2400, y: 60, width: 1280, height: 840 } }
    const state = sanitizeWindowState(saved, [primary])
    expect(state.bounds).toEqual(sanitizeWindowState(null, [primary]).bounds)
  })

  it("recenters a window dragged almost off the edge", () => {
    const state = sanitizeWindowState({ bounds: { x: 1900, y: 1000, width: 1280, height: 840 } }, [primary])
    expect(state.bounds).toEqual(sanitizeWindowState(null, [primary]).bounds)
  })

  it("clamps a window smaller than the minimum size", () => {
    const state = sanitizeWindowState({ bounds: { x: 10, y: 10, width: 320, height: 200 } }, [primary])
    expect(state.bounds.width).toBe(MIN_WINDOW_WIDTH)
    expect(state.bounds.height).toBe(MIN_WINDOW_HEIGHT)
  })

  it("shrinks the default to fit a small display", () => {
    const small = { x: 0, y: 0, width: 1024, height: 700 }
    const state = sanitizeWindowState(null, [small])
    expect(state.bounds.width).toBe(1024)
    expect(state.bounds.height).toBe(700)
    expect(state.bounds.x).toBe(0)
    expect(state.bounds.y).toBe(0)
  })

  it("ignores a corrupt state file", () => {
    for (const raw of [null, "nope", 42, {}, { bounds: {} }, { bounds: { x: "a", y: 0, width: 1, height: 1 } }]) {
      expect(sanitizeWindowState(raw, [primary]).bounds).toEqual(sanitizeWindowState(null, [primary]).bounds)
    }
  })
})
