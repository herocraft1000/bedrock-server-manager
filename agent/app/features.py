"""Owner-only extensions for Bedrock Server Manager.

All file operations are confined to the configured Bedrock server directory.
World restore is deliberately limited to the configured world and requires
an explicit confirmation while the server is stopped.
"""
import json
import os
import re
import shutil
import tempfile
import time
import zipfile
from pathlib import Path, PurePosixPath
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

router = APIRouter()
SERVER_DIR = Path(os.environ.get("BEDROCK_SERVER_DIR", str(Path.home() / "MinecraftServer/server"))).expanduser()
TOKEN = os.environ.get("BEDROCK_AGENT_TOKEN", "")
BACKUP_DIR = SERVER_DIR.parent / "backups"
MAX_UPLOAD = 100 * 1024 * 1024


def authorize_feature(authorization: str = ""):
    # The parent app applies its own auth dependency to every route below.
    return None


def _safe_name(value: str) -> str:
    # Reject path components rather than silently reducing them to a basename.
    if not value or value != Path(value).name or "/" in value or "\\" in value:
        raise HTTPException(status_code=400, detail="Invalid file name")
    name = value
    if name in {".", ".."} or not re.fullmatch(r"[A-Za-z0-9_. -]{1,100}", name):
        raise HTTPException(status_code=400, detail="Invalid file name")
    return name


def _world_name() -> str:
    props = SERVER_DIR / "server.properties"
    if not props.exists():
        raise HTTPException(status_code=404, detail="server.properties not found")
    for line in props.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.strip().startswith("level-name="):
            return _safe_name(line.split("=", 1)[1].strip())
    return "Bedrock level"


def _server_running():
    # Import lazily to avoid a circular import with main.py.
    from . import main
    return main.any_server_running()


def _managed_command(command: str):
    from . import main
    with main.PROCESS_LOCK:
        if not main.managed_running() or main.PROCESS is None or main.PROCESS.stdin is None:
            running, pid, _ = main.any_server_running()
            if running:
                raise HTTPException(status_code=409, detail=f"Server PID {pid} is not managed by the app")
            raise HTTPException(status_code=409, detail="Server is not running")
        main.PROCESS.stdin.write(command + "\n")
        main.PROCESS.stdin.flush()


def _read_allowlist() -> list[dict]:
    path = SERVER_DIR / "allowlist.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, json.JSONDecodeError):
        raise HTTPException(status_code=500, detail="allowlist.json is invalid")


def _write_allowlist(entries: list[dict]):
    path = SERVER_DIR / "allowlist.json"
    temp = path.with_suffix(".json.tmp")
    temp.write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")
    os.replace(temp, path)


def _update_world_pack_reference(kind: str, pack_id: str, version: list):
    world = SERVER_DIR / _world_name()
    if not world.is_dir():
        return False
    filename = "world_behavior_packs.json" if kind == "behavior_packs" else "world_resource_packs.json"
    path = world / filename
    try:
        entries = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
        if not isinstance(entries, list):
            raise ValueError("Pack activation file must contain a JSON array")
    except (OSError, json.JSONDecodeError, ValueError):
        raise HTTPException(status_code=409, detail=f"{filename} is invalid; add-on files were installed but not activated")
    normalized_version = version if isinstance(version, list) and len(version) == 3 else [1, 0, 0]
    if not any(str(item.get("pack_id", "")).lower() == pack_id.lower() for item in entries if isinstance(item, dict)):
        entries.append({"pack_id": pack_id, "version": normalized_version})
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")
    os.replace(temp, path)
    return True


def _remove_world_pack_reference(kind: str, pack_id: str):
    world = SERVER_DIR / _world_name()
    if not world.is_dir():
        return
    filename = "world_behavior_packs.json" if kind == "behavior_packs" else "world_resource_packs.json"
    path = world / filename
    if not path.exists():
        return
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(entries, list):
            return
        updated = [item for item in entries if not (isinstance(item, dict) and str(item.get("pack_id", "")).lower() == pack_id.lower())]
        temp = path.with_suffix(path.suffix + ".tmp")
        temp.write_text(json.dumps(updated, indent=2) + "\n", encoding="utf-8")
        os.replace(temp, path)
    except (OSError, json.JSONDecodeError):
        raise HTTPException(status_code=409, detail=f"Could not safely update {filename}")


class AllowlistEntry(BaseModel):
    name: str = Field(min_length=1, max_length=32)
    xuid: Optional[str] = Field(default=None, max_length=64)


class RestoreRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=160)
    confirm: bool = False


@router.get("/telemetry")
def telemetry():
    running, pid, managed = _server_running()
    memory = {}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            key, raw = line.split(":", 1)
            if key in {"MemTotal", "MemAvailable"}:
                memory[key] = int(raw.strip().split()[0]) * 1024
    except (OSError, ValueError):
        pass
    disk = shutil.disk_usage(SERVER_DIR)
    rss = None
    if running and pid:
        try:
            pages = int((Path("/proc") / str(pid) / "statm").read_text().split()[1])
            rss = pages * os.sysconf("SC_PAGE_SIZE")
        except (OSError, ValueError, IndexError):
            pass
    return {
        "server_running": running,
        "pid": pid,
        "managed_by_agent": managed,
        "memory_total_bytes": memory.get("MemTotal"),
        "memory_available_bytes": memory.get("MemAvailable"),
        "server_rss_bytes": rss,
        "disk_total_bytes": disk.total,
        "disk_free_bytes": disk.free,
        "load_average": list(os.getloadavg()) if hasattr(os, "getloadavg") else None,
        "sampled_at": int(time.time()),
    }


@router.get("/players")
def players():
    # Bedrock's list command is reflected in the Agent-managed server log.
    from . import main
    log_path = main.LOG_PATH
    before_size = log_path.stat().st_size if log_path.exists() else 0
    _managed_command("list")
    deadline = time.monotonic() + 2.5
    latest = None
    while time.monotonic() < deadline:
        if log_path.exists():
            try:
                with log_path.open("r", encoding="utf-8", errors="replace") as stream:
                    stream.seek(before_size)
                    new_lines = stream.read().splitlines()
                matches = [line for line in new_lines if "players online" in line.lower() or "There are " in line]
                if matches:
                    latest = matches[-1]
                    break
            except OSError:
                pass
        time.sleep(0.15)
    count_match = re.search(r"(\d+)\s*/\s*(\d+)", latest or "")
    online_players = []
    if latest and ":" in latest:
        names = latest.split(":", 1)[1].strip()
        if names:
            online_players = [item.strip() for item in names.split(",") if item.strip()]
    return {"players": online_players, "online_count": int(count_match.group(1)) if count_match else None,
            "max_players": int(count_match.group(2)) if count_match else None,
            "latest_list_response": latest,
            "note": "Player names are parsed from the latest Bedrock list command response when the server version includes them."}


@router.post("/players/{player_name}/kick")
def kick_player(player_name: str):
    name = _safe_name(player_name)
    if not re.fullmatch(r"[A-Za-z0-9_]{1,32}", name):
        raise HTTPException(status_code=400, detail="Invalid Minecraft player name")
    _managed_command(f'kick "{name}" Managed by Bedrock Server Manager')
    return {"sent": True, "action": "kick", "player": name}


@router.post("/players/{player_name}/ban")
def ban_player(player_name: str):
    name = _safe_name(player_name)
    if not re.fullmatch(r"[A-Za-z0-9_]{1,32}", name):
        raise HTTPException(status_code=400, detail="Invalid Minecraft player name")
    _managed_command(f'ban "{name}"')
    return {"sent": True, "action": "ban", "player": name}


@router.post("/players/{player_name}/pardon")
def pardon_player(player_name: str):
    name = _safe_name(player_name)
    if not re.fullmatch(r"[A-Za-z0-9_]{1,32}", name):
        raise HTTPException(status_code=400, detail="Invalid Minecraft player name")
    _managed_command(f'pardon "{name}"')
    return {"sent": True, "action": "pardon", "player": name}


@router.get("/allowlist")
def get_allowlist():
    return {"entries": _read_allowlist()}


@router.post("/allowlist")
def add_allowlist(entry: AllowlistEntry):
    entries = _read_allowlist()
    if any(str(item.get("name", "")).casefold() == entry.name.casefold() for item in entries):
        raise HTTPException(status_code=409, detail="Player is already on the allowlist")
    value = {"name": entry.name}
    if entry.xuid:
        value["xuid"] = entry.xuid
    entries.append(value)
    _write_allowlist(entries)
    running, _, managed = _server_running()
    if running and managed:
        _managed_command(f'allowlist add "{entry.name}"')
        return {"saved": True, "entries": entries, "command_sent": True, "restart_or_reload_required": False}
    return {"saved": True, "entries": entries, "command_sent": False, "restart_or_reload_required": True}


@router.delete("/allowlist/{player_name}")
def remove_allowlist(player_name: str):
    name = _safe_name(player_name)
    entries = _read_allowlist()
    updated = [item for item in entries if str(item.get("name", "")).casefold() != name.casefold()]
    if len(updated) == len(entries):
        raise HTTPException(status_code=404, detail="Player not found on allowlist")
    _write_allowlist(updated)
    running, _, managed = _server_running()
    if running and managed:
        _managed_command(f'allowlist remove "{name}"')
        return {"removed": True, "entries": updated, "command_sent": True, "restart_or_reload_required": False}
    return {"removed": True, "entries": updated, "command_sent": False, "restart_or_reload_required": True}


@router.get("/backups")
def list_backups():
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for path in sorted(BACKUP_DIR.glob("world-*.zip"), key=lambda p: p.stat().st_mtime, reverse=True):
        items.append({"filename": path.name, "size_bytes": path.stat().st_size,
                      "modified_at": int(path.stat().st_mtime)})
    return {"backups": items}


@router.post("/backups")
def create_backup():
    running, _, _ = _server_running()
    if running:
        raise HTTPException(status_code=409, detail="Stop the server before creating a consistent world backup")
    world = SERVER_DIR / _world_name()
    if not world.is_dir():
        raise HTTPException(status_code=404, detail="World folder not found")
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    destination = BACKUP_DIR / f"world-{stamp}.zip"
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
        for file in world.rglob("*"):
            if file.is_file():
                archive.write(file, file.relative_to(SERVER_DIR))
    return {"created": True, "filename": destination.name, "size_bytes": destination.stat().st_size}


@router.post("/backups/restore")
def restore_backup(body: RestoreRequest):
    if not body.confirm:
        raise HTTPException(status_code=400, detail="Explicit confirmation is required")
    running, _, _ = _server_running()
    if running:
        raise HTTPException(status_code=409, detail="Stop the server before restoring a world")
    filename = _safe_name(body.filename)
    if not filename.startswith("world-") or not filename.endswith(".zip"):
        raise HTTPException(status_code=400, detail="Invalid backup file")
    archive_path = BACKUP_DIR / filename
    if not archive_path.is_file():
        raise HTTPException(status_code=404, detail="Backup not found")
    world_name = _world_name()
    world_dir = SERVER_DIR / world_name
    with tempfile.TemporaryDirectory(dir=SERVER_DIR.parent) as temp_dir:
        temp = Path(temp_dir)
        try:
            with zipfile.ZipFile(archive_path) as archive:
                for info in archive.infolist():
                    member = PurePosixPath(info.filename)
                    if member.is_absolute() or ".." in member.parts:
                        raise HTTPException(status_code=400, detail="Backup contains an unsafe path")
                    if not member.parts or member.parts[0] != world_name:
                        raise HTTPException(status_code=400, detail="Backup does not match the configured world")
                archive.extractall(temp)
        except zipfile.BadZipFile:
            raise HTTPException(status_code=400, detail="Backup archive is damaged")
        extracted_world = temp / world_name
        if not extracted_world.is_dir():
            raise HTTPException(status_code=400, detail="Backup does not contain a world folder")
        stamp = time.strftime("%Y%m%d-%H%M%S")
        if world_dir.exists():
            safety = BACKUP_DIR / f"world-before-restore-{stamp}"
            shutil.move(str(world_dir), str(safety))
        shutil.move(str(extracted_world), str(world_dir))
    return {"restored": True, "world": world_name,
            "safety_copy": f"world-before-restore-{stamp}", "restart_required": True}


@router.get("/addons")
def list_addons():
    result = []
    for kind in ("behavior_packs", "resource_packs"):
        folder = SERVER_DIR / kind
        if folder.exists():
            for manifest in folder.glob("*/manifest.json"):
                try:
                    data = json.loads(manifest.read_text(encoding="utf-8"))
                    header = data.get("header", {})
                    result.append({"type": kind, "folder": manifest.parent.name,
                                   "name": header.get("name", manifest.parent.name),
                                   "version": header.get("version")})
                except (OSError, json.JSONDecodeError):
                    result.append({"type": kind, "folder": manifest.parent.name,
                                   "name": manifest.parent.name, "invalid_manifest": True})
    return {"addons": result, "supported_uploads": [".mcpack", ".mcaddon"]}


@router.post("/addons")
async def upload_addon(file: UploadFile = File(...)):
    running, _, _ = _server_running()
    if running:
        raise HTTPException(status_code=409, detail="Stop the server before installing or activating add-ons")
    filename = _safe_name(file.filename or "")
    suffix = Path(filename).suffix.lower()
    if suffix not in {".mcpack", ".mcaddon"}:
        raise HTTPException(status_code=400, detail="Only .mcpack and .mcaddon files are supported")
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(status_code=413, detail="Add-on exceeds the 100 MB upload limit")
    if not zipfile.is_zipfile(__import__("io").BytesIO(data)):
        raise HTTPException(status_code=400, detail="Add-on is not a valid package")
    staging = SERVER_DIR / ".addon-staging"
    staging.mkdir(parents=True, exist_ok=True)
    temp_file = staging / filename
    temp_file.write_bytes(data)
    installed = []
    try:
        with zipfile.ZipFile(temp_file) as archive:
            names = archive.namelist()
            if len(names) > 2000 or sum(info.file_size for info in archive.infolist()) > 250 * 1024 * 1024:
                raise HTTPException(status_code=413, detail="Add-on expands beyond the supported package limits")
            for name in names:
                member = PurePosixPath(name)
                if member.is_absolute() or ".." in member.parts:
                    raise HTTPException(status_code=400, detail="Package contains an unsafe path")
            manifests = [n for n in names if n.endswith("manifest.json")]
            if not manifests:
                raise HTTPException(status_code=400, detail="No manifest.json found in add-on")
            for manifest_name in manifests:
                parts = PurePosixPath(manifest_name).parts
                manifest_data = json.loads(archive.read(manifest_name).decode("utf-8"))
                module_types = {m.get("type") for m in manifest_data.get("modules", [])}
                kind = "resource_packs" if "resources" in module_types else "behavior_packs"
                root = SERVER_DIR / kind
                root.mkdir(parents=True, exist_ok=True)
                pack_folder = root / _safe_name(parts[-2] if len(parts) > 1 else Path(filename).stem)
                if pack_folder.exists():
                    raise HTTPException(status_code=409, detail=f"Add-on folder already exists: {pack_folder.name}. Remove it before replacing.")
                pack_folder.mkdir(parents=True, exist_ok=False)
                prefix = "/".join(parts[:-1])
                for info in archive.infolist():
                    member = PurePosixPath(info.filename)
                    if prefix and not (info.filename == prefix or info.filename.startswith(prefix + "/")):
                        continue
                    if info.is_dir():
                        continue
                    relative = member.parts[len(parts[:-1]):] if prefix else member.parts
                    target = pack_folder.joinpath(*relative)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(archive.read(info.filename))
                header = manifest_data.get("header", {})
                pack_id = str(header.get("uuid", "")).strip()
                version = header.get("version", [1, 0, 0])
                activated = False
                if pack_id:
                    activated = _update_world_pack_reference(kind, pack_id, version)
                installed.append({"type": kind, "folder": pack_folder.name,
                                  "name": header.get("name", pack_folder.name),
                                  "uuid": pack_id or None, "activated": activated})
    except (zipfile.BadZipFile, UnicodeDecodeError, json.JSONDecodeError, KeyError):
        raise HTTPException(status_code=400, detail="Add-on package or manifest is invalid")
    finally:
        temp_file.unlink(missing_ok=True)
    return {"installed": installed, "restart_required": True}


@router.delete("/addons/{kind}/{folder_name}")
def delete_addon(kind: str, folder_name: str):
    if kind not in {"behavior_packs", "resource_packs"}:
        raise HTTPException(status_code=400, detail="Invalid add-on type")
    folder = SERVER_DIR / kind / _safe_name(folder_name)
    if not folder.is_dir() or not (folder / "manifest.json").is_file():
        raise HTTPException(status_code=404, detail="Add-on not found")
    running, _, _ = _server_running()
    if running:
        raise HTTPException(status_code=409, detail="Stop the server before removing an add-on")
    try:
        manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        pack_id = str(manifest.get("header", {}).get("uuid", "")).strip()
        if pack_id:
            _remove_world_pack_reference(kind, pack_id)
    except (OSError, json.JSONDecodeError):
        raise HTTPException(status_code=409, detail="Add-on manifest is invalid; refusing to remove it")
    shutil.rmtree(folder)
    return {"deleted": True, "folder": folder.name, "restart_required": True}


@router.delete("/backups/{filename}")
def delete_backup(filename: str):
    name = _safe_name(filename)
    if not name.startswith("world-") or not name.endswith(".zip"):
        raise HTTPException(status_code=400, detail="Invalid backup file")
    path = BACKUP_DIR / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Backup not found")
    path.unlink()
    return {"deleted": True, "filename": name}


@router.get("/backups/{filename}/download")
def download_backup(filename: str):
    name = _safe_name(filename)
    if not name.startswith("world-") or not name.endswith(".zip"):
        raise HTTPException(status_code=400, detail="Invalid backup file")
    path = BACKUP_DIR / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Backup not found")
    return FileResponse(path, media_type="application/zip", filename=name)
