import { app, BrowserWindow, ipcMain, Menu, shell } from "electron"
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

function sendMaximized(win: BrowserWindow) {
  win.webContents.send("window:maximized", win.isMaximized())
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: "Bismuth Mail",
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: "#241820",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.removeMenu()
  mainWindow.on("maximize", () => {
    if (mainWindow) sendMaximized(mainWindow)
  })
  mainWindow.on("unmaximize", () => {
    if (mainWindow) sendMaximized(mainWindow)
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
  ipcMain.handle("window:minimize", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.handle("window:toggle-maximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  ipcMain.handle("window:close", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
  ipcMain.handle("window:state", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return { maximized: win?.isMaximized() ?? false }
  })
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

Menu.setApplicationMenu(null)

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
