import os
import shutil
import socket
import subprocess
import threading
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

APP = FastAPI(title="Bedrock Server Manager Agent", version="0.2.0")
SERVER_DIR = Path(os.environ.get("BEDROCK_SERVER_DIR", str(Path.home() / "MinecraftServer/server"))).expanduser()
PROPERTIES = SERVER_DIR / "server.properties"
TOKEN = os.environ.get("BEDROCK_AGENT_TOKEN", "")
PROCESS: Optional[subprocess.Popen] = None
PROCESS_LOCK = threading.RLock()
LOG_PATH = SERVER_DIR / "manager-agent.log"


def authorize(authorization: str = Header(default="")):
    if not TOKEN:
        raise HTTPException(status_code=503, detail="Agent token is not configured")
    if authorization != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="Unauthorized")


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
    written = set()
    for line in lines:
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            key = stripped.split("=", 1)[0].strip()
            if key in values:
                line = f"{key}={values[key]}"
                written.add(key)
        updated.append(line)
    for key, value in values.items():
        if key not in written:
            updated.append(f"{key}={value}")
    temp_path = PROPERTIES.with_suffix(".properties.tmp")
    temp_path.write_text("\n".join(updated) + "\n", encoding="utf-8")
    os.replace(temp_path, PROPERTIES)


def external_server_pid() -> Optional[int]:
    """Find an existing BDS process so the agent never starts a duplicate."""
    proc = Path("/proc")
    if not proc.exists():
        return None
    for entry in proc.iterdir():
        if not entry.name.isdigit() or int(entry.name) == os.getpid():
            continue
        try:
            cmdline = (entry / "cmdline").read_bytes()
        except (OSError, PermissionError):
            continue
        if b"bedrock_server" in cmdline and b"uvicorn" not in cmdline:
            return int(entry.name)
    return None


def managed_running() -> bool:
    return PROCESS is not None and PROCESS.poll() is None


def any_server_running() -> tuple[bool, Optional[int], bool]:
    if managed_running() and PROCESS is not None:
        return True, PROCESS.pid, True
    pid = external_server_pid()
    return (pid is not None, pid, False)


def box64_command(binary: Path) -> list[str]:
    configured = os.environ.get("BOX64_BIN", "").strip()
    candidates = [
        configured,
        shutil.which("box64") or "",
        str(Path.home() / "box64/build-arm64/box64"),
        str(Path.home() / "box64/build/box64"),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return [candidate, str(binary)]
    raise HTTPException(
        status_code=500,
        detail="Box64 executable not found. Set BOX64_BIN to the full path of your Box64 binary."
    )


def start_server_process() -> dict:
    global PROCESS
    with PROCESS_LOCK:
        running, pid, managed = any_server_running()
        if running:
            return {"running": True, "pid": pid, "managed_by_agent": managed,
                    "message": "Existing server detected; no duplicate was started"}
        if not PROPERTIES.exists():
            raise HTTPException(status_code=404, detail="server.properties not found")
        binary = SERVER_DIR / "bedrock_server"
        if not binary.exists():
            raise HTTPException(status_code=404, detail="bedrock_server binary not found")
        command = box64_command(binary)
        env = os.environ.copy()
        try:
            log_handle = open(LOG_PATH, "a", encoding="utf-8")
            PROCESS = subprocess.Popen(
                command, cwd=SERVER_DIR, env=env, stdin=subprocess.PIPE,
                stdout=log_handle, stderr=subprocess.STDOUT, text=True,
                start_new_session=True
            )
            log_handle.close()
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Could not start Bedrock Server: {exc}")
        return {"running": True, "pid": PROCESS.pid, "managed_by_agent": True}


class SettingsUpdate(BaseModel):
    server_name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    level_name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    max_players: Optional[int] = Field(default=None, ge=1, le=100)
    view_distance: Optional[int] = Field(default=None, ge=5, le=32)
    tick_distance: Optional[int] = Field(default=None, ge=4, le=12)
    difficulty: Optional[str] = Field(default=None, pattern="^(peaceful|easy|normal|hard)$")
    gamemode: Optional[str] = Field(default=None, pattern="^(survival|creative|adventure|spectator)$")
    allow_list: Optional[bool] = None
    online_mode: Optional[bool] = None
    allow_cheats: Optional[bool] = None


class ConsoleCommand(BaseModel):
    command: str = Field(min_length=1, max_length=500)


@APP.on_event("startup")
def optional_auto_start():
    if os.environ.get("BEDROCK_AUTO_START", "0").lower() in ("1", "true", "yes"):
        try:
            start_server_process()
        except Exception as exc:
            with open(LOG_PATH, "a", encoding="utf-8") as log:
                log.write(f"\n[manager] Auto-start failed: {exc}\n")


@APP.get("/health")
def health(_: None = Depends(authorize)):
    return {"ok": True, "agent": "bedrock-server-manager", "version": "0.2.0"}


@APP.get("/status")
def status(_: None = Depends(authorize)):
    with PROCESS_LOCK:
        running, pid, managed = any_server_running()
    return {"running": running, "pid": pid, "managed_by_agent": managed,
            "server_dir": str(SERVER_DIR)}


@APP.get("/settings")
def settings(_: None = Depends(authorize)):
    data = read_properties()
    keys = ("server-name", "max-players", "view-distance", "tick-distance",
            "allow-list", "online-mode", "level-name", "difficulty", "gamemode",
            "allow-cheats", "server-port", "server-portv6", "enable-lan-visibility",
            "default-player-permission-level", "texturepack-required", "max-threads",
            "compression-threshold", "compression-algorithm", "player-idle-timeout")
    return {key: data.get(key) for key in keys}


@APP.put("/settings")
def update_settings(body: SettingsUpdate, _: None = Depends(authorize)):
    running, _, _ = any_server_running()
    if running:
        raise HTTPException(status_code=409, detail="Stop the server before changing server.properties")
    mapping = {
        "server_name": "server-name",
        "level_name": "level-name",
        "max_players": "max-players",
        "view_distance": "view-distance",
        "tick_distance": "tick-distance",
        "difficulty": "difficulty",
        "gamemode": "gamemode",
        "allow_list": "allow-list",
        "online_mode": "online-mode",
        "allow_cheats": "allow-cheats",
    }
    supplied = body.model_dump(exclude_none=True)
    if not supplied:
        raise HTTPException(status_code=400, detail="No settings were supplied")
    values = {}
    for field, value in supplied.items():
        if field in {"server_name", "level_name"}:
            value = value.strip()
            if not value or any(ch in value for ch in ("\r", "\n", "=", "\x00")):
                raise HTTPException(status_code=400, detail=f"Invalid value for {field}")
        if isinstance(value, bool):
            value = str(value).lower()
        else:
            value = str(value)
        values[mapping[field]] = value
    write_properties(values)
    return {"saved": True, "restart_required": True, "updated": values}

@APP.post("/server/start")
def start_server(_: None = Depends(authorize)):
    return start_server_process()


@APP.post("/server/stop")
def stop_server(_: None = Depends(authorize)):
    with PROCESS_LOCK:
        if not managed_running() or PROCESS is None:
            running, pid, _ = any_server_running()
            if running:
                raise HTTPException(status_code=409,
                    detail=f"Server PID {pid} was started outside the manager. Stop it from its original console once, then start it through the app.")
            return {"running": False, "message": "Server is already stopped"}
        if PROCESS.stdin:
            PROCESS.stdin.write("stop\n")
            PROCESS.stdin.flush()
        try:
            PROCESS.wait(timeout=60)
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=504,
                detail="Server did not stop gracefully. It was not force-killed to protect the world.")
        return {"running": False, "managed_by_agent": True}


@APP.post("/server/restart")
def restart_server(_: None = Depends(authorize)):
    stop_server()
    return start_server_process()


@APP.post("/command")
def send_console_command(body: ConsoleCommand, _: None = Depends(authorize)):
    command = body.command.strip()
    if command.startswith("/"):
        command = command[1:]
    if not command or "\n" in command or "\r" in command or "\x00" in command:
        raise HTTPException(status_code=400, detail="Enter one Minecraft console command per request")
    with PROCESS_LOCK:
        if not managed_running() or PROCESS is None or PROCESS.stdin is None:
            running, pid, _ = any_server_running()
            if running:
                raise HTTPException(status_code=409,
                    detail=f"Server PID {pid} is not attached to the manager console. Start it through the app to enable command control.")
            raise HTTPException(status_code=409, detail="Server is not running")
        try:
            PROCESS.stdin.write(command + "\n")
            PROCESS.stdin.flush()
        except (BrokenPipeError, OSError):
            raise HTTPException(status_code=503, detail="Server console is no longer available")
    return {"sent": True, "command": command,
            "note": "Check /logs for the server response"}


@APP.get("/logs")
def logs(lines: int = 100, _: None = Depends(authorize)):
    lines = max(1, min(lines, 500))
    if not LOG_PATH.exists():
        return {"lines": []}
    return {"lines": LOG_PATH.read_text(encoding="utf-8", errors="replace").splitlines()[-lines:]}


# Extended owner-only management endpoints.
from .features import router as features_router
APP.include_router(features_router, dependencies=[Depends(authorize)])


@APP.get("/network")
def network_address(_: None = Depends(authorize)):
    """Return the phone's current LAN address and Bedrock's configured UDP port."""
    address = ""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # UDP connect selects the outbound interface; it does not send a packet.
        probe.connect(("1.1.1.1", 80))
        address = probe.getsockname()[0]
    except OSError:
        pass
    finally:
        probe.close()
    properties = read_properties()
    port = int(properties.get("server-port", "19132"))
    return {
        "ip_address": address or None,
        "port": port,
        "server_address": f"{address}:{port}" if address else None,
        "network_type": "LAN",
        "note": "This is the phone's local network address. It may change when the network reconnects."
    }
