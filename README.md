# Bedrock Server Manager

Private Android control panel for a Minecraft Bedrock Dedicated Server hosted on an Android phone.

## Architecture

- `android/` — native Android app (Kotlin + Jetpack Compose).
- `agent/` — FastAPI agent running beside Bedrock Dedicated Server inside Ubuntu/Termux.
- The agent launches Bedrock through Box64 and owns the console input pipe. The app sends authenticated Minecraft console commands to the agent.
- The app stores its agent URL and bearer token encrypted with Android Keystore AES-GCM.

## Safety and networking

- Never expose the agent directly to the public internet.
- Keep the agent bound to `127.0.0.1` and use a private VPN/reverse proxy with HTTPS for remote access.
- Use a long random `BEDROCK_AGENT_TOKEN`; never commit it to Git.
- The agent detects an already-running Bedrock process and will not start a duplicate. A process started manually cannot be attached to by the agent; stop it gracefully from its original console once, then start it through the app.
- Stop is graceful and does not force-kill the server. Settings that edit `server.properties` require the server to be stopped.
- Console commands are Minecraft commands sent to the Bedrock process stdin; they are not executed by a shell. Commands can still change or delete world content, so only the owner should use this console.

## Agent setup (Termux / Ubuntu)

Clone this private repository inside Ubuntu, then:

```bash
cd ~/bedrock-server-manager/agent
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
export BEDROCK_AGENT_TOKEN='replace-with-a-long-random-secret'
export BEDROCK_SERVER_DIR="$HOME/MinecraftServer/server"
export BOX64_BIN="$HOME/box64/build-arm64/box64"
export BEDROCK_AUTO_START=1
uvicorn app.main:APP --host 127.0.0.1 --port 8787
```

If your Box64 binary is in a different location, set `BOX64_BIN` to its actual executable path. Check it with `test -x "$BOX64_BIN" && echo OK`.

## Start automatically after Android reboot

1. Install the Termux:Boot add-on from the same source as Termux and open it once.
2. Copy `agent/scripts/termux-boot-start.sh` to `~/.termux/boot/bedrock-manager.sh` in Termux (not inside Ubuntu).
3. Edit the script if your Ubuntu distro name, repository location, or Box64 path differs.
4. In Android settings, allow Termux and Termux:Boot to run in the background and exclude Termux from battery optimization.
5. Reboot and verify the agent and server status before relying on unattended startup.

The boot script acquires a Termux wake lock, starts the agent inside Ubuntu, and requests server auto-start. If Bedrock is already running, the agent detects it and avoids launching a duplicate.

## Remote access

For first local testing, use the host's local agent URL only while both apps are on the same trusted device/network. For remote operation, configure a private VPN such as Tailscale and a private HTTPS endpoint/reverse proxy. Do not expose port 8787 publicly. The Android app currently accepts the private agent URL and token; HTTPS should be used for remote access.

## Current API

- `GET /health`, `GET /status`, `GET /logs`
- `GET /settings`, `PUT /settings`
- `POST /server/start`, `POST /server/stop`, `POST /server/restart`
- `POST /command` — sends one Minecraft Bedrock console command

Game modes, difficulty, time, weather, gamerules, player commands, and other supported Bedrock console features are driven through the Minecraft command endpoint. Some commands require cheats/operator permissions or may differ by Bedrock version.

## Build APK

Push to the default branch or run **Build Android APK** manually in GitHub Actions. The workflow uploads a debug APK artifact.

## Not yet complete

Add-on installation and dependency handling, allowlist/player screens, full server.properties editor, backups/restore, telemetry, secure remote pairing automation, and end-to-end tests on the actual host phone still need implementation and verification.
