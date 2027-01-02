import { app, BrowserWindow, ipcMain, clipboard, shell } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { startBridge } from "./bridge";
import { prepareWhatsAppShare } from "./whatsapp";
let win: BrowserWindow | null = null;
const token = randomBytes(32).toString("hex");
function createWindow() { win = new BrowserWindow({width:960,height:700,minWidth:720,title:"Rental WhatsApp Helper",backgroundColor:"#0b1220",webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false,sandbox:true}}); if(!app.isPackaged) void win.loadURL("http://127.0.0.1:5173"); else void win.loadFile(path.join(__dirname,"../dist/index.html")); win.on("closed",()=>{win=null;}); }
app.whenReady().then(async()=>{ipcMain.handle("settings:get",async()=>{let preferences={mode:"web",browser:"chrome"};try{preferences=JSON.parse(await fs.readFile(path.join(app.getPath("userData"),"preferences.json"),"utf8"));}catch{}return{token,bridgeUrl:"http://127.0.0.1:47831",preferences};}); ipcMain.handle("settings:save",async(_e,s)=>{const safe={mode:s?.mode==="desktop"?"desktop":"web",browser:s?.browser==="edge"?"edge":"chrome"};await fs.writeFile(path.join(app.getPath("userData"),"preferences.json"),JSON.stringify(safe,null,2),"utf8");app.setLoginItemSettings({openAtLogin:Boolean(s?.launchAtLogin)});return safe;}); ipcMain.handle("share:prepare",(_e,p)=>prepareWhatsAppShare(p,{clipboard,shell,appPath:app.getPath("userData")})); await startBridge({token,onShare:async p=>{const result=await prepareWhatsAppShare(p,{clipboard,shell,appPath:app.getPath("userData")});win?.webContents.send("share:result",result);win?.show();return result;}});createWindow();app.on("activate",()=>{if(BrowserWindow.getAllWindows().length===0)createWindow();});});
app.on("window-all-closed",()=>{if(process.platform!=="darwin")app.quit();});
