"""Auto-execution path for strategy signals (FULL_AUTO mode only)."""
from __future__ import annotations

from typing import Any, Dict, Optional

from app.broker import BrokerClient
from app.services.order_flow import place_order_with_risk
from app.services.strategy_engine import ExecutionMode, get_runtime_config


def maybe_auto_execute(
    access_token: str,
    broker: BrokerClient,
    signal: Dict[str, Any],
    *,
    trade_symbol: Optional[str] = None,
    quantity: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """
    If user runtime is FULL_AUTO, place a market order. Index names like NIFTY must be passed as `trade_symbol`
    (a broker-executable key e.g. NSE:RELIANCE); otherwise skipped.
    """
    cfg = get_runtime_config(access_token)
    if cfg.get("execution_mode") != ExecutionMode.FULL_AUTO.value:
        return None

    cfg_trade = (cfg.get("trade_symbol") or "").strip()
    sym = (cfg_trade or trade_symbol or signal.get("symbol") or "").strip()
    qty = int(quantity or cfg.get("auto_trade_quantity") or 1)
    if qty < 1:
        return None

    side = signal.get("signal", "CALL").upper()
    txn = "BUY" if side in ("CALL", "BUY") else "SELL"

    try:
        oid, meta = place_order_with_risk(
            broker,
            access_token,
            symbol=sym.strip(),
            transaction_type=txn,
            quantity=qty,
            product=str(cfg.get("auto_product") or "MIS"),
            order_type="MARKET",
            tag="strat_auto",
        )
        return {"executed": True, "order_id": oid, "meta": meta, "signal": signal}
    except ValueError as e:
        return {"executed": False, "error": str(e), "signal": signal}
    except Exception as e:
        return {"executed": False, "error": str(e), "signal": signal}
