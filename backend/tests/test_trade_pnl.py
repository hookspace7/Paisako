"""P&L regression tests: in-memory DB, mocked public reads, no live writes."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import sqlite3

import pytest

from app.broker.delta.adapter import DeltaBrokerClient
from app.services import copy_pricing as pricing
from app.services import trade_ledger_service as ledger


@pytest.fixture
def db(monkeypatch):
    raw = sqlite3.connect(":memory:")
    raw.row_factory = lambda cursor, row: dict(zip([column[0] for column in cursor.description], row))
    raw.executescript("""
        CREATE TABLE copy_execution_events (
            id TEXT PRIMARY KEY, follower_user_id TEXT, follower_order_id TEXT,
            copy_symbol TEXT, transaction_type TEXT, execution_mode TEXT, status TEXT,
            requested_quantity REAL, filled_quantity REAL DEFAULT 0, remaining_quantity REAL,
            limit_price REAL, execution_price REAL, current_price REAL, contract_value REAL,
            realized_pnl REAL DEFAULT 0, unrealized_pnl REAL DEFAULT 0, fees REAL DEFAULT 0,
            total_pnl REAL DEFAULT 0, currency TEXT DEFAULT 'USD', broker_payload TEXT,
            price_source TEXT, last_synced_at TEXT, executed_at TEXT, closed_at TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP, signal_kind TEXT DEFAULT 'OPEN'
        );
        CREATE TABLE broker_position_records (
            id TEXT PRIMARY KEY, user_id TEXT, broker TEXT, exchange TEXT, symbol TEXT,
            product TEXT, side TEXT, quantity REAL, entry_price REAL, current_price REAL,
            realized_pnl REAL, unrealized_pnl REAL, fees REAL, total_pnl REAL,
            currency TEXT, status TEXT, last_synced_at TEXT, raw_payload TEXT, closed_at TEXT,
            UNIQUE(user_id, broker, exchange, symbol, product)
        );
        CREATE TABLE broker_trade_records (
            id TEXT PRIMARY KEY, user_id TEXT, broker TEXT, broker_trade_id TEXT,
            broker_order_id TEXT, copy_event_id TEXT, source TEXT, exchange TEXT,
            symbol TEXT, product TEXT, side TEXT, quantity REAL, execution_price REAL,
            fees REAL, currency TEXT, order_type TEXT, executed_at TEXT,
            last_synced_at TEXT, raw_payload TEXT, order_payload TEXT,
            UNIQUE(user_id, broker, broker_trade_id)
        );
    """)

    class Connection:
        def execute(self, sql, params=()):
            return raw.execute(sql.replace("::timestamptz", "").replace("FOR UPDATE", ""), params)

        def commit(self):
            raw.commit()

    conn = Connection()

    @contextmanager
    def database():
        yield conn

    monkeypatch.setattr(ledger, "get_db", database)
    yield conn
    raw.close()


def event(db, **overrides):
    values = dict(id="copy", follower_user_id="follower", copy_symbol="DELTA:BTCUSD",
                  transaction_type="BUY", execution_mode="PAPER", status="PAPER_EXECUTED",
                  requested_quantity=100, filled_quantity=100, remaining_quantity=100,
                  execution_price=60000, limit_price=59900, contract_value=0.001,
                  currency="USD", price_source="PAPER_SIMULATION")
    values.update(overrides)
    db.execute(f"INSERT INTO copy_execution_events ({','.join(values)}) VALUES ({','.join('?' for _ in values)})", tuple(values.values()))
    return values


def saved(db, event_id="copy"):
    return db.execute("SELECT * FROM copy_execution_events WHERE id = ?", (event_id,)).fetchone()


def mark(**kwargs):
    return ledger.persist_trade_ledger("follower", "delta", None, [], [],
                                      marks={"BTCUSD": 61000}, mark_source="DELTA_PUBLIC_MARK", **kwargs)


@pytest.mark.parametrize("side,expected", [("BUY", 100), ("SELL", -100)])
def test_contract_multiplier_and_actual_paper_execution_price(db, side, expected):
    event(db, transaction_type=side)
    assert mark() == {"BTCUSD"}
    row = saved(db)
    assert row["execution_price"] == 60000
    assert row["filled_quantity"] == 100
    assert row["unrealized_pnl"] == pytest.approx(expected)
    assert row["price_source"] == "DELTA_PUBLIC_MARK"


def test_remaining_quantity_preserves_realized_and_allocated_close_fees(db):
    event(db, execution_mode="LIVE", status="PARTIAL", remaining_quantity=40,
          realized_pnl=25, fees=3, follower_order_id="order")
    ledger.persist_trade_ledger("follower", "delta", None, [{
        "trade_id": "fill", "order_id": "order", "tradingsymbol": "BTCUSD",
        "quantity": 100, "average_price": 60000, "commission": 1,
    }], [], marks={"BTCUSD": 61000})
    row = saved(db)
    assert row["remaining_quantity"] == 40
    assert row["realized_pnl"] == 25
    assert row["fees"] == 3
    assert row["unrealized_pnl"] == 40
    assert row["total_pnl"] == 62


@pytest.mark.parametrize("fields", [
    {"closed_at": "2026-01-01T00:00:00+00:00", "remaining_quantity": 0},
    {"signal_kind": "REDUCE"},
    {"remaining_quantity": 0},
    {"contract_value": None},
    {"contract_value": 0},
    {"contract_value": float("inf")},
    {"execution_price": None},
    {"filled_quantity": 0, "remaining_quantity": None, "status": "SUBMITTED"},
])
def test_closed_reductions_or_unpriceable_records_are_not_rewritten(db, fields):
    event(db, total_pnl=55, realized_pnl=60, **fields)
    before = saved(db)
    assert mark() == set()
    assert saved(db) == before


def test_null_remaining_falls_back_to_filled_not_requested(db):
    event(db, remaining_quantity=None, filled_quantity=30)
    mark()
    assert saved(db)["unrealized_pnl"] == 30


def test_no_fresh_mark_does_not_relabel_position_snapshot_or_recompute(db):
    event(db, current_price=60500, unrealized_pnl=50, total_pnl=50,
          last_synced_at="2026-01-01T00:00:00+00:00", price_source="SAVED")
    before = saved(db)
    ledger.persist_trade_ledger("follower", "delta", [{
        "tradingsymbol": "BTCUSD", "quantity": 100, "last_price": 90000,
        "average_price": 60000, "pnl": 3000,
    }], [], [])
    assert saved(db) == before


def test_fresh_mark_is_not_overwritten_by_position_price(db):
    event(db)
    ledger.persist_trade_ledger("follower", "delta", [{
        "tradingsymbol": "BTCUSD", "quantity": 100, "last_price": 90000,
    }], [], [], marks={"BTCUSD": 61000})
    assert saved(db)["current_price"] == 61000


def test_stale_observation_does_not_advance_provenance(db):
    event(db)
    before = saved(db)
    mark(mark_observed_at={"BTCUSD": datetime.now(timezone.utc) - timedelta(minutes=2)})
    assert saved(db) == before


def test_fill_vwap_fees_and_no_duplicate_aliases(db):
    event(db, execution_mode="LIVE", status="SUBMITTED", follower_order_id="order",
          filled_quantity=0, remaining_quantity=None, execution_price=None)
    fills = [dict(trade_id="one", order_id="order", tradingsymbol="BTCUSD",
                  quantity=20, average_price=60000, commission=2, fee=2, fees=2),
             dict(trade_id="two", order_id="order", tradingsymbol="BTCUSD",
                  quantity=30, average_price=60100, commission=-1, commission_amount=-1)]
    ledger.persist_trade_ledger("follower", "delta", None, fills, [], marks={"BTCUSD": 61000})
    row = saved(db)
    assert row["filled_quantity"] == 50
    assert row["execution_price"] == 60060
    assert row["fees"] == 1
    assert row["unrealized_pnl"] == 47
    assert row["total_pnl"] == 46
    ledger.persist_trade_ledger("follower", "delta", None, fills, [], marks={"BTCUSD": 61000})
    assert saved(db)["total_pnl"] == 46


@pytest.mark.parametrize("payload,expected", [
    ({"paid_commission": 2, "commission": 2, "fee": 2, "fees": 2}, 2),
    ({"paid_commission": 0, "commission": 3}, 0),
    ({"commission": -2, "fees": -2}, -2),
    ({"commission": "NaN", "fee": 3}, 3),
    ({"commission": None, "commission_amount": "1.5"}, 1.5),
])
def test_paid_fee_alias_selection(payload, expected):
    assert ledger._fee(payload) == expected


def product(**overrides):
    return {"id": 27, "symbol": "BTCUSD", "contract_value": "0.001", "tick_size": "0.5",
            "notional_type": "vanilla", "contract_type": "perpetual_futures", "state": "live",
            "trading_status": "operational", "settling_asset": {"symbol": "USD"},
            "quoting_asset": {"symbol": "USD"}, **overrides}


@pytest.fixture
def public_api(monkeypatch):
    state = {"product": product(), "ticker": {"symbol": "BTCUSD", "product_id": 27,
             "mark_price": "61000", "close": 123, "spot_price": 456,
             "timestamp": datetime.now(timezone.utc).timestamp()}, "calls": []}

    def request(client, method, path, *, auth=True, **kwargs):
        assert method == "GET" and auth is False
        state["calls"].append((client.base_url, path))
        return state["product"] if path.startswith("/v2/products/") else state["ticker"]

    monkeypatch.setattr(DeltaBrokerClient, "_request", request)
    return state


def test_prepare_quote_fetches_metadata_and_fresh_mark_in_credential_environment(public_api):
    quote = pricing.prepare_copy_quote("DELTA:BTCUSD", {"base_url": "https://testnet.example"})
    assert quote["price"] == 61000
    assert quote["contract_value"] == 0.001
    assert quote["currency"] == "USD"
    assert quote["tick_size"] == 0.5
    assert quote["price_source"] == "DELTA_PUBLIC_MARK"
    assert public_api["calls"] == [("https://testnet.example", "/v2/products/BTCUSD"),
                                   ("https://testnet.example", "/v2/tickers/BTCUSD")]
    public_api["ticker"]["mark_price"] = "62000"
    assert pricing.prepare_copy_quote("BTCUSD")["price"] == 62000
    assert len(public_api["calls"]) == 4


@pytest.mark.parametrize("overrides", [
    {"contract_value": None}, {"contract_value": "NaN"}, {"contract_value": "0"},
    {"notional_type": "inverse"}, {"notional_type": None}, {"contract_type": "spot"},
    {"settling_asset": {}}, {"settling_asset": {"symbol": "BTC"}}, {"tick_size": 0},
    {"state": "expired"}, {"symbol": "ETHUSD"},
])
def test_unsupported_metadata_fails_conservatively(public_api, overrides):
    public_api["product"].update(overrides)
    with pytest.raises(pricing.CopyPricingError):
        pricing.prepare_copy_quote("BTCUSD")


@pytest.mark.parametrize("overrides", [
    {"mark_price": None}, {"mark_price": "NaN"}, {"mark_price": -1},
    {"timestamp": 1}, {"timestamp": "bad"}, {"symbol": "ETHUSD"}, {"product_id": 28},
])
def test_bad_tickers_never_fall_back_to_close_or_spot(public_api, overrides):
    public_api["ticker"].update(overrides)
    with pytest.raises(pricing.CopyPricingError):
        pricing.prepare_copy_quote("BTCUSD")


def test_missing_ticker_timestamp_uses_fresh_http_observation(public_api):
    public_api["ticker"].pop("timestamp")
    assert pricing.prepare_copy_quote("BTCUSD")["observed_at"].tzinfo is not None


def test_refresh_backfills_validated_metadata_and_reports_actual_updates(db, public_api):
    event(db, contract_value=None)
    result = ledger.refresh_copy_marks("follower")
    assert result["status"] == "LIVE"
    assert result["symbolsUpdated"] == 1
    assert saved(db)["contract_value"] == 0.001
    assert saved(db)["total_pnl"] == 100


def test_refresh_failure_preserves_records_and_reports_stale(db, public_api):
    event(db)
    public_api["product"]["notional_type"] = "inverse"
    before = saved(db)
    result = ledger.refresh_copy_marks("follower")
    assert result["status"] == "STALE"
    assert result["symbolsUpdated"] == 0
    assert saved(db) == before


def test_refresh_does_not_claim_live_when_nothing_can_be_priced(db, public_api):
    event(db, execution_price=None)
    assert ledger.refresh_copy_marks("follower")["status"] == "STALE"


def test_broker_closed_records_keep_realized_values(db):
    position = dict(tradingsymbol="BTCUSD", quantity=100, average_price=60000,
                    realized_pnl=14, unrealized_pnl=6, pnl=20)
    ledger.persist_trade_ledger("follower", "delta", [position], [], [])
    ledger.persist_trade_ledger("follower", "delta", [], [], [])
    row = db.execute("SELECT * FROM broker_position_records").fetchone()
    assert row["status"] == "CLOSED"
    assert row["realized_pnl"] == 14
    assert row["total_pnl"] == 20
    ledger.persist_trade_ledger("follower", "delta", None, [], [])
    assert db.execute("SELECT * FROM broker_position_records").fetchone() == row
