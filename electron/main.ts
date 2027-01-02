import { app, BrowserWindow, ipcMain, clipboard, shell, safeStorage } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { startBridge } from "./bridge";
import { prepareWhatsAppShare } from "./whatsapp";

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
  win.webContents.on("will-navigate", (event, navigationUrl) => {
    const allowed = app.isPackaged
      ? navigationUrl.startsWith("file://")
      : navigationUrl.startsWith("http://127.0.0.1:5173/");
    if (!allowed) event.preventDefault();
  });

  if (!app.isPackaged) {
    void win.loadURL("http://127.0.0.1:5173");
  } else {
    void win.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  win.on("closed", () => { win = null; });
}

app.whenReady().then(async () => {
  bridgeToken = await loadOrCreateBridgeToken();

  ipcMain.handle("settings:get", async event => {
    assertTrustedRenderer(event);
    const preferences = await readPreferences();
    return { token: bridgeToken, bridgeUrl: "http://127.0.0.1:47831", preferences };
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

  ipcMain.handle("share:prepare", async (event, value: unknown) => {
    assertTrustedRenderer(event);
    if (!value || typeof value !== "object") throw new Error("Invalid share request.");
    const payload = value as { phone?: unknown; filePath?: unknown; fileName?: unknown };
    if (typeof payload.phone !== "string" || typeof payload.filePath !== "string" ||
        typeof payload.fileName !== "string" || !path.isAbsolute(payload.filePath)) {
      throw new Error("Invalid share request.");
    }
    return prepareWhatsAppShare({
      phone: payload.phone,
      filePath: payload.filePath,
      fileName: path.basename(payload.fileName)
    }, { clipboard, shell, appPath: app.getPath("userData") });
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

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch(error => {
  const message = error instanceof Error ? error.message : "Application startup failed.";
  app.whenReady().then(() => {
    const errorWindow = new BrowserWindow({ width: 620, height: 260, autoHideMenuBar: true });
    void errorWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      `<meta charset="utf-8"><body style="font:16px Segoe UI;padding:32px;background:#0b1220;color:#fff"><h2>Rental WhatsApp Helper could not start</h2><p>${message.replace(/[&<>"]/g, "")}</p></body>`
    ));
  });
});

app.on("before-quit", () => {
  bridgeServer?.close();
  bridgeServer = null;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
