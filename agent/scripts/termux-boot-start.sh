#!/data/data/com.termux/files/usr/bin/sh
# Termux:Boot script. Keep the host phone awake while the Bedrock manager agent runs.
termux-wake-lock
proot-distro login ubuntu -- bash -lc '
  export BEDROCK_SERVER_DIR="$HOME/MinecraftServer/server"
  export BOX64_BIN="$HOME/box64/build-arm64/box64"
  export BEDROCK_AUTO_START=1
  cd "$HOME/bedrock-server-manager/agent"
  . .venv/bin/activate
  exec uvicorn app.main:APP --host 127.0.0.1 --port 8787
' >> "$HOME/bedrock-manager-boot.log" 2>&1
