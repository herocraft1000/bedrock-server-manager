import fs from "node:fs/promises";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";

type Payload = { phone: string; filePath: string; fileName: string };
type Preferences = {
  mode?: "web" | "desktop";
  browser?: "chrome" | "edge";
  setupCompleted?: boolean;
};

let activeContext: BrowserContext | null = null;
let activeExecutable = "";

async function browserPath(which: "chrome" | "edge"): Promise<string | undefined> {
  const roots = [
    process.env["PROGRAMFILES"],
    process.env["PROGRAMFILES(X86)"],
    process.env.LOCALAPPDATA
  ].filter(Boolean) as string[];
  const relative = which === "edge"
    ? path.join("Microsoft", "Edge", "Application", "msedge.exe")
    : path.join("Google", "Chrome", "Application", "chrome.exe");

  for (const root of roots) {
    const candidates = [
      path.join(root, relative),
      ...(root === process.env.LOCALAPPDATA
        ? [path.join(root, "Programs", which === "edge" ? "Microsoft Edge" : "Google", which === "edge" ? "Application" : "Chrome", which === "edge" ? "msedge.exe" : "chrome.exe")]
        : [])
    ];
    for (const candidate of candidates) {
      try {
        await fs.access(candidate);
        return candidate;
      } catch {
        // Continue checking known installation locations.
      }
    }
  }
  return undefined;
}

async function getBrowserContext(executable: string, profilePath: string): Promise<BrowserContext> {
  if (activeContext && activeExecutable === executable) return activeContext;

  if (activeContext) {
    await activeContext.close().catch(() => undefined);
    activeContext = null;
    activeExecutable = "";
  }

  const context = await chromium.launchPersistentContext(profilePath, {
    executablePath: executable,
    headless: false
  });
  activeContext = context;
  activeExecutable = executable;
  context.on("close", () => {
    if (activeContext === context) {
      activeContext = null;
      activeExecutable = "";
    }
  });
  return context;
}

export async function closeWhatsAppContext(): Promise<void> {
  const context = activeContext;
  activeContext = null;
  activeExecutable = "";
  await context?.close().catch(() => undefined);
}

async function waitForWhatsAppReady(page: Page): Promise<void> {
  await page.locator("#main").waitFor({ state: "visible", timeout: 90_000 });
  await page.locator("#main").locator("footer").waitFor({ state: "visible", timeout: 30_000 });
}

async function attachDocumentAndVerify(page: Page, filePath: string, fileName: string): Promise<void> {
  const attachButton = page.locator(
    'button[aria-label*="Attach"], button[title*="Attach"], div[role="button"][aria-label*="Attach"]'
  ).first();
  await attachButton.waitFor({ state: "visible", timeout: 20_000 });
  await attachButton.click();

  const documentOption = page.getByText(/^document$/i).last();
  await documentOption.waitFor({ state: "visible", timeout: 10_000 });
  await documentOption.click();

  const fileInput = page.locator('input[type="file"]').last();
  await fileInput.waitFor({ state: "attached", timeout: 10_000 });
  await fileInput.setInputFiles(filePath);

  // Verify the file name inside WhatsApp's attachment-preview dialog, not in chat history.
  const previewDialog = page.locator('[role="dialog"]').filter({ hasText: fileName }).last();
  await previewDialog.waitFor({ state: "visible", timeout: 25_000 });
}

export async function prepareWhatsAppShare(
  payload: Payload,
  deps: { clipboard: Electron.Clipboard; shell: Electron.Shell; appPath: string }
) {
  const prefsFile = path.join(deps.appPath, "preferences.json");
  let prefs: Preferences = {};
  try {
    prefs = JSON.parse(await fs.readFile(prefsFile, "utf8")) as Preferences;
  } catch {
    // First launch requires the user to complete setup.
  }

  if (!prefs.setupCompleted) {
    return {
      mode: "not-configured",
      attached: false,
      sent: false,
      message: "Choose WhatsApp Desktop or WhatsApp Web in Settings before sharing a document."
    };
  }

  const chatUrl = `https://wa.me/${encodeURIComponent(payload.phone)}`;
  if (prefs.mode !== "desktop") {
    const executable = await browserPath(prefs.browser === "edge" ? "edge" : "chrome");
    if (executable) {
      try {
        const context = await getBrowserContext(executable, path.join(deps.appPath, "wa-profile"));
        const page = context.pages()[0] || await context.newPage();
        await page.goto(
          `https://web.whatsapp.com/send?phone=${encodeURIComponent(payload.phone)}`,
          { waitUntil: "domcontentloaded", timeout: 60_000 }
        );
        await waitForWhatsAppReady(page);
        await attachDocumentAndVerify(page, payload.filePath, payload.fileName);
        return {
          mode: "web",
          attached: true,
          sent: false,
          message: "PDF preview detected in the customer chat. Review the recipient and document, then press Send yourself."
        };
      } catch (error) {
        // Keep the browser open so the employee can finish manually if automation cannot complete.
        const message = error instanceof Error ? error.message : "WhatsApp did not confirm the attachment";
        deps.clipboard.writeText(payload.filePath);
        return {
          mode: "manual-fallback",
          attached: false,
          sent: false,
          filePath: payload.filePath,
          message: `WhatsApp opened, but PDF attachment was not confirmed. Attach it manually. File path copied. Details: ${message.slice(0, 180)}`
        };
      }
    }
  }

  await deps.shell.openExternal(chatUrl);
  deps.clipboard.writeText(payload.filePath);
  return {
    mode: prefs.mode === "desktop" ? "desktop" : "manual-fallback",
    attached: false,
    sent: false,
    filePath: payload.filePath,
    message: "Customer chat opened. The PDF path is copied; attach the file manually, review it, and send it yourself."
  };
}
