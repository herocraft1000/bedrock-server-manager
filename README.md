# Rental WhatsApp Helper

Windows companion for the Rental Management system. Receives a PDF and customer phone number, opens the WhatsApp conversation, and prepares the document for employee review. It never presses Send.

## Prototype behavior
- Electron desktop app for Windows.
- Local HTTP bridge bound to 127.0.0.1 with a per-installation token.
- WhatsApp Web mode attempts PDF attachment through an installed Chrome/Edge profile.
- WhatsApp Desktop mode opens the chat and provides a manual-attach fallback; Desktop has no supported public API for automatic file attachment.
- Employee always reviews and sends manually.

## Development
Requires Windows 10/11 and Node.js 20+.

    npm install
    npm run dev

Build with `npm run dist`. The app Settings screen shows the local bridge URL and token. Never expose the bridge beyond loopback or share the token.