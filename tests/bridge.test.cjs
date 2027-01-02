const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { startBridge } = require("../dist-electron/bridge.js");

const token = "a".repeat(64);
let bridgeUrl;
const originalLocalAppData = process.env.LOCALAPPDATA;
let tempRoot;
let server;
const received = [];

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (originalLocalAppData === undefined) delete process.env.LOCALAPPDATA;
  else process.env.LOCALAPPDATA = originalLocalAppData;
  if (tempRoot) await fs.rm(tempRoot, { recursive: true, force: true });
});

test("local bridge rejects missing token and disallowed origins", async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rwh-test-"));
  process.env.LOCALAPPDATA = tempRoot;
  server = await startBridge({
    token,
    onShare: async payload => {
      received.push(payload);
      return { attached: false, sent: false };
    }
  });
  const address = server.address();
  bridgeUrl = `http://127.0.0.1:${address.port}`;
  const health = await fetch(`${bridgeUrl}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).port, address.port);

  const unauthorized = await fetch(`${bridgeUrl}/api/share`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  });
  assert.equal(unauthorized.status, 401);

  const blockedOrigin = await fetch(`${bridgeUrl}/api/share`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bridge-token": token,
      origin: "https://attacker.example"
    },
    body: JSON.stringify({})
  });
  assert.equal(blockedOrigin.status, 403);
  assert.equal(received.length, 0);
});

test("local bridge accepts valid PDF, uses unique file names, and never sends", async () => {
  const pdfBytes = Buffer.from("%PDF-1.7\nTest invoice content\n%%EOF", "ascii");
  const pdf = pdfBytes.toString("base64");
  const makeRequest = (origin = "https://rent-lean-flow-pro.base44.app") => fetch(`${bridgeUrl}/api/share`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bridge-token": token,
      origin
    },
    body: JSON.stringify({
      phone: "+966500000000",
      fileName: "invoice.pdf",
      mimeType: "application/pdf",
      fileBase64: pdf
    })
  });

  const first = await makeRequest();
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.equal(firstBody.ok, true);
  assert.equal(firstBody.result.sent, false);
  const second = await makeRequest("https://app.base44.com");
  assert.equal(second.status, 200);
  assert.equal(received.length, 2);
  assert.notEqual(received[0].filePath, received[1].filePath);
  assert.equal(path.basename(received[0].filePath), "invoice.pdf");
  assert.deepEqual(await fs.readFile(received[0].filePath), pdfBytes);
});

test("local bridge rejects non-PDF payloads and invalid international phone values", async () => {
  const headers = {
    "content-type": "application/json",
    "x-bridge-token": token,
    origin: "https://rent-lean-flow-pro.base44.app"
  };
  const pdf = Buffer.from("%PDF-1.7\\nValid document\\n%%EOF", "ascii").toString("base64");

  const invalidMime = await fetch(`${bridgeUrl}/api/share`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      phone: "+966500000000",
      fileName: "bad.pdf",
      mimeType: "application/octet-stream",
      fileBase64: pdf
    })
  });
  assert.equal(invalidMime.status, 415);

  const invalidPhone = await fetch("http://127.0.0.1:47831/api/share", {
    method: "POST",
    headers,
    body: JSON.stringify({
      phone: "abc+966500000000",
      fileName: "bad.pdf",
      mimeType: "application/pdf",
      fileBase64: pdf
    })
  });
  assert.equal(invalidPhone.status, 400);
  assert.equal(received.length, 2);
});
