import os
import signal
import subprocess
import threading
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

APP = FastAPI(title="Bedrock Server Manager Agent", version="0.1.0")
SERVER_DIR = Path(os.environ.get("BEDROCK_SERVER_DIR", str(Path.home() / "MinecraftServer/server"))).expanduser()
PROPERTIES = SERVER_DIR / "server.properties"
TOKEN = os.environ.get("BEDROCK_AGENT_TOKEN", "")
PROCESS: Optional[subprocess.Popen] = None
PROCESS_LOCK = threading.Lock()
LOG_PATH = SERVER_DIR / "manager-agent.log"


def authorize(authorization: str = Header(default="")):
    if not TOKEN:
        raise HTTPException(status_code=503, detail="Agent token is not configured")
    if authorization != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="Unauthorized")


def is_running() -> bool:
    return PROCESS is not None and PROCESS.poll() is None


def read_properties() -> dict[str, str]:
    if not PROPERTIES.exists():
        raise HTTPException(status_code=404, detail="server.properties not found")
    values: dict[str, str] = {}
    for line in PROPERTIES.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values


def write_properties(values: dict[str, str]) -> None:
    lines = PROPERTIES.read_text(encoding="utf-8").splitlines()
    updated = []
    for line in lines:
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            key = stripped.split("=", 1)[0].strip()
            if key in values:
                line = f"{key}={values[key]}"
        updated.append(line)
    PROPERTIES.write_text("\n".join(updated) + "\n", encoding="utf-8")


class SettingsUpdate(BaseModel):
    max_players: int = Field(ge=1, le=10)
    view_distance: int = Field(ge=5, le=32)
    tick_distance: int = Field(ge=4, le=12)


@APP.get("/health")
def health(_: None = Depends(authorize)):
    return {"ok": True, "agent": "bedrock-server-manager", "version": "0.1.0"}


@APP.get("/status")
def status(_: None = Depends(authorize)):
    with PROCESS_LOCK:
        running = is_running()
    return {"running": running, "pid": PROCESS.pid if running and PROCESS else None}


@APP.get("/settings")
def settings(_: None = Depends(authorize)):
    data = read_properties()
    keys = ("max-players", "view-distance", "tick-distance", "allow-list", "online-mode")
    return {key: data.get(key) for key in keys}


@APP.put("/settings")
def update_settings(body: SettingsUpdate, _: None = Depends(authorize)):
    if is_running():
        raise HTTPException(status_code=409, detail="Stop the server before changing settings")
    write_properties({
        "max-players": str(body.max_players),
        "view-distance": str(body.view_distance),
        "tick-distance": str(body.tick_distance),
    })
    return {"saved": True, "restart_required": True}


@APP.post("/server/start")
def start_server(_: None = Depends(authorize)):
    global PROCESS
    with PROCESS_LOCK:
        if is_running():
            return {"running": True, "message": "Server already running"}
        binary = SERVER_DIR / "bedrock_server"
        if not binary.exists():
            raise HTTPException(status_code=404, detail="bedrock_server binary not found")
        env = os.environ.copy()
        box64 = env.get("BOX64_BIN", "")
        command = [box64, str(binary)] if box64 else [str(binary)]
        try:
            PROCESS = subprocess.Popen(
                command, cwd=SERVER_DIR, env=env,
                stdin=subprocess.PIPE, stdout=open(LOG_PATH, "a", encoding="utf-8"),
                stderr=subprocess.STDOUT, text=True, start_new_session=True
            )
        except OSError as exc:
            raise HTTPException(status_code=500, detail=str(exc))
    return {"running": True, "pid": PROCESS.pid}


@APP.post("/server/stop")
def stop_server(_: None = Depends(authorize)):
    with PROCESS_LOCK:
        if not is_running() or PROCESS is None:
            return {"running": False, "message": "Server is not managed by this agent"}
        if PROCESS.stdin:
            PROCESS.stdin.write("stop\n")
            PROCESS.stdin.flush()
        try:
            PROCESS.wait(timeout=45)
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=504, detail="Server did not stop gracefully; no forced kill was performed")
        return {"running": False}


@APP.get("/logs")
def logs(lines: int = 100, _: None = Depends(authorize)):
    lines = max(1, min(lines, 500))
    if not LOG_PATH.exists():
        return {"lines": []}
    return {"lines": LOG_PATH.read_text(encoding="utf-8", errors="replace").splitlines()[-lines:]}
