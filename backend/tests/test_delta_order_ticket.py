from datetime import datetime, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.broker.delta.adapter import DeltaBrokerClient
from app.routers.market import get_broker, router


@pytest.fixture
def delta(monkeypatch):
    broker = DeltaBrokerClient("fake", "fake", base_url="https://cdn-ind.testnet.deltaex.org")
    writes = []
    def request(method, path, **kwargs):
        if path == "/v2/products/BTCUSD":
            return {"id": 12, "symbol": "BTCUSD", "tick_size": "0.125", "contract_value": "0.001",
                    "contract_unit_currency": "BTC", "quoting_asset": {"symbol": "USD"},
                    "settling_asset": {"symbol": "USD"}, "notional_type": "vanilla",
                    "state": "live", "trading_status": "operational"}
        if path == "/v2/tickers/BTCUSD":
            return {"symbol": "BTCUSD", "product_id": 12, "close": 50000,
                    "timestamp": int(datetime.now(timezone.utc).timestamp() * 1000000),
                    "quotes": {"best_bid": "49999.875", "best_ask": "50000.125"}}
        if method == "POST" and path == "/v2/orders":
            writes.append(kwargs["body"])
            return {"id": 42}
        raise AssertionError(path)
    monkeypatch.setattr(broker, "_request", request)
    return broker, writes


def test_order_ticket_uses_connected_delta_product_and_quote(delta):
    broker, writes = delta
    app = FastAPI()
    app.include_router(router, prefix="/api/market")
    app.dependency_overrides[get_broker] = lambda: broker
    response = TestClient(app).get("/api/market/crypto/order-ticket/BTCUSD")
    assert response.status_code == 200
    data = response.json()
    assert (data["tickSize"], data["contractValue"], data["quoteCurrency"]) == ("0.125", .001, "USD")
    assert (data["bid"], data["ask"], data["fresh"], data["tradable"]) == (49999.875, 50000.125, True, True)
    assert writes == []


def test_delta_validates_lots_and_exact_price_ticks_before_sending(delta):
    broker, writes = delta
    common = dict(exchange="DELTA", tradingsymbol="BTCUSD", transaction_type="BUY", product="NRML", order_type="LIMIT")
    with pytest.raises(ValueError, match="whole number"):
        broker.place_order(**common, quantity=2.5, price=50000.125)
    with pytest.raises(ValueError, match="multiples of 0.125"):
        broker.place_order(**common, quantity=2, price=50000.1)
    assert writes == []
    assert broker.place_order(**common, quantity=2, price=50000.125) == "42"
    assert writes[0]["size"] == 2
    assert writes[0]["limit_price"] == "50000.125"
