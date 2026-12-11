"""Local benefits store shared by the va-claims tools and the dashboard API.

One JSON file per veteran under ``<HERMES_HOME>/plugin-data/va-claims/``
(resolved via ``plugins.plugin_storage.plugin_data_dir("va-claims")``).
Existing files in the legacy ``<HERMES_HOME>/plugins-data/va-claims/`` folder
are automatically migrated on first access so no veteran history is lost.
Tracks: disability claims, education (Post-9/11 GI Bill), health coverage
(VHA enrollment, CHAMPVA), plus deadlines and notes.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PLUGIN_STORAGE_NAME = "va-claims"
PROGRAMS = ("disability", "education", "health", "champva", "life_insurance", "pension", "voc_rehab")


def _hermes_home() -> Path:
    """Resolve the active Hermes home directory (profile-aware inside Hermes,
    platform-aware when running standalone/MCP)."""
    try:
        from hermes_constants import get_hermes_home

        return Path(get_hermes_home())
    except ImportError:
        pass

    env_home = os.environ.get("HERMES_HOME", "").strip()
    if env_home:
        return Path(os.path.expanduser(os.path.expandvars(env_home)))
    if sys.platform == "win32":
        local_appdata = os.environ.get("LOCALAPPDATA", "").strip()
        base = Path(local_appdata) if local_appdata else Path.home() / "AppData" / "Local"
        return base / "hermes"
    return Path.home() / ".hermes"


def _migrate_legacy_dir(canonical: Path) -> None:
    """Copy any claim-*.json files from legacy ``plugins-data/va-claims/`` into
    the canonical 1.0 ``plugin-data/va-claims/`` directory without overwriting
    newer files or deleting the legacy copies."""
    legacy = _hermes_home() / "plugins-data" / PLUGIN_STORAGE_NAME
    if not legacy.is_dir():
        return
    try:
        if legacy.resolve() == canonical.resolve():
            return
    except OSError:
        pass
    for src in sorted(legacy.glob("claim-*.json")):
        if not src.is_file():
            continue
        dst = canonical / src.name
        if not dst.exists():
            try:
                shutil.copy2(src, dst)
            except OSError:
                continue


def data_dir() -> Path:
    """Return (and create) the canonical plugin data directory, migrating any
    legacy ``plugins-data/va-claims`` files on first access."""
    try:
        from plugins.plugin_storage import plugin_data_dir

        d = Path(plugin_data_dir(PLUGIN_STORAGE_NAME))
    except ImportError:
        d = _hermes_home() / "plugin-data" / PLUGIN_STORAGE_NAME
        d.mkdir(parents=True, exist_ok=True)
    _migrate_legacy_dir(d)
    return d


def _root() -> Path:
    return data_dir()


def safe_icn(icn: str | None) -> str:
    safe = "".join(c for c in (icn or "default") if c.isalnum())
    return safe or "default"


def claim_file(icn: str | None) -> Path:
    return _root() / f"claim-{safe_icn(icn)}.json"


def load(icn: str | None) -> dict[str, Any]:
    p = claim_file(icn)
    if p.exists():
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            data = {}
    else:
        data = {}
    data.setdefault("icn", icn or "default")
    data.setdefault("intent_to_file", [])
    data.setdefault("snapshots", [])
    data.setdefault("notes", [])
    data.setdefault("benefits", {})
    data.setdefault("deadlines", [])
    return data


def save(icn: str | None, data: dict[str, Any]) -> str:
    p = claim_file(icn)
    tmp = p.with_name(f".{p.name}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    os.replace(tmp, p)
    return str(p)


def list_people() -> list[dict[str, Any]]:
    out = []
    for p in sorted(_root().glob("claim-*.json")):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        benefits = d.get("benefits", {})
        out.append(
            {
                "icn": d.get("icn", p.stem),
                "programs": sorted(benefits.keys()),
                "open_claims": sum(
                    1
                    for s in d.get("snapshots", [])
                    if (s.get("status") or "").upper() not in ("COMPLETE", "CANCELED", "ERRORED")
                ),
                "deadlines": len(d.get("deadlines", [])),
                "updated": max([s.get("taken_at", "") for s in d.get("snapshots", [])] or [""]),
            }
        )
    return out


def set_benefit(icn: str | None, program: str, fields: dict[str, Any]) -> dict[str, Any]:
    if program not in PROGRAMS:
        raise ValueError(f"Unknown program '{program}'. Valid: {', '.join(PROGRAMS)}")
    data = load(icn)
    entry = dict(data["benefits"].get(program, {}))
    data["benefits"][program] = entry
    entry.update({k: v for k, v in fields.items() if v is not None})
    entry["updated_at"] = datetime.now(timezone.utc).isoformat()
    data["benefits"][program] = entry
    return data


def add_deadline(icn: str | None, label: str, due: str, program: str = "disability", note: str = "") -> dict[str, Any]:
    data = load(icn)
    data["deadlines"] = [d for d in data["deadlines"] if d.get("label") != label]
    data["deadlines"].append(
        {"label": label, "due": due, "program": program, "note": note, "added": datetime.now(timezone.utc).isoformat()}
    )
    data["deadlines"].sort(key=lambda d: d.get("due") or "9999")
    return data


def summary(icn: str | None) -> dict[str, Any]:
    data = load(icn)
    snaps = data.get("snapshots", [])
    latest: dict[str, Any] = {}
    for s in snaps:
        latest[s["claim_id"]] = s
    open_claims = [
        s for s in latest.values() if (s.get("status") or "").upper() not in ("COMPLETE", "CANCELED", "ERRORED")
    ]
    today = datetime.now(timezone.utc).date()
    upcoming = []
    for d in data.get("deadlines", []):
        try:
            due = datetime.strptime(str(d.get("due"))[:10], "%Y-%m-%d").date()
            d = {**d, "days_left": (due - today).days}
        except Exception:
            continue
        upcoming.append(d)
    return {
        "icn": data.get("icn"),
        "programs": sorted(data.get("benefits", {}).keys()),
        "benefits": data.get("benefits", {}),
        "open_claims": open_claims,
        "closed_claims": [s for s in latest.values() if s not in open_claims],
        "intents": data.get("intent_to_file", []),
        "deadlines": upcoming,
        "file": str(claim_file(icn)),
    }
