"""Persistent trade-idea history for AI learning.

Stores backtested trade ideas per symbol so the AI can review past
wins/losses and avoid repeating the same mistakes.  Uses a simple
JSON file under ``data/trade_history.json`` — no external DB required.
"""
import json
import os
import threading
from datetime import datetime
from pathlib import Path
from typing import Optional

_LOCK = threading.Lock()
_DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"
_HISTORY_FILE = _DATA_DIR / "trade_history.json"
_MAX_PER_SYMBOL = 30  # keep last N sessions per symbol


def _ensure_dir():
    _DATA_DIR.mkdir(parents=True, exist_ok=True)


def _load() -> dict:
    if _HISTORY_FILE.exists():
        try:
            return json.loads(_HISTORY_FILE.read_text())
        except (json.JSONDecodeError, OSError):
            return {}
    return {}


def _save(data: dict):
    _ensure_dir()
    _HISTORY_FILE.write_text(json.dumps(data, indent=2, default=str))


def save_session(symbol: str, date: str, ideas: list[dict], summary: str = ""):
    """Persist a backtest session so the AI can learn from it later."""
    with _LOCK:
        store = _load()
        bucket = store.setdefault(symbol, [])

        entry = {
            "date": date,
            "saved_at": datetime.now().isoformat(),
            "summary": summary,
            "ideas": [],
        }
        for idea in ideas:
            bt = idea.get("backtest") or {}
            entry["ideas"].append({
                "direction": idea.get("direction"),
                "strike_selection": idea.get("strike_selection"),
                "entry_level": bt.get("entry_level") or (
                    ((idea.get("entry_price_range") or {}).get("min", 0) +
                     (idea.get("entry_price_range") or {}).get("max", 0)) / 2
                ),
                "sl": bt.get("sl_level") or idea.get("stop_loss_index_level"),
                "target": bt.get("target_level") or idea.get("target_index_level"),
                "target_1": idea.get("target_1_level"),
                "outcome": bt.get("outcome", "unknown"),
                "points": bt.get("points_gained"),
                "exit_time": bt.get("exit_time"),
                "confidence": idea.get("confidence"),
                "indicators": [
                    ind.get("name") for ind in (idea.get("indicators_used") or [])
                ],
            })

        # de-dup by date
        bucket = [e for e in bucket if e["date"] != date]
        bucket.append(entry)
        bucket.sort(key=lambda e: e["date"], reverse=True)
        store[symbol] = bucket[:_MAX_PER_SYMBOL]
        _save(store)


def get_recent(symbol: str, limit: int = 10) -> list[dict]:
    """Return the most recent backtest sessions for a symbol."""
    with _LOCK:
        store = _load()
        return store.get(symbol, [])[:limit]


def format_learning_context(symbol: str, limit: int = 5) -> Optional[str]:
    """Build a human-readable summary of past wins & losses for the AI prompt."""
    sessions = get_recent(symbol, limit)
    if not sessions:
        return None

    lines: list[str] = []
    wins = 0
    losses = 0
    total_pts = 0.0
    common_loss_indicators: dict[str, int] = {}

    for sess in sessions:
        date = sess["date"]
        for idea in sess.get("ideas", []):
            outcome = idea.get("outcome", "unknown")
            pts = idea.get("points") or 0
            total_pts += pts
            direction = idea.get("direction", "?")
            entry = idea.get("entry_level", "?")
            sl = idea.get("sl", "?")
            target = idea.get("target", "?")

            if outcome == "target_hit":
                wins += 1
                lines.append(
                    f"  WIN {date}: {direction} entry={entry} target={target} -> +{pts}pts"
                )
            elif outcome == "sl_hit":
                losses += 1
                lines.append(
                    f"  LOSS {date}: {direction} entry={entry} sl={sl} -> {pts}pts"
                )
                for ind_name in idea.get("indicators", []):
                    common_loss_indicators[ind_name] = common_loss_indicators.get(ind_name, 0) + 1
            else:
                lines.append(
                    f"  OPEN {date}: {direction} entry={entry} -> {pts}pts (closed at day-end)"
                )

    header = f"Past {len(sessions)} sessions: {wins}W / {losses}L, net {round(total_pts, 1)}pts"
    detail = "\n".join(lines[:15])
    mistakes = ""
    if common_loss_indicators:
        top_bad = sorted(common_loss_indicators.items(), key=lambda x: -x[1])[:3]
        mistakes = "\nIndicators that appeared most in losing trades: " + ", ".join(
            f"{name}({count}L)" for name, count in top_bad
        )
    return f"{header}\n{detail}{mistakes}"
