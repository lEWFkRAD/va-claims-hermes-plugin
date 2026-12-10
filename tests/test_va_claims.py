"""Tests for the va-claims Hermes 1.0 plugin (store, tools, dashboard API, desktop syntax)."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture()
def isolated_home(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.delenv("VA_CLAIMS_CLIENT_ID", raising=False)
    monkeypatch.delenv("VA_CLAIMS_PRIVATE_KEY", raising=False)
    monkeypatch.delenv("VA_REFERENCE_API_KEY", raising=False)
    monkeypatch.delenv("VA_CLAIMS_ICN", raising=False)
    return tmp_path


@pytest.fixture()
def va_modules(isolated_home):
    # Ensure plugin root is importable for direct-file fallback imports
    root_str = str(ROOT)
    added = root_str not in sys.path
    if added:
        sys.path.insert(0, root_str)
    try:
        store = _load_module("va_claims_test_store", ROOT / "store.py")
        sys.modules["va_claims_store"] = store
        plugin = _load_module("va_claims_test_init", ROOT / "__init__.py")
        api = _load_module("va_claims_test_api", ROOT / "dashboard" / "plugin_api.py")
        yield types.SimpleNamespace(store=store, plugin=plugin, api=api, home=isolated_home)
    finally:
        for k in ("va_claims_test_store", "va_claims_store", "va_claims_test_init", "va_claims_test_api"):
            sys.modules.pop(k, None)
        if added and root_str in sys.path:
            sys.path.remove(root_str)


class _DummyCtx:
    def __init__(self, cfg: dict | None = None):
        self._cfg = cfg or {}
        self.tools: list[str] = []

    def get_config(self):
        return dict(self._cfg)

    def register_tool(self, *, name, toolset, schema, handler):
        self.tools.append(name)


def test_store_uses_canonical_plugin_data_dir(va_modules):
    store = va_modules.store
    path = Path(store.save("12345V67890", {"icn": "12345V67890", "benefits": {"health": {"status": "enrolled"}}}))
    assert path.parent == va_modules.home / "plugin-data" / "va-claims"
    assert path.is_file()
    loaded = store.load("12345V67890")
    assert loaded["benefits"]["health"]["status"] == "enrolled"


def test_store_migrates_legacy_plugins_data(va_modules):
    store = va_modules.store
    legacy_dir = va_modules.home / "plugins-data" / "va-claims"
    legacy_dir.mkdir(parents=True, exist_ok=True)
    legacy_file = legacy_dir / "claim-99999.json"
    legacy_file.write_text(
        json.dumps(
            {
                "icn": "99999",
                "benefits": {"education": {"status": "36 months remaining"}},
                "deadlines": [{"label": "GI Bill", "due": "2030-01-01", "program": "education"}],
                "snapshots": [],
                "intent_to_file": [],
            }
        ),
        encoding="utf-8",
    )

    loaded = store.load("99999")
    assert loaded["benefits"]["education"]["status"] == "36 months remaining"
    migrated = va_modules.home / "plugin-data" / "va-claims" / "claim-99999.json"
    assert migrated.is_file()
    assert legacy_file.is_file()  # legacy copy preserved


def test_store_uses_hermes_plugin_storage_when_available(va_modules, monkeypatch):
    store = va_modules.store
    target = va_modules.home / "custom-plugin-storage" / "va-claims"
    target.mkdir(parents=True, exist_ok=True)
    called: list[str] = []

    plugins_pkg = types.ModuleType("plugins")
    storage_mod = types.ModuleType("plugins.plugin_storage")

    def fake_plugin_data_dir(name: str) -> Path:
        called.append(name)
        return target

    storage_mod.plugin_data_dir = fake_plugin_data_dir
    plugins_pkg.plugin_storage = storage_mod
    monkeypatch.setitem(sys.modules, "plugins", plugins_pkg)
    monkeypatch.setitem(sys.modules, "plugins.plugin_storage", storage_mod)

    assert store.data_dir() == target
    assert called == ["va-claims"]


def test_env_or_cfg_uses_secret_scope(va_modules, monkeypatch):
    plugin = va_modules.plugin
    ctx = _DummyCtx()
    seen: list[str] = []

    agent_pkg = types.ModuleType("agent")
    scope_mod = types.ModuleType("agent.secret_scope")

    def fake_get_secret(name: str, default=None):
        seen.append(name)
        return "scoped-secret-value" if name == "VA_REFERENCE_API_KEY" else default

    scope_mod.get_secret = fake_get_secret
    agent_pkg.secret_scope = scope_mod
    monkeypatch.setitem(sys.modules, "agent", agent_pkg)
    monkeypatch.setitem(sys.modules, "agent.secret_scope", scope_mod)

    assert plugin._env_or_cfg(ctx, "reference_api_key", "VA_REFERENCE_API_KEY") == "scoped-secret-value"
    assert seen == ["VA_REFERENCE_API_KEY"]


def test_missing_pyjwt_mentions_pm_repair(va_modules, monkeypatch):
    plugin = va_modules.plugin
    plugin._token_cache.update({"token": None, "expires_at": 0.0, "env": None})
    ctx = _DummyCtx({"client_id": "cid", "private_key_path": str(va_modules.home / "missing.pem")})
    monkeypatch.setitem(sys.modules, "jwt", None)

    token, err = plugin._ccg_token(ctx, "sandbox")
    assert token is None
    assert err is not None
    assert "hermes pm repair" in err
    assert "pip install" not in err


def test_tools_register_and_roundtrip(va_modules):
    plugin = va_modules.plugin
    ctx = _DummyCtx()
    plugin.register(ctx)
    assert set(ctx.tools) == {
        "va_claim_status",
        "va_claim_track",
        "va_disability_lookup",
        "va_intent_to_file",
        "va_benefit_track",
        "va_benefit_summary",
        "va_claim_guide",
    }

    intent = json.loads(plugin.va_intent_to_file(ctx, {"icn": "101", "conditions": ["tinnitus"]}))
    assert intent["success"] is True
    assert intent["recorded"]["conditions"] == ["tinnitus"]

    benefit = json.loads(
        plugin.va_benefit_track(
            ctx, {"icn": "101", "program": "life_insurance", "status": "SGLI active", "expires_on": "2027-06-01"}
        )
    )
    assert benefit["success"] is True

    summary = json.loads(plugin.va_benefit_summary(ctx, {"icn": "101"}))
    assert summary["success"] is True
    assert "life_insurance" in summary["programs"]
    assert len(summary["deadlines"]) == 2
    assert "Intent to file" in plugin.va_claim_guide(ctx, {"topic": "file"})


def test_dashboard_api_endpoints(va_modules):
    api = va_modules.api
    assert api.health()["ok"] is True

    res = api.benefit({"icn": "202", "program": "health", "fields": {"status": "priority group 1"}})
    assert res["ok"] is True

    dl = api.deadline({"icn": "202", "label": "CHAMPVA renewal", "due": "2027-05-01", "program": "champva"})
    assert dl["ok"] is True
    assert any(d["label"] == "CHAMPVA renewal" for d in dl["deadlines"])

    s = api.summary(icn="202")
    assert s["icn"] == "202"
    assert "health" in s["programs"]
    assert len(api.people()["people"]) == 1
    assert "text" in api.guide(topic="file")


def test_desktop_plugin_uses_1_0_sdk_patterns():
    js = (ROOT / "desktop" / "plugin.js").read_text(encoding="utf-8")
    assert "ROUTES_AREA" in js
    assert "SIDEBAR_NAV_AREA" in js
    assert "PALETTE_AREA" in js
    assert "statusBar.right" not in js
    assert "ctx.i18n" in js
    assert "redesign" in js
    assert "ctx.onDispose" in js
    assert "--portal-surface-card" in js
    assert "onValueChange: setLabel" not in js
    assert "onValueChange: setDue" not in js
    assert "onValueChange: setIcn" not in js
