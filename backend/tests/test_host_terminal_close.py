from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import orders


@pytest.fixture
def client_and_broker():
    app = FastAPI()
    app.include_router(orders.router, prefix="/api/orders")
    broker = Mock(broker_name="delta", VARIETY_REGULAR="regular", VALIDITY_IOC="IOC")
    broker.positions.return_value = {"net": [{"tradingsymbol": "XAUTUSD", "quantity": 3}]}
    broker.place_order.return_value = "close-order"
    app.dependency_overrides[orders.get_broker] = lambda: broker
    app.dependency_overrides[orders.get_access_token] = lambda: "fake-token"
    return TestClient(app), broker


def test_close_submits_reduce_only_against_the_current_position(client_and_broker):
    client, broker = client_and_broker
    response = client.post("/api/orders/close", json={
        "symbol": "DELTA:XAUTUSD", "transaction_type": "SELL", "quantity": 3,
    })
    assert response.status_code == 200
    assert response.json()["order_id"] == "close-order"
    sent = broker.place_order.call_args.kwargs
    assert sent["tradingsymbol"] == "XAUTUSD"
    assert sent["transaction_type"] == "SELL"
    assert sent["quantity"] == 3
    assert sent["reduce_only"] is True


@pytest.mark.parametrize("side,quantity", [("BUY", 1), ("SELL", 4), ("SELL", 1.5)])
def test_close_blocks_wrong_side_oversize_or_fractional_contracts(client_and_broker, side, quantity):
    client, broker = client_and_broker
    response = client.post("/api/orders/close", json={
        "symbol": "DELTA:XAUTUSD", "transaction_type": side, "quantity": quantity,
    })
    assert response.status_code == 403
    broker.place_order.assert_not_called()
