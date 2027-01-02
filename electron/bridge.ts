import express, { type NextFunction, type Request, type Response } from "express";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

type Payload = {
  phone: string;
  fileName: string;
  mimeType: "application/pdf";
  fileBase64: string;
};

type SharePayload = Payload & { filePath: string };

const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const BRIDGE_PORT_RANGE = { start: 47831, end: 47860 };
const ALLOWED_ORIGINS = new Set([
  "https://rent-lean-flow-pro.base44.app",
  "https://app.base44.com",
  "http://127.0.0.1:5173"
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string" || !/^[+()\d\s.-]+$/.test(value)) return null;
  let phone = value.replace(/[^\d]/g, "");
  if (phone.startsWith("00")) phone = phone.slice(2);
  return /^\d{8,15}$/.test(phone) ? phone : null;
}

function safeFileName(value: unknown): string {
  const raw = typeof value === "string" ? value : "rental-document.pdf";
  let base = path.basename(raw)
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 100);
  if (!base || base === "." || base === "..") base = "rental-document.pdf";
  if (!base.toLowerCase().endsWith(".pdf")) base = "rental-document.pdf";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(base)) base = `_${base}`;
  return base;
}

async function cleanOldOutboxFiles(directory: string): Promise<void> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const cutoff = Date.now() - 48 * 60 * 60 * 1000;
  await Promise.all(entries.map(async entry => {
    if ((!entry.isFile() && !entry.isDirectory()) || !entry.name.startsWith("share-")) return;
    const target = path.join(directory, entry.name);
    const stat = await fs.stat(target).catch(() => null);
    if (stat && stat.mtimeMs < cutoff) {
      await fs.rm(target, { recursive: entry.isDirectory(), force: true }).catch(() => undefined);
    }
  }));
}

export async function startBridge(opts: {
  token: string;
  onShare: (payload: SharePayload) => Promise<unknown>;
}): Promise<http.Server> {
  const api = express();
  api.disable("x-powered-by");
  api.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      res.sendStatus(403);
      return;
    }
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.setHeader("Vary", "Origin");
    }
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });

  api.use(express.json({ limit: "28mb", strict: true, type: "application/json" }));

  const requestTimes = new Map<string, number[]>();
  api.use((req, res, next) => {
    const key = req.socket.remoteAddress || "local";
    const now = Date.now();
    const recent = (requestTimes.get(key) || []).filter(time => now - time < 60_000);
    if (recent.length >= 120) {
      res.status(429).json({ error: "Too many requests. Try again shortly." });
      return;
    }
    recent.push(now);
    requestTimes.set(key, recent);
    next();
  });

  let activePort = 0;
  api.get("/api/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, app: "Rental WhatsApp Helper", port: activePort });
  });

  api.post("/api/share", async (req: Request, res: Response) => {
    try {
      if (req.headers.host !== `127.0.0.1:${activePort}`) {
        res.sendStatus(403);
        return;
      }
      if (req.headers["x-bridge-token"] !== opts.token) {
        res.status(401).json({ error: "Invalid installation token" });
        return;
      }
      if (!isRecord(req.body)) {
        res.status(400).json({ error: "Invalid request body" });
        return;
      }

      const body = req.body;
      const phone = normalizePhone(body.phone);
      if (!phone) {
        res.status(400).json({ error: "Use an international phone number including country code" });
        return;
      }
      if (body.mimeType !== "application/pdf" || typeof body.fileBase64 !== "string") {
        res.status(415).json({ error: "PDF documents only" });
        return;
      }
      if (body.fileBase64.length > Math.ceil(MAX_PDF_BYTES * 4 / 3) + 8 ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.fileBase64)) {
        res.status(400).json({ error: "Invalid PDF encoding or file too large" });
        return;
      }

      const bytes = Buffer.from(body.fileBase64, "base64");
      if (bytes.length < 8 || bytes.length > MAX_PDF_BYTES ||
          bytes.subarray(0, 5).toString("ascii") !== "%PDF-" ||
          bytes.toString("base64") !== body.fileBase64) {
        res.status(400).json({ error: "Invalid PDF or file exceeds 20 MB" });
        return;
      }

      const fileName = safeFileName(body.fileName);
      const directory = path.join(process.env.LOCALAPPDATA || process.cwd(), "RentalWhatsAppHelper", "outbox");
      await fs.mkdir(directory, { recursive: true });
      await cleanOldOutboxFiles(directory);

      // Keep the customer-facing file name clean while isolating every request in its own folder.
      const requestDirectory = path.join(directory, `share-${Date.now()}-${randomUUID()}`);
      await fs.mkdir(requestDirectory, { recursive: false });
      const filePath = path.join(requestDirectory, fileName);
      await fs.writeFile(filePath, bytes, { flag: "wx", mode: 0o600 });

      const result = await opts.onShare({
        phone,
        fileName,
        mimeType: "application/pdf",
        fileBase64: "",
        filePath
      });
      if (isRecord(result) && result.mode === "not-configured") {
        await fs.rm(requestDirectory, { recursive: true, force: true });
        res.status(409).json({
          ok: false,
          error: typeof result.message === "string" ? result.message : "Complete WhatsApp setup before sharing."
        });
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.json({ ok: true, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Share request failed";
      res.status(400).json({ error: message });
    }
  });

  api.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = error instanceof Error ? error.message : "Invalid request";
    res.status(400).json({ error: message });
  });

  const server = http.createServer(api);
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    let candidate = BRIDGE_PORT_RANGE.start;
    const tryNextPort = () => {
      if (candidate > BRIDGE_PORT_RANGE.end) {
        reject(new Error("No available local bridge port was found. Close another Rental WhatsApp Helper instance and retry."));
        return;
      }
      const port = candidate++;
      const onError = (error: NodeJS.ErrnoException) => {
        server.removeListener("listening", onListening);
        if (error.code === "EADDRINUSE" || error.code === "EACCES") tryNextPort();
        else reject(error);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        const address = server.address();
        if (!address || typeof address === "string") { reject(new Error("Unable to determine local bridge port.")); return; }
        activePort = address.port;
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    };
    tryNextPort();
  });
  return server;
}
