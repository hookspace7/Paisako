"""WebSocket for real-time price streaming."""
import asyncio
import json
from http.cookies import SimpleCookie
from typing import Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.auth.session import get_session_serializer
from app.broker import create_broker_client
from app.config import settings
from app.services.instrument_service import _normalize_symbol, get_instrument_info, get_instrument_token, normalize_symbol_for_broker
from app.services.signal_service import check_and_execute
from app.services.strategy_ws import schedule_strategy_evaluation, automatic_execution_allowed
from app.services.adaptive_engine import generate_adaptive_signals
from app.services.risk_engine import get_or_create_state
from app.services.smc_alert_service import scan_smc_alerts
from datetime import datetime, timedelta

router = APIRouter()


def _get_access_token_from_ws(websocket: WebSocket) -> Optional[str]:
    """Extract and validate access_token from WebSocket cookie."""
    cookie_header = next(
        (v.decode() if isinstance(v, bytes) else v for k, v in websocket.scope.get("headers", []) if (k == b"cookie" if isinstance(k, bytes) else k == "cookie")),
        "",
    )
    if not cookie_header:
        return None


def _session_payload_from_ws(websocket: WebSocket) -> Optional[dict]:
    cookie_header = next(
        (v.decode() if isinstance(v, bytes) else v for k, v in websocket.scope.get("headers", []) if (k == b"cookie" if isinstance(k, bytes) else k == "cookie")),
        "",
    )
    if not cookie_header:
        return None
    cookies = SimpleCookie(cookie_header)
    signed = cookies.get(settings.SESSION_COOKIE_NAME)
    if not signed:
        return None
    serializer = get_session_serializer()
    try:
        payload = serializer.loads(signed.value, max_age=settings.SESSION_MAX_AGE)
    except Exception:
        return None
    if isinstance(payload, str):
        return {"broker": "kite", "access_token": payload}
    if not isinstance(payload, dict):
        return None
    if payload.get("broker") == "delta":
        from app.auth.session import get_session_payload
        from starlette.requests import Request
        scope = dict(websocket.scope)
        scope["type"] = "http"
        return get_session_payload(Request(scope))
    return payload
    cookies = SimpleCookie(cookie_header)
    signed = cookies.get(settings.SESSION_COOKIE_NAME)
    if not signed:
        return None
    serializer = get_session_serializer()
    try:
        return serializer.loads(signed.value, max_age=settings.SESSION_MAX_AGE)
    except Exception:
        return None


async def adaptive_scan_loop(
    websocket: WebSocket,
    broker,
    access_token: str,
    symbol: str,
    interval: float = 30.0,
):
    """Periodically run adaptive engine and push market state + signals to client."""
    normalized = normalize_symbol_for_broker(broker, symbol)
    token = get_instrument_token(broker, normalized)
    if not token:
        return

    last_signal_hash: Optional[str] = None

    while True:
        try:
            now = datetime.now()
            intraday_from = now.replace(hour=9, minute=15, second=0, microsecond=0)
            intra_candles = []
            try:
                intra_candles = broker.historical_data(token, intraday_from, now, "5minute")
            except Exception:
                pass

            if len(intra_candles) >= 5:
                risk_state = get_or_create_state(access_token)
                result = generate_adaptive_signals(
                    candles=intra_candles,
                    kill_switch_active=risk_state.kill_switch,
                    consecutive_losses=risk_state.consecutive_losses,
                    daily_pnl=risk_state.realized_pnl_today,
                    live_mode=True,
                )

                # Add valid_until (60 min), status, sort active first / latest first
                for sig in result.get("signals", []):
                    tstr = sig.get("time", "")
                    try:
                        tstr_clean = tstr.replace("+05:30", "").replace("Z", "")[:19] if tstr else ""
                        if tstr_clean:
                            sig_dt = datetime.fromisoformat(tstr_clean)
                            valid_until_dt = sig_dt + timedelta(minutes=60)
                            sig["valid_until"] = valid_until_dt.isoformat()
                            sig["status"] = "active" if now < valid_until_dt else "expired"
                        else:
                            sig["valid_until"] = None
                            sig["status"] = "active"
                    except Exception:
                        sig["valid_until"] = None
                        sig["status"] = "active"

                def _ws_sort_key(s):
                    exp = (s.get("status") or "expired") == "expired"
                    t = s.get("time", "")
                    try:
                        ts = datetime.fromisoformat(t.replace("+05:30", "").replace("Z", "")[:19]).timestamp()
                        return (1 if exp else 0, -ts)
                    except Exception:
                        return (1 if exp else 0, 0)
                result["signals"].sort(key=_ws_sort_key)

                sig_hash = json.dumps(
                    [(s.get("type"), s.get("entry"), s.get("strategy_used")) for s in result.get("signals", [])],
                    sort_keys=True,
                )
                if sig_hash != last_signal_hash:
                    last_signal_hash = sig_hash
                    await websocket.send_json({
                        "type": "adaptive_update",
                        "symbol": normalized,
                        "market_state": result["market_state"],
                        "selected_strategies": result["selected_strategies"],
                        "signals": result["signals"],
                        "kill_switch": result["kill_switch"],
                        "time": now.isoformat(),
                    })
                else:
                    await websocket.send_json({
                        "type": "adaptive_heartbeat",
                        "symbol": normalized,
                        "market_state": result["market_state"]["state"],
                        "time": now.isoformat(),
                    })
        except Exception as e:
            await websocket.send_json({"type": "adaptive_error", "message": str(e)})
        await asyncio.sleep(interval)


async def smc_scan_loop(
    websocket: WebSocket,
    broker,
    access_token: str,
    symbol: str,
    interval: str = "5minute",
    poll_seconds: float = 30.0,
):
    """Poll intraday candles and push alerts when a new FVG or BOS forms."""
    while True:
        try:
            alerts = scan_smc_alerts(access_token, broker, symbol, interval=interval, bars_back=2)
            for alert in alerts:
                await websocket.send_json(alert)
            if not alerts:
                await websocket.send_json({
                    "type": "smc_heartbeat",
                    "symbol": normalize_symbol_for_broker(broker, symbol),
                    "interval": interval,
                    "time": datetime.utcnow().isoformat() + "Z",
                })
        except Exception as exc:
            await websocket.send_json({"type": "smc_error", "message": str(exc)})
        await asyncio.sleep(poll_seconds)


async def price_polling_loop(websocket: WebSocket, broker, access_token: str, symbols: list[str], interval: float = 2.0):
    """Poll LTP from broker, push to client, and check algo signals."""
    if not symbols:
        return
    normalized = [normalize_symbol_for_broker(broker, s) for s in symbols]
    while True:
        try:
            data = broker.ltp(normalized)
            payload = {k: {"last_price": v.get("last_price"), "instrument_token": v.get("instrument_token")} for k, v in data.items()}
            await websocket.send_json({"type": "ltp", "data": payload})
            for k, v in data.items():
                price = v.get("last_price")
                if price is not None:
                    try:
                        events = check_and_execute(access_token, broker, k, float(price)) if automatic_execution_allowed(websocket, access_token) else []
                        for ev in events:
                            await websocket.send_json(ev)
                    except (TypeError, ValueError):
                        continue
                    try:
                        asyncio.create_task(
                            schedule_strategy_evaluation(websocket, access_token, broker, k, float(price))
                        )
                    except Exception:
                        pass
        except Exception as e:
            await websocket.send_json({"type": "error", "message": str(e)})
        await asyncio.sleep(interval)


@router.websocket("/ws/prices")
async def websocket_prices(websocket: WebSocket):
    """
    WebSocket endpoint for real-time price updates.
    Client sends: {"action": "subscribe", "symbols": ["RELIANCE", "INFY"]}
    Server responds with LTP updates every ~2 seconds.
    """
    await websocket.accept()
    payload = _session_payload_from_ws(websocket)
    if not payload:
        await websocket.send_json({"type": "error", "message": "Not authenticated. Please log in first."})
        await websocket.close()
        return
    broker_name = payload.get("broker", "kite")
    access_token = payload.get("access_token") or (f"delta:{payload.get('api_key')}" if broker_name == "delta" else None)
    if not access_token:
        await websocket.send_json({"type": "error", "message": "Not authenticated. Please log in first."})
        await websocket.close()
        return
    try:
        broker = create_broker_client(access_token, broker=broker_name, credentials=payload)
    except Exception as e:
        await websocket.send_json({"type": "error", "message": str(e)})
        await websocket.close()
        return
    symbols: list[str] = []
    poll_task: Optional[asyncio.Task] = None
    adaptive_task: Optional[asyncio.Task] = None
    smc_task: Optional[asyncio.Task] = None
    try:
        await websocket.send_json({"type": "connected", "message": "Send {\"action\": \"subscribe\", \"symbols\": [\"RELIANCE\", \"INFY\"]}"})
        while True:
            try:
                raw = await websocket.receive_text()
                msg = json.loads(raw)
                action = msg.get("action")
                if action == "subscribe":
                    symbols = msg.get("symbols", [])
                    if isinstance(symbols, str):
                        symbols = [s.strip() for s in symbols.split(",")]
                    if poll_task and not poll_task.done():
                        poll_task.cancel()
                        try:
                            await poll_task
                        except asyncio.CancelledError:
                            pass
                    if symbols:
                        poll_task = asyncio.create_task(price_polling_loop(websocket, broker, access_token, symbols))
                        await websocket.send_json({"type": "subscribed", "symbols": symbols})
                elif action == "unsubscribe":
                    if poll_task and not poll_task.done():
                        poll_task.cancel()
                        try:
                            await poll_task
                        except asyncio.CancelledError:
                            pass
                    poll_task = None
                    symbols = []
                    await websocket.send_json({"type": "unsubscribed"})
                elif action == "adaptive_subscribe":
                    adaptive_symbol = msg.get("symbol", "")
                    adaptive_interval = msg.get("interval", 30)
                    if adaptive_task and not adaptive_task.done():
                        adaptive_task.cancel()
                        try:
                            await adaptive_task
                        except asyncio.CancelledError:
                            pass
                    if adaptive_symbol:
                        adaptive_task = asyncio.create_task(
                            adaptive_scan_loop(websocket, broker, access_token, adaptive_symbol, adaptive_interval)
                        )
                        await websocket.send_json({"type": "adaptive_subscribed", "symbol": adaptive_symbol})
                elif action == "adaptive_unsubscribe":
                    if adaptive_task and not adaptive_task.done():
                        adaptive_task.cancel()
                        try:
                            await adaptive_task
                        except asyncio.CancelledError:
                            pass
                    adaptive_task = None
                    await websocket.send_json({"type": "adaptive_unsubscribed"})
                elif action == "smc_subscribe":
                    smc_symbol = msg.get("symbol", "")
                    smc_interval = msg.get("interval", "5minute")
                    smc_poll = float(msg.get("poll_seconds", 30))
                    if smc_task and not smc_task.done():
                        smc_task.cancel()
                        try:
                            await smc_task
                        except asyncio.CancelledError:
                            pass
                    if smc_symbol:
                        smc_task = asyncio.create_task(
                            smc_scan_loop(websocket, broker, access_token, smc_symbol, smc_interval, smc_poll)
                        )
                        await websocket.send_json({
                            "type": "smc_subscribed",
                            "symbol": smc_symbol,
                            "interval": smc_interval,
                        })
                elif action == "smc_unsubscribe":
                    if smc_task and not smc_task.done():
                        smc_task.cancel()
                        try:
                            await smc_task
                        except asyncio.CancelledError:
                            pass
                    smc_task = None
                    await websocket.send_json({"type": "smc_unsubscribed"})
            except json.JSONDecodeError:
                await websocket.send_json({"type": "error", "message": "Invalid JSON"})
            except WebSocketDisconnect:
                break
    finally:
        for task in (poll_task, adaptive_task, smc_task):
            if task and not task.done():
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
