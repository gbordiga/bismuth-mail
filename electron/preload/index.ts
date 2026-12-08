import { contextBridge, ipcRenderer } from "electron"

const invokeChannels = new Set([
  "http:call",
  "send:abort",
  "send:activity",
  "app:close-reason",
  "resend:connect",
  "resend:session-read",
  "resend:session-write",
  "resend:session-clear",
  "backup:settings",
  "backup:pick",
  "backup:clear",
  "backup:reveal",
  "backup:autosave",
  "backup:write",
  "backup:read",
  "backup:flush-done",
  "update:check",
  "update:download",
  "update:install",
  "window:minimize",
  "window:toggle-maximize",
  "window:close",
  "window:state",
])

const eventChannels = new Set([
  "update:available",
  "update:progress",
  "update:downloaded",
  "update:error",
  "window:maximized",
  "backup:flush",
  "app:close-request",
])

contextBridge.exposeInMainWorld("bismuth", {
  invoke(channel: string, payload?: unknown) {
    if (!invokeChannels.has(channel)) throw new Error(`Blocked channel: ${channel}`)
    return ipcRenderer.invoke(channel, payload)
  },
  on(channel: string, listener: (payload: unknown) => void) {
    if (!eventChannels.has(channel)) throw new Error(`Blocked event: ${channel}`)
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  },
})
