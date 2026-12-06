import { useEffect, useState } from "react"

function control(channel: "window:minimize" | "window:toggle-maximize" | "window:close") {
  void window.bismuth?.invoke(channel).catch(() => undefined)
}

export function WindowTitleBar() {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const bridge = window.bismuth
    if (!bridge) return
    void bridge.invoke("window:state").then((state) => {
      const value = state as { maximized?: boolean } | null
      setMaximized(Boolean(value?.maximized))
    })
    return bridge.on("window:maximized", (payload) => {
      setMaximized(Boolean(payload))
    })
  }, [])

  return (
    <header className="window-titlebar" onDoubleClick={() => control("window:toggle-maximize")}>
      <span className="window-titlebar-label">Bismuth Mail</span>
      <div className="window-titlebar-controls">
        <button type="button" aria-label="Minimize" onClick={() => control("window:minimize")}>
          <span className="window-glyph window-glyph-min" />
        </button>
        <button
          type="button"
          aria-label={maximized ? "Restore" : "Maximize"}
          onClick={() => control("window:toggle-maximize")}
        >
          <span className={maximized ? "window-glyph window-glyph-restore" : "window-glyph window-glyph-max"} />
        </button>
        <button type="button" aria-label="Close" data-close="" onClick={() => control("window:close")}>
          <span className="window-glyph window-glyph-close" />
        </button>
      </div>
    </header>
  )
}
