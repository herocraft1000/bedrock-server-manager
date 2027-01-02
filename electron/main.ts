import { app, BrowserWindow, ipcMain, clipboard, shell } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { startBridge } from "./bridge";
import { prepareWhatsAppShare } from "./whatsapp";

type Preferences = {
  mode: "web" | "desktop";
  browser: "chrome" | "edge";
  launchAtLogin: boolean;
};

type PreferenceInput = Partial<Preferences>;

let win: BrowserWindow | null = null;
const token = randomBytes(32).toString("hex");
const preferencesPath = () => path.join(app.getPath("userData"), "preferences.json");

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
      sandbox: true
    }
  });

  if (!app.isPackaged) {
    void win.loadURL("http://127.0.0.1:5173");
  } else {
    void win.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  win.on("closed", () => {
    win = null;
  });
}

app.whenReady().then(async () => {
  ipcMain.handle("settings:get", async () => {
    let saved: PreferenceInput = {};
    try {
      saved = JSON.parse(await fs.readFile(preferencesPath(), "utf8")) as PreferenceInput;
    } catch {
      // First launch: use safe defaults.
    }

    const preferences: Preferences = {
      mode: saved.mode === "desktop" ? "desktop" : "web",
      browser: saved.browser === "edge" ? "edge" : "chrome",
      launchAtLogin: Boolean(saved.launchAtLogin)
    };

    return {
      token,
      bridgeUrl: "http://127.0.0.1:47831",
      preferences
    };
  });

  ipcMain.handle("settings:save", async (_event, value: unknown) => {
    const input = (value && typeof value === "object" ? value : {}) as PreferenceInput;
    const safe: Preferences = {
      mode: input.mode === "desktop" ? "desktop" : "web",
      browser: input.browser === "edge" ? "edge" : "chrome",
      launchAtLogin: Boolean(input.launchAtLogin)
    };

    await fs.writeFile(preferencesPath(), JSON.stringify(safe, null, 2), "utf8");
    app.setLoginItemSettings({ openAtLogin: safe.launchAtLogin });
    return safe;
  });

  ipcMain.handle("share:prepare", (_event, payload: Parameters<typeof prepareWhatsAppShare>[0]) =>
    prepareWhatsAppShare(payload, {
      clipboard,
      shell,
      appPath: app.getPath("userData")
    })
  );

  await startBridge({
    token,
    onShare: async payload => {
      const result = await prepareWhatsAppShare(payload, {
        clipboard,
        shell,
        appPath: app.getPath("userData")
      });
      win?.webContents.send("share:result", result);
      win?.show();
      return result;
    }
  });

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
