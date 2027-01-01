#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$HOME/bedrock-server-manager"
AGENT_DIR="$PROJECT_DIR/agent"
SERVER_DIR="$HOME/MinecraftServer/server"
BOX64_BIN="$HOME/box64/build-arm64/box64"
TOKEN_FILE="$HOME/.bedrock_agent_token"

if [ ! -f "$TOKEN_FILE" ]; then
  echo "Agent token file not found: $TOKEN_FILE"
  exit 1
fi

cd "$AGENT_DIR"
if [ ! -x ".venv/bin/python" ]; then
  python -m venv .venv
fi
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt

export BEDROCK_SERVER_DIR="$SERVER_DIR"
export BOX64_BIN="$BOX64_BIN"
export BEDROCK_AGENT_TOKEN="$(cat "$TOKEN_FILE")"
export BEDROCK_AUTO_START=0

exec uvicorn app.main:APP --host 127.0.0.1 --port 8787
