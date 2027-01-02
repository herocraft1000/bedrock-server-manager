import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("rentalHelper", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings: unknown) => ipcRenderer.invoke("settings:save", settings),
  onShareResult: (callback: (result: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, result: unknown) => callback(result);
    ipcRenderer.on("share:result", listener);
    return () => ipcRenderer.removeListener("share:result", listener);
  }
});
