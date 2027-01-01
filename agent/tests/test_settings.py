from fastapi import HTTPException
import pytest

from app import main


def test_write_properties_updates_existing_and_adds_missing(tmp_path, monkeypatch):
    props = tmp_path / "server.properties"
    props.write_text("# keep comment\nmax-players=5\n", encoding="utf-8")
    monkeypatch.setattr(main, "PROPERTIES", props)

    main.write_properties({"max-players": "12", "server-name": "Bedrock Home"})

    content = props.read_text(encoding="utf-8")
    assert "# keep comment" in content
    assert "max-players=12" in content
    assert "server-name=Bedrock Home" in content


def test_settings_update_refuses_to_edit_running_server(tmp_path, monkeypatch):
    props = tmp_path / "server.properties"
    props.write_text("max-players=5\n", encoding="utf-8")
    monkeypatch.setattr(main, "PROPERTIES", props)
    monkeypatch.setattr(main, "any_server_running", lambda: (True, 1234, False))

    with pytest.raises(HTTPException) as error:
        main.update_settings(main.SettingsUpdate(max_players=10))

    assert error.value.status_code == 409
    assert props.read_text(encoding="utf-8") == "max-players=5\n"


def test_settings_update_validates_and_persists_all_supported_fields(tmp_path, monkeypatch):
    props = tmp_path / "server.properties"
    props.write_text("max-players=5\n", encoding="utf-8")
    monkeypatch.setattr(main, "PROPERTIES", props)
    monkeypatch.setattr(main, "any_server_running", lambda: (False, None, False))

    result = main.update_settings(main.SettingsUpdate(
        server_name="My Bedrock World",
        max_players=8,
        difficulty="hard",
        gamemode="creative",
        allow_list=True,
        online_mode=True,
    ))

    saved = main.read_properties()
    assert result["saved"] is True
    assert saved["server-name"] == "My Bedrock World"
    assert saved["max-players"] == "8"
    assert saved["difficulty"] == "hard"
    assert saved["gamemode"] == "creative"
    assert saved["allow-list"] == "true"
    assert saved["online-mode"] == "true"


def test_empty_settings_patch_is_rejected(tmp_path, monkeypatch):
    props = tmp_path / "server.properties"
    props.write_text("max-players=5\n", encoding="utf-8")
    monkeypatch.setattr(main, "PROPERTIES", props)
    monkeypatch.setattr(main, "any_server_running", lambda: (False, None, False))

    with pytest.raises(HTTPException) as error:
        main.update_settings(main.SettingsUpdate())

    assert error.value.status_code == 400


def test_addon_name_rejects_path_traversal():
    from app.features import _safe_name

    with pytest.raises(HTTPException) as error:
        _safe_name("../outside")

    assert error.value.status_code == 400


def test_settings_model_rejects_invalid_difficulty():
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        main.SettingsUpdate(difficulty="nightmare")


def test_addon_activation_preserves_existing_world_packs(tmp_path, monkeypatch):
    from app import features

    server = tmp_path / "server"
    world = server / "World"
    world.mkdir(parents=True)
    (server / "server.properties").write_text("level-name=World\n", encoding="utf-8")
    existing = [{"pack_id": "old-pack", "version": [1, 0, 0]}]
    (world / "world_behavior_packs.json").write_text(__import__("json").dumps(existing), encoding="utf-8")
    monkeypatch.setattr(features, "SERVER_DIR", server)

    assert features._update_world_pack_reference("behavior_packs", "new-pack", [2, 1, 0]) is True
    saved = __import__("json").loads((world / "world_behavior_packs.json").read_text(encoding="utf-8"))
    assert saved == existing + [{"pack_id": "new-pack", "version": [2, 1, 0]}]

    features._remove_world_pack_reference("behavior_packs", "new-pack")
    saved = __import__("json").loads((world / "world_behavior_packs.json").read_text(encoding="utf-8"))
    assert saved == existing
