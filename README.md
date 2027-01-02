# Rental WhatsApp Helper

Windows companion for the Rental Management system. Receives a PDF and the customer's international phone number, opens the matching WhatsApp chat, and prepares the document for employee review. It never presses Send.

## How it works

- First launch asks the employee to choose WhatsApp Web or WhatsApp Desktop. For Web, choose Chrome or Edge. The choice is saved locally and can be changed later.
- WhatsApp Web opens a dedicated persistent browser profile stored by the helper. Sign in to WhatsApp Web once in that window; the helper reuses the same profile for later requests.
- The helper attempts to attach the PDF through the WhatsApp Web interface and reports success only after it detects the filename in the chat preview.
- If the attachment cannot be confirmed, the browser remains open, the PDF path is copied, and the employee can attach it manually.
- WhatsApp Desktop opens the customer chat through the Windows default WhatsApp handler. PDF attachment remains manual in Desktop mode.
- The employee always reviews the recipient and PDF and presses Send manually.

## Local bridge and file safety

- The HTTP bridge automatically selects the first available port in the local range `47831–47860`, binds only to `127.0.0.1`, and is not exposed to the local network.
- The rental app discovers the active bridge by checking the health endpoint across that local port range; employees never enter or copy a bridge address.
- Closing the helper window hides it in the Windows notification area. The bridge remains active until the employee chooses Quit from the tray menu.
- A single-instance lock prevents a second helper process from starting another bridge.
- Every share request requires a per-installation token. The token is encrypted with Windows OS-backed secure storage and remains stable between launches.
- CORS is restricted to the rental app origin and the local development origin.
- Only valid PDF files up to 20 MB and international phone numbers are accepted.
- Each incoming PDF is stored in a unique request folder, preserving the original invoice filename and preventing same-name files from overwriting each other.
- Old helper-created request folders are cleaned up after 48 hours on the next incoming share request.

## Windows build

Requires Node.js 22.12+.

```powershell
npm ci
npm run typecheck
npm run build
npm test
npm run dist
```

The GitHub Actions workflow generates and commits the npm lockfile, runs the dependency audit, type checks, bridge regression tests (including dynamic port selection), builds the NSIS installer, installs it silently on a Windows runner, and runs a startup/secure-storage/local-bridge smoke test.

## Important limitations

- WhatsApp Desktop does not expose a supported public API for attaching documents; this mode uses a manual-attachment fallback.
- WhatsApp Web's interface can change. When the helper cannot positively verify the PDF preview, it does not claim that the file is attached.
- The installer is not code-signed. Windows may show an unknown-publisher warning until the application is signed with a trusted code-signing certificate.
