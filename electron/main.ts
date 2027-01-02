import { app, BrowserWindow, ipcMain, clipboard, shell } from "electron";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { startBridge } from "./bridge";
import { prepareWhatsAppShare } from "./whatsapp";
let win: BrowserWindow | null = null;
const token = randomBytes(32).toString("hex");
function createWindow() { win = new BrowserWindow({width:960,height:700,minWidth:720,title:"Rental WhatsApp Helper",backgroundColor:"#0b1220",webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false,sandbox:true}}); if(process.env.VITE_DEV_SERVER_URL) void win.loadURL(process.env.VITE_DEV_SERVER_URL); else void win.loadFile(path.join(__dirname,"../dist/index.html")); win.on("closed",()=>{win=null;}); }
app.whenReady().then(async()=>{ipcMain.handle("settings:get",()=>({token,bridgeUrl:"http://127.0.0.1:47831"})); ipcMain.handle("settings:save",(_e,s)=>{const safe={mode:s?.mode==="desktop"?"desktop":"web",browser:s?.browser==="edge"?"edge":"chrome"};app.setLoginItemSettings({openAtLogin:Boolean(s?.launchAtLogin)});return safe;}); ipcMain.handle("share:prepare",(_e,p)=>prepareWhatsAppShare(p,{clipboard,shell,appPath:app.getPath("userData")})); await startBridge({token,onShare:async p=>{const result=await prepareWhatsAppShare(p,{clipboard,shell,appPath:app.getPath("userData")});win?.webContents.send("share:result",result);win?.show();return result;}});createWindow();app.on("activate",()=>{if(BrowserWindow.getAllWindows().length===0)createWindow();});});
app.on("window-all-closed",()=>{if(process.platform!=="darwin")app.quit();});
