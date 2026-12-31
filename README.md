# Bedrock Server Manager

A private, owner-only Android companion and lightweight agent for managing a Minecraft Bedrock Dedicated Server hosted on an Android phone.

## Project layout

- `android/` — native Android app (Kotlin, Jetpack Compose).
- `agent/` — Python FastAPI agent installed beside the Bedrock server on the host phone.
- `.github/workflows/android.yml` — Android debug APK build workflow.

## Security model

- The agent binds to loopback by default. Do not expose it directly to the public internet.
- Requests require the bearer token configured with `BEDROCK_AGENT_TOKEN`.
- For remote access, connect the host phone and the owner's Android device through a private VPN such as Tailscale, then configure the app with the agent's private VPN address.
- Never commit real tokens, passwords, or private keys.

## Agent setup (Termux / Ubuntu)

```bash
cd agent
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
export BEDROCK_AGENT_TOKEN='replace-with-a-long-random-secret'
export BEDROCK_SERVER_DIR="$HOME/MinecraftServer/server"
uvicorn app.main:app --host 127.0.0.1 --port 8787
```

The initial agent exposes health, server status, safe start/stop/restart, configuration read/update, and console log endpoints. Review the environment and paths before enabling remote access.

## Android app

Open the `android/` directory in Android Studio, allow Gradle sync, and run the `app` configuration. Enter the agent base URL and the same bearer token in the connection settings.

## Build APK

Push to the default branch or run the **Build Android APK** workflow manually. The workflow builds a debug APK and uploads it as an artifact.

## Current scope

This is the initial foundation. Add-on installation, allowlist/player administration, backups/restore, device telemetry, and production-grade remote pairing will be added in subsequent tested stages.
