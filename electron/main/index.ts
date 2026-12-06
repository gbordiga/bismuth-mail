import { app, BrowserWindow, ipcMain, shell } from "electron"
import { join } from "node:path"
import { abortSend, dispatchHttp, type HttpCall } from "./ipc/dispatch"
import {
  clearBackupFolder,
  getBackupSettings,
  pickBackupFolder,
  readLatestBackup,
  setBackupAutosave,
  writeLatestBackup,
} from "./ipc/backup"
import { connectResend } from "./ipc/resend-connect"
import { clearResendSessionFile, readResendSessionFile, writeResendSessionFile } from "./ipc/resend-session"
import { registerUpdater } from "./ipc/updater"

let mainWindow: BrowserWindow | null = null

function isDevUrl(url: string) {
  const dev = process.env.ELECTRON_RENDERER_URL
  return Boolean(dev && url.startsWith(dev))
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: "Bismuth Mail",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:")) void shell.openExternal(url)
    return { action: "deny" }
  })

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("file:") || isDevUrl(url)) return
    event.preventDefault()
    if (url.startsWith("https:")) void shell.openExternal(url)
  })

  if (app.isPackaged) {
    mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'",
          ],
        },
      })
    })
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"))
  }
}

function registerIpc() {
  ipcMain.handle("http:call", (_event, input: HttpCall) => dispatchHttp(input))
  ipcMain.handle("send:abort", () => abortSend())
  ipcMain.handle("resend:connect", () => connectResend())
  ipcMain.handle("resend:session-read", () => readResendSessionFile())
  ipcMain.handle("resend:session-write", (_event, payload: unknown) => writeResendSessionFile(payload))
  ipcMain.handle("resend:session-clear", () => clearResendSessionFile())
  ipcMain.handle("backup:settings", () => getBackupSettings())
  ipcMain.handle("backup:pick", () => pickBackupFolder())
  ipcMain.handle("backup:clear", () => clearBackupFolder())
  ipcMain.handle("backup:autosave", (_event, payload: { enabled?: boolean }) => setBackupAutosave(Boolean(payload?.enabled)))
  ipcMain.handle("backup:write", (_event, payload: { json?: string }) => {
    if (typeof payload?.json !== "string") throw new Error("Missing backup payload")
    return writeLatestBackup(payload.json)
  })
  ipcMain.handle("backup:read", () => readLatestBackup())
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(() => {
    registerIpc()
    registerUpdater(() => mainWindow)
    createWindow()
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit()
  })
}
