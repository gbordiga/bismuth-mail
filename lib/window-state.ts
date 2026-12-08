export const MIN_WINDOW_WIDTH = 960
export const MIN_WINDOW_HEIGHT = 640
export const DEFAULT_WINDOW_WIDTH = 1280
export const DEFAULT_WINDOW_HEIGHT = 840

/** A restored window must show at least this much of its title bar, or it cannot be grabbed. */
const MIN_VISIBLE_WIDTH = 160
const MIN_VISIBLE_HEIGHT = 48

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface WorkArea {
  x: number
  y: number
  width: number
  height: number
}

export interface StoredWindowState {
  bounds: WindowBounds
  maximized: boolean
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

/** How much of the window falls inside a display, in each direction. */
function sharedWith(bounds: WindowBounds, area: WorkArea) {
  return {
    width: Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x),
    height: Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y),
  }
}

function centeredDefault(area: WorkArea): WindowBounds {
  const width = Math.max(MIN_WINDOW_WIDTH, Math.min(DEFAULT_WINDOW_WIDTH, area.width))
  const height = Math.max(MIN_WINDOW_HEIGHT, Math.min(DEFAULT_WINDOW_HEIGHT, area.height))
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  }
}

/**
 * Turns whatever was on disk into a window geometry worth restoring: numbers are clamped to
 * the minimum size, and a window that no longer lands on a display (unplugged monitor,
 * changed resolution) falls back to a centered default on the primary display.
 */
export function sanitizeWindowState(raw: unknown, workAreas: WorkArea[]): StoredWindowState {
  const primary = workAreas[0] ?? {
    x: 0,
    y: 0,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  }
  const fallback: StoredWindowState = { bounds: centeredDefault(primary), maximized: false }
  if (!raw || typeof raw !== "object") return fallback

  const record = raw as { bounds?: Partial<WindowBounds>; maximized?: unknown }
  const bounds = record.bounds
  if (!bounds) return fallback
  const { x, y, width, height } = bounds
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width) || !isFiniteNumber(height)) {
    return fallback
  }

  const candidate: WindowBounds = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(Math.max(MIN_WINDOW_WIDTH, width)),
    height: Math.round(Math.max(MIN_WINDOW_HEIGHT, height)),
  }

  const reachable = workAreas.some((area) => {
    const shared = sharedWith(candidate, area)
    return shared.width >= MIN_VISIBLE_WIDTH && shared.height >= MIN_VISIBLE_HEIGHT
  })
  if (!reachable) return fallback

  return { bounds: candidate, maximized: record.maximized === true }
}
