import { app, BrowserWindow, ipcMain, clipboard, shell, safeStorage, dialog, Tray, Menu } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { startBridge } from "./bridge";
import { prepareWhatsAppShare, closeWhatsAppContext } from "./whatsapp";

type Preferences = {
  mode: "web" | "desktop";
  browser: "chrome" | "edge";
  launchAtLogin: boolean;
  setupCompleted: boolean;
};
type PreferenceInput = Partial<Preferences>;

let win: BrowserWindow | null = null;
let bridgeServer: Awaited<ReturnType<typeof startBridge>> | null = null;
let bridgeToken = "";
let bridgePort = 0;
let tray: Tray | null = null;
let isQuitting = false;
const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) app.quit();
const preferencesPath = () => path.join(app.getPath("userData"), "preferences.json");
const tokenPath = () => path.join(app.getPath("userData"), "bridge-token.enc");

async function loadOrCreateBridgeToken(): Promise<string> {
  if (!await safeStorage.isAsyncEncryptionAvailable()) {
    throw new Error("Windows secure storage is unavailable. The local bridge was not started.");
  }

  try {
    const encrypted = await fs.readFile(tokenPath());
    const decrypted = await safeStorage.decryptStringAsync(encrypted);
    if (/^[a-f0-9]{64}$/.test(decrypted.result)) {
      if (decrypted.shouldReEncrypt) {
        const replacement = await safeStorage.encryptStringAsync(decrypted.result);
        await fs.writeFile(tokenPath(), replacement, { mode: 0o600 });
      }
      return decrypted.result;
    }
  } catch {
    // Create a new token only when no usable encrypted token exists.
  }

  const token = randomBytes(32).toString("hex");
  const encrypted = await safeStorage.encryptStringAsync(token);
  const temporaryPath = `${tokenPath()}.tmp`;
  await fs.writeFile(temporaryPath, encrypted, { mode: 0o600 });
  await fs.rename(temporaryPath, tokenPath());
  return token;
}

function assertTrustedRenderer(event: Electron.IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url || "";
  const trusted = app.isPackaged
    ? senderUrl.startsWith("file://")
    : senderUrl.startsWith("http://127.0.0.1:5173/");
  if (!trusted) throw new Error("Untrusted renderer request");
}

function normalizePreferences(input: PreferenceInput, previous?: Preferences): Preferences {
  return {
    mode: input.mode === "desktop" ? "desktop" : input.mode === "web" ? "web" : previous?.mode || "web",
    browser: input.browser === "edge" ? "edge" : input.browser === "chrome" ? "chrome" : previous?.browser || "chrome",
    launchAtLogin: typeof input.launchAtLogin === "boolean" ? input.launchAtLogin : previous?.launchAtLogin || false,
    setupCompleted: input.setupCompleted === true || previous?.setupCompleted === true
  };
}

async function readPreferences(): Promise<Preferences> {
  try {
    const saved = JSON.parse(await fs.readFile(preferencesPath(), "utf8")) as PreferenceInput;
    return normalizePreferences(saved);
  } catch {
    return { mode: "web", browser: "chrome", launchAtLogin: false, setupCompleted: false };
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 960,
    height: 700,
    minWidth: 720,
    title: "Rental WhatsApp Helper",
    backgroundColor: "#0b1220",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const packagedRendererUrl = pathToFileURL(path.join(__dirname, "../dist/index.html")).href;
  win.webContents.on("will-navigate", (event, navigationUrl) => {
    const allowed = app.isPackaged
      ? navigationUrl.startsWith(packagedRendererUrl)
      : navigationUrl.startsWith("http://127.0.0.1:5173/");
    if (!allowed) event.preventDefault();
  });

  if (!app.isPackaged) {
    void win.loadURL("http://127.0.0.1:5173");
  } else {
    void win.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  win.on("close", event => {
    if (!isQuitting) { event.preventDefault(); win?.hide(); }
  });
  win.on("closed", () => { win = null; });
}

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

app.whenReady().then(async () => {
  if (!hasSingleInstance) return;
  bridgeToken = await loadOrCreateBridgeToken();

  ipcMain.handle("settings:get", async event => {
    assertTrustedRenderer(event);
    const preferences = await readPreferences();
    return { token: bridgeToken, bridgeUrl: `http://127.0.0.1:${bridgePort}`, preferences };
  });

  ipcMain.handle("settings:save", async (event, value: unknown) => {
    assertTrustedRenderer(event);
    const input = (value && typeof value === "object" ? value : {}) as PreferenceInput;
    if (input.mode !== "web" && input.mode !== "desktop") throw new Error("Choose a WhatsApp method.");
    if (input.browser !== "chrome" && input.browser !== "edge") throw new Error("Choose Chrome or Edge.");
    const previous = await readPreferences();
    const safe = normalizePreferences({ ...input, setupCompleted: true }, previous);
    await fs.mkdir(app.getPath("userData"), { recursive: true });
    await fs.writeFile(preferencesPath(), JSON.stringify(safe, null, 2), { mode: 0o600 });
    app.setLoginItemSettings({ openAtLogin: safe.launchAtLogin });
    return safe;
  });

  bridgeServer = await startBridge({
    token: bridgeToken,
    onShare: async payload => {
      const result = await prepareWhatsAppShare({
        phone: payload.phone,
        filePath: payload.filePath,
        fileName: payload.fileName
      }, { clipboard, shell, appPath: app.getPath("userData") });
      win?.webContents.send("share:result", result);
      win?.show();
      return result;
    }
  });

  const bridgeAddress = bridgeServer.address();
  if (!bridgeAddress || typeof bridgeAddress === "string") throw new Error("Unable to determine local bridge port.");
  bridgePort = bridgeAddress.port;

  if (app.commandLine.hasSwitch("smoke-test")) {
    const persistedToken = await loadOrCreateBridgeToken();
    if (persistedToken !== bridgeToken) throw new Error("Encrypted bridge token did not persist across launches.");
    const health = await fetch(`http://127.0.0.1:${bridgePort}/api/health`);
    if (!health.ok) throw new Error(`Local bridge health check failed: HTTP ${health.status}`);
    console.log("SMOKE_TEST_OK: encrypted token persisted and local bridge responded.");
    bridgeServer.close();
    bridgeServer = null;
    app.quit();
    return;
  }

  tray = new Tray(await app.getFileIcon(process.execPath, { size: "small" }));
  tray.setToolTip("Rental WhatsApp Helper - running in background");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Rental WhatsApp Helper", click: () => { if (!win) createWindow(); else { win.show(); win.focus(); } } },
    { type: "separator" },
    { label: "Quit", click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on("double-click", () => { if (!win) createWindow(); else { win.show(); win.focus(); } });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch(error => {
  const message = error instanceof Error ? error.message : "Application startup failed.";
  if (app.commandLine.hasSwitch("smoke-test")) {
    console.error(message);
    app.exit(1);
  } else {
    app.whenReady().then(() => {
      dialog.showErrorBox("Rental WhatsApp Helper could not start", message);
      app.quit();
    });
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  tray?.destroy();
  tray = null;
  bridgeServer?.close();
  bridgeServer = null;
  void closeWhatsAppContext();
});

app.on("window-all-closed", () => {
  // Keep the local bridge alive in the Windows notification area until Quit is selected.
});
