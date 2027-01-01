# Bedrock Server Manager Agent

The FastAPI Agent is the local control bridge between the Android app and the Bedrock Dedicated Server.

## Install or update on the phone

Run these commands inside the Ubuntu environment in Termux, from the Agent session:

```bash
cd ~/bedrock-server-manager
git fetch origin
git checkout feature/complete-manager-functions
git pull --ff-only origin feature/complete-manager-functions
cd agent
source .venv/bin/activate
pip install -r requirements.txt
export BEDROCK_SERVER_DIR="$HOME/MinecraftServer/server"
export BOX64_BIN="$HOME/box64/build-arm64/box64"
export BEDROCK_AGENT_TOKEN="$(cat ~/.bedrock_agent_token)"
uvicorn app.main:APP --host 127.0.0.1 --port 8787
```

Keep this session open while the Android app is connected. The Minecraft server should remain in its own Termux session.

## Server process ownership

The Agent detects an already-running Bedrock process and will not start a duplicate. A server started manually from Termux is reported as external; the Agent cannot attach to its console or stop/restart it. To enable full console and player control, stop that server gracefully once from its original console, then start it from the Android app. The Agent never force-kills a server after a graceful-stop timeout.

Do not set `BEDROCK_AUTO_START=1` unless automatic startup is explicitly wanted.

## Management API

All endpoints require the configured Bearer token.

- `GET /health`, `GET /status`, `GET /network`, `GET /telemetry`
- `GET /settings`, `PUT /settings` (server must be stopped)
- `POST /server/start`, `POST /server/stop`, `POST /server/restart`
- `POST /command`, `GET /logs`
- `GET /players`, `POST /players/{name}/kick`, `POST /players/{name}/ban`, `POST /players/{name}/pardon`
- `GET /allowlist`, `POST /allowlist`, `DELETE /allowlist/{name}`
- `GET /addons`, `POST /addons`, `DELETE /addons/{kind}/{folder}`
- `GET /backups`, `POST /backups`, `GET /backups/{filename}/download`, `DELETE /backups/{filename}`, `POST /backups/restore`

World backups and add-on installation/removal require the server to be stopped. Restoring a backup requires an explicit confirmation and moves the current world to a safety-copy folder before restoring. Add-on installation updates the configured world's behavior/resource pack activation lists when a valid manifest UUID is present.

## Tests

From `agent/`:

```bash
python -m compileall -q app
PYTHONPATH=. pytest -q
```
