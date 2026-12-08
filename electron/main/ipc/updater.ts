import { app, BrowserWindow, ipcMain } from "electron"
import electronUpdater from "electron-updater"

const { autoUpdater } = electronUpdater

export function registerUpdater(getWindow: () => BrowserWindow | null, beforeInstall?: () => Promise<void>) {
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  const send = (channel: string, payload?: unknown) => {
    getWindow()?.webContents.send(channel, payload)
  }

  autoUpdater.on("update-available", (info) => send("update:available", info))
  autoUpdater.on("download-progress", (progress) => send("update:progress", progress))
  autoUpdater.on("update-downloaded", (info) => send("update:downloaded", info))
  autoUpdater.on("error", (error) => send("update:error", { message: error.message }))

  ipcMain.handle("update:check", async () => {
    if (!app.isPackaged) return { supported: false }
    const result = await autoUpdater.checkForUpdates()
    return { supported: true, version: result?.updateInfo.version ?? null }
  })
  ipcMain.handle("update:download", async () => {
    if (!app.isPackaged) return { supported: false }
    await autoUpdater.downloadUpdate()
    return { supported: true }
  })
  ipcMain.handle("update:install", async () => {
    if (!app.isPackaged) return { supported: false }
    // Install quits the app, which skips the close flush; save the snapshot first.
    await beforeInstall?.().catch(() => undefined)
    autoUpdater.quitAndInstall()
    return { supported: true }
  })

  if (app.isPackaged) {
    void autoUpdater.checkForUpdates().catch((error: unknown) => {
      send("update:error", { message: error instanceof Error ? error.message : "Update check failed" })
    })
  }
}
