import "./style.css";

declare global {
  interface Window {
    rentalHelper: {
      getSettings: () => Promise<{
        token: string;
        bridgeUrl: string;
        preferences: { mode: string; browser: string; launchAtLogin: boolean; setupCompleted: boolean };
      }>;
      saveSettings: (settings: unknown) => Promise<unknown>;
      onShareResult: (callback: (result: { message?: string; attached?: boolean; sent?: boolean }) => void) => () => void;
    };
  }
}

const root = document.querySelector<HTMLDivElement>("#app")!;

root.innerHTML = `<main class="shell">
  <header><div class="brand"><b>R</b><div><strong>Rental WhatsApp Helper</strong><small>PDF handoff for your rental team</small></div></div><span class="online">● Local bridge</span></header>
  <section class="hero"><small>WINDOWS COMPANION</small><h1>Documents ready.<br><em>Sending stays in your hands.</em></h1><p>Open the customer chat and prepare the PDF for review. This helper will never press Send for you.</p></section>
  <section class="panel" id="setup-panel"><div class="heading"><div><h2 id="setup-title">First-time setup</h2><p id="setup-description">Choose how this computer opens WhatsApp.</p></div><label>THIS DEVICE</label></div>
    <label for="mode">WhatsApp method</label><select id="mode" required><option value="">Choose WhatsApp method</option><option value="web">WhatsApp Web</option><option value="desktop">WhatsApp Desktop</option></select>
    <div id="browser-wrap"><label for="browser">Browser</label><select id="browser"><option value="chrome">Google Chrome</option><option value="edge">Microsoft Edge</option></select></div>
    <label class="check"><input type="checkbox" id="launch"> Start helper when Windows starts</label><button id="save">Save settings</button>
  </section>
  <section class="panel"><div class="heading"><div><h2>Rental system connection</h2><p>Use these values in the rental app integration.</p></div><label class="secure">TOKEN PROTECTED</label></div>
    <div class="detail"><span>Bridge address</span><code id="bridge"></code><button data-copy="bridge">Copy</button></div>
    <div class="detail"><span>Installation token</span><code id="token"></code><button data-copy="token">Copy</button></div>
    <p class="hint">Keep this token private. It is encrypted on this computer and authorizes local sharing requests.</p>
  </section>
  <section id="result" class="result" hidden><strong>Latest activity</strong><p></p></section>
  <footer>Local to this Windows computer · Employee review required · Never auto-sends</footer>
</main>`;

const mode = document.querySelector<HTMLSelectElement>("#mode")!;
const browser = document.querySelector<HTMLSelectElement>("#browser")!;
const browserWrap = document.querySelector<HTMLDivElement>("#browser-wrap")!;
const launch = document.querySelector<HTMLInputElement>("#launch")!;
const saveButton = document.querySelector<HTMLButtonElement>("#save")!;
const resultBox = document.querySelector<HTMLDivElement>("#result")!;

mode.addEventListener("change", () => {
  browserWrap.hidden = mode.value !== "web";
});

async function initialize() {
  const info = await window.rentalHelper.getSettings();
  document.querySelector("#bridge")!.textContent = info.bridgeUrl;
  document.querySelector("#token")!.textContent = info.token;
  mode.value = info.preferences.setupCompleted ? info.preferences.mode : "";
  browser.value = info.preferences.browser;
  launch.checked = info.preferences.launchAtLogin;
  browserWrap.hidden = mode.value !== "web";
  if (info.preferences.setupCompleted) {
    document.querySelector("#setup-title")!.textContent = "WhatsApp settings";
    document.querySelector("#setup-description")!.textContent = "Change the method or browser used on this computer.";
    saveButton.textContent = "Save settings";
  }

  saveButton.addEventListener("click", async () => {
    if (!mode.value) {
      resultBox.hidden = false;
      resultBox.querySelector("p")!.textContent = "Choose WhatsApp Desktop or WhatsApp Web first.";
      mode.focus();
      return;
    }
    saveButton.disabled = true;
    try {
      await window.rentalHelper.saveSettings({
        mode: mode.value,
        browser: browser.value,
        launchAtLogin: launch.checked
      });
      document.querySelector("#setup-title")!.textContent = "WhatsApp settings";
      document.querySelector("#setup-description")!.textContent = "Your choice is saved on this computer.";
      resultBox.hidden = false;
      resultBox.querySelector("p")!.textContent = "Settings saved. You can now receive PDF sharing requests.";
    } catch (error) {
      resultBox.hidden = false;
      resultBox.querySelector("p")!.textContent = error instanceof Error ? error.message : "Unable to save settings.";
    } finally {
      saveButton.disabled = false;
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach(button => {
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(document.getElementById(button.dataset.copy!)!.textContent || "");
      button.textContent = "Copied";
      window.setTimeout(() => (button.textContent = "Copy"), 1000);
    });
  });

  window.rentalHelper.onShareResult(result => {
    resultBox.hidden = false;
    resultBox.querySelector("p")!.textContent = result.message || "A share request was received.";
  });
}

void initialize().catch(error => {
  resultBox.hidden = false;
  resultBox.querySelector("p")!.textContent = error instanceof Error ? error.message : "Unable to initialize the helper.";
});
