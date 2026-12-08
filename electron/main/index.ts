import { app, BrowserWindow, dialog, ipcMain, Menu, powerSaveBlocker, screen, shell } from "electron"
import { join } from "node:path"
import { abortSend, dispatchHttp, type HttpCall } from "./ipc/dispatch"
import {
  clearBackupFolder,
  getBackupSettings,
  pickBackupFolder,
  readLatestBackup,
  revealBackupFolder,
  setBackupAutosave,
  writeLatestBackup,
} from "./ipc/backup"
import { connectResend } from "./ipc/resend-connect"
import { clearResendSessionFile, readResendSessionFile, writeResendSessionFile } from "./ipc/resend-session"
import { registerUpdater } from "./ipc/updater"
import { readWindowState, writeWindowState } from "./window-state"
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, type StoredWindowState } from "@/lib/window-state"

let mainWindow: BrowserWindow | null = null
let pendingFlush: (() => void) | null = null
let pendingCloseReason: {
  promise: Promise<string | null>
  settle: (reason: string | null) => void
} | null = null
/** True once the session state is saved, so closing and quitting stop intercepting. */
let sessionSaved = false
/** The in-flight save-then-destroy run, shared by a close and a quit that overlap. */
let saveAndDestroyRun: Promise<void> | null = null
/** The in-flight shutdown run, so a close and a Cmd+Q never stack two confirmations. */
let shutdownRun: Promise<boolean> | null = null
/** True when a quit arrived while a close was still saving. */
let quitPending = false
/** Held while a send runs, so the machine does not sleep through it. */
let sendBlockerId: number | null = null
/** One automatic reload after a renderer crash, so a crash loop cannot spin forever. */
let rendererReloads = 0

function isDevUrl(url: string) {
  const dev = process.env.ELECTRON_RENDERER_URL
  return Boolean(dev && url.startsWith(dev))
}

/**
 * Asks the renderer to write the latest snapshot before the window closes.
 * Resolves once it confirms, or after a short wait so closing never hangs.
 */
function flushBackup(win: BrowserWindow, timeoutMs = 1500) {
  return new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      pendingFlush = null
      resolve()
    }
    pendingFlush = finish
    if (win.isDestroyed() || win.webContents.isDestroyed()) {
      finish()
      return
    }
    win.webContents.send("backup:flush")
    setTimeout(finish, timeoutMs)
  })
}

/**
 * Asks the renderer whether it objects to closing (an in-flight send, a draft with unsaved
 * edits). Resolves with the reason to show, or null when closing is fine.
 */
function askCloseReason(win: BrowserWindow, timeoutMs = 2500) {
  // A close and a quit can overlap (Cmd+Q while the close handler runs): answer both with
  // the same question instead of racing two replies.
  if (pendingCloseReason) return pendingCloseReason.promise

  let settle: (reason: string | null) => void = () => undefined
  const promise = new Promise<string | null>((resolve) => {
    let settled = false
    settle = (reason: string | null) => {
      if (settled) return
      settled = true
      pendingCloseReason = null
      resolve(reason)
    }
  })
  pendingCloseReason = { promise, settle }

  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    settle(null)
    return promise
  }
  win.webContents.send("app:close-request")
  setTimeout(() => settle(null), timeoutMs)
  return promise
}

function sendMaximized(win: BrowserWindow) {
  win.webContents.send("window:maximized", win.isMaximized())
}

function currentWorkAreas() {
  return screen.getAllDisplays().map((display) => display.workArea)
}

function windowStateDir() {
  return app.getPath("userData")
}

async function persistWindowState(win: BrowserWindow) {
  if (win.isDestroyed()) return
  const bounds = win.getNormalBounds()
  const state: StoredWindowState = {
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    maximized: win.isMaximized(),
  }
  try {
    await writeWindowState(windowStateDir(), state)
  } catch (error) {
    console.warn("[bismuth] Could not save the window position:", error)
  }
}

/** Writes the snapshot and the window geometry, the work every quit path has to finish first. */
async function saveSessionState(win: BrowserWindow) {
  await Promise.all([flushBackup(win), persistWindowState(win)])
}

/** Keeps the sleep blocker in step with the renderer's send flag. */
function setSendingActivity(sending: boolean) {
  if (sending) {
    if (sendBlockerId === null || !powerSaveBlocker.isStarted(sendBlockerId)) {
      sendBlockerId = powerSaveBlocker.start("prevent-app-suspension")
    }
    return
  }
  if (sendBlockerId !== null) {
    if (powerSaveBlocker.isStarted(sendBlockerId)) powerSaveBlocker.stop(sendBlockerId)
    sendBlockerId = null
  }
}

/**
 * Saves, then destroys the window. Destroying instead of closing skips beforeunload, which
 * the renderer cannot answer once the session is being torn down anyway. A close and a quit
 * can both call this, so the work runs once.
 */
function saveAndDestroy(win: BrowserWindow) {
  if (!saveAndDestroyRun) {
    saveAndDestroyRun = (async () => {
      await saveSessionState(win)
      sessionSaved = true
      setSendingActivity(false)
      if (!win.isDestroyed()) win.destroy()
    })()
  }
  return saveAndDestroyRun
}

/**
 * One shutdown for both the close button and Cmd+Q: ask the renderer, confirm once if it
 * objects, then save and destroy. Shares its run so two triggers do not stack two dialogs.
 * Resolves false when the person chose to keep working.
 */
function requestShutdown(win: BrowserWindow, quit: boolean): Promise<boolean> {
  // A quit that arrives during a plain close still has to quit once the save is done.
  if (quit) quitPending = true
  if (shutdownRun) return shutdownRun
  shutdownRun = (async () => {
    const reason = await askCloseReason(win)
    if (reason && !confirmClose(win, reason)) {
      shutdownRun = null
      quitPending = false
      return false
    }
    await saveAndDestroy(win)
    if (quitPending) app.quit()
    return true
  })()
  return shutdownRun
}

/**
 * A minimal menu keeps the standard editing shortcuts working. macOS needs it for Cmd+C/V/A
 * and Cmd+Q; Windows and Linux use the app's own title bar and shortcuts.
 */
function installApplicationMenu() {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null)
    return
  }
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [{ role: "togglefullscreen" }],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** True when the person chose to close anyway. */
function confirmClose(win: BrowserWindow, reason: string) {
  const choice = dialog.showMessageBoxSync(win, {
    type: "warning",
    buttons: ["Keep working", "Close anyway"],
    defaultId: 0,
    cancelId: 0,
    title: "Close Bismuth Mail?",
    message: reason,
    detail: "Closing now stops what is in progress. Everything already saved stays on this computer.",
  })
  return choice === 1
}

function createWindow(state: StoredWindowState) {
  // A new window (macOS activate after a close) gets its own save-then-destroy cycle.
  sessionSaved = false
  saveAndDestroyRun = null
  shutdownRun = null
  quitPending = false
  rendererReloads = 0
  mainWindow = new BrowserWindow({
    width: state.bounds.width,
    height: state.bounds.height,
    x: state.bounds.x,
    y: state.bounds.y,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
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

  if (state.maximized) mainWindow.maximize()

  mainWindow.on("maximize", () => {
    if (mainWindow) sendMaximized(mainWindow)
  })
  mainWindow.on("unmaximize", () => {
    if (mainWindow) sendMaximized(mainWindow)
  })

  const win = mainWindow
  win.on("close", (event) => {
    if (sessionSaved) return
    event.preventDefault()
    void requestShutdown(win, false)
  })

  // A renderer crash otherwise leaves a blank window with no way back. One reload per
  // window: if the fresh renderer crashes too, the page itself is the problem.
  win.webContents.on("render-process-gone", (_event, details) => {
    setSendingActivity(false)
    if (details.reason === "clean-exit" || sessionSaved || win.isDestroyed()) return
    console.warn("[bismuth] Renderer gone:", details.reason)
    if (rendererReloads >= 1) {
      dialog.showErrorBox("Bismuth Mail stopped responding", "Reopen the app to keep working.")
      return
    }
    rendererReloads += 1
    win.reload()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:")) void shell.openExternal(url)
    return { action: "deny" }
  })

  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("file:") || isDevUrl(url)) return
    event.preventDefault()
    if (url.startsWith("https:")) void shell.openExternal(url)
  })

  if (app.isPackaged) {
    win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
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
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"))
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
  ipcMain.handle("send:activity", (_event, payload: { sending?: boolean }) => {
    setSendingActivity(Boolean(payload?.sending))
    return Boolean(payload?.sending)
  })
  ipcMain.handle("app:close-reason", (_event, payload: { reason?: string | null }) => {
    const reason = typeof payload?.reason === "string" && payload.reason ? payload.reason : null
    pendingCloseReason?.settle(reason)
    return true
  })
  ipcMain.handle("resend:connect", () => connectResend())
  ipcMain.handle("resend:session-read", () => readResendSessionFile())
  ipcMain.handle("resend:session-write", (_event, payload: unknown) => writeResendSessionFile(payload))
  ipcMain.handle("resend:session-clear", () => clearResendSessionFile())
  ipcMain.handle("backup:settings", () => getBackupSettings())
  ipcMain.handle("backup:pick", () => pickBackupFolder())
  ipcMain.handle("backup:clear", () => clearBackupFolder())
  ipcMain.handle("backup:reveal", () => revealBackupFolder())
  ipcMain.handle("backup:autosave", (_event, payload: { enabled?: boolean }) =>
    setBackupAutosave(Boolean(payload?.enabled)),
  )
  ipcMain.handle("backup:write", (_event, payload: { json?: string }) => {
    if (typeof payload?.json !== "string") throw new Error("Missing backup payload")
    return writeLatestBackup(payload.json)
  })
  ipcMain.handle("backup:read", () => readLatestBackup())
  ipcMain.handle("backup:flush-done", () => {
    pendingFlush?.()
    return true
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  // Windows needs this to group the taskbar entry and to name the app on notifications.
  if (process.platform === "win32") app.setAppUserModelId("app.bismuth.mail")

  app.on("second-instance", () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  // Cmd+Q and window-all-closed both land here: ask the renderer, save, then let it through.
  app.on("before-quit", (event) => {
    if (sessionSaved || !mainWindow || mainWindow.isDestroyed()) return
    event.preventDefault()
    void requestShutdown(mainWindow, true)
  })

  void app.whenReady().then(async () => {
    registerIpc()
    registerUpdater(
      () => mainWindow,
      async () => {
        // An update install quits the app itself, so save now and skip the intercept.
        if (mainWindow && !mainWindow.isDestroyed()) await saveSessionState(mainWindow)
        sessionSaved = true
      },
    )
    installApplicationMenu()
    createWindow(await readWindowState(windowStateDir(), currentWorkAreas()))
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length > 0) return
      void readWindowState(windowStateDir(), currentWorkAreas()).then(createWindow)
    })
  })

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit()
  })
}
