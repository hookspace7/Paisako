"""
Schema migrations — ordered dict of version -> SQL.

Each migration runs inside executescript (multiple statements OK).
Migrations are idempotent; the _migrations table tracks which have run.
"""
from __future__ import annotations

MIGRATIONS: dict[int, str] = {
    1: """
    -- ============================================================
    -- V1: Instrument master (symbology)
    -- ============================================================
    CREATE TABLE IF NOT EXISTS instruments (
        instrument_token  INTEGER NOT NULL,
        exchange          TEXT    NOT NULL,
        tradingsymbol     TEXT    NOT NULL,
        name              TEXT,
        isin              TEXT,
        instrument_type   TEXT,           -- EQ, FUT, CE, PE, INDEX …
        segment           TEXT,
        tick_size          REAL,
        lot_size           INTEGER DEFAULT 1,
        strike             REAL,
        expiry             TEXT,           -- ISO date yyyy-mm-dd
        underlying         TEXT,           -- underlying tradingsymbol for derivatives
        exchange_token     INTEGER,
        last_refreshed     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

        PRIMARY KEY (exchange, tradingsymbol)
    );
    CREATE INDEX IF NOT EXISTS idx_inst_token ON instruments(instrument_token);
    CREATE INDEX IF NOT EXISTS idx_inst_underlying ON instruments(underlying);
    CREATE INDEX IF NOT EXISTS idx_inst_expiry ON instruments(expiry);
    CREATE INDEX IF NOT EXISTS idx_inst_type ON instruments(instrument_type);

    -- ============================================================
    -- V1: Historical OHLCV candles
    -- ============================================================
    CREATE TABLE IF NOT EXISTS candles (
        instrument_token  INTEGER NOT NULL,
        interval          TEXT    NOT NULL,  -- day, 60minute, 15minute …
        ts                TEXT    NOT NULL,  -- ISO datetime of bar open
        open              REAL    NOT NULL,
        high              REAL    NOT NULL,
        low               REAL    NOT NULL,
        close             REAL    NOT NULL,
        volume            INTEGER NOT NULL DEFAULT 0,
        oi                INTEGER,          -- open interest (F&O)

        PRIMARY KEY (instrument_token, interval, ts)
    );
    CREATE INDEX IF NOT EXISTS idx_candles_lookup
        ON candles(instrument_token, interval, ts);

    -- ============================================================
    -- V1: F&O contract specifications
    -- ============================================================
    CREATE TABLE IF NOT EXISTS fno_contract_specs (
        underlying        TEXT    NOT NULL,  -- e.g. NIFTY, BANKNIFTY, RELIANCE
        segment           TEXT    NOT NULL,  -- NFO-FUT, NFO-OPT, BFO-FUT …
        lot_size           INTEGER NOT NULL,
        tick_size          REAL    NOT NULL DEFAULT 0.05,
        strike_interval    REAL,             -- gap between strikes
        expiry_type        TEXT    NOT NULL DEFAULT 'monthly',  -- monthly, weekly
        expiry_weekday     INTEGER DEFAULT 3, -- 0=Mon … 6=Sun; 3=Thu for NSE
        effective_from     TEXT    NOT NULL,  -- ISO date
        effective_to       TEXT,              -- NULL = current
        margin_pct         REAL,              -- indicative span margin %
        freeze_qty         INTEGER,           -- exchange freeze quantity

        PRIMARY KEY (underlying, segment, effective_from)
    );

    -- ============================================================
    -- V1: Expiry calendar (pre-computed or fetched)
    -- ============================================================
    CREATE TABLE IF NOT EXISTS expiry_calendar (
        underlying        TEXT NOT NULL,
        expiry_date       TEXT NOT NULL,     -- ISO date
        expiry_type       TEXT NOT NULL DEFAULT 'monthly',  -- monthly, weekly
        is_current        INTEGER NOT NULL DEFAULT 0,

        PRIMARY KEY (underlying, expiry_date)
    );
    CREATE INDEX IF NOT EXISTS idx_expiry_cal_date
        ON expiry_calendar(expiry_date);

    -- ============================================================
    -- V1: Corporate actions (dividends, splits, bonuses)
    -- ============================================================
    CREATE TABLE IF NOT EXISTS corporate_actions (
        id                SERIAL PRIMARY KEY,
        isin              TEXT,
        tradingsymbol     TEXT NOT NULL,
        exchange          TEXT NOT NULL DEFAULT 'NSE',
        action_type       TEXT NOT NULL,     -- SPLIT, BONUS, DIVIDEND, RIGHTS
        ex_date           TEXT NOT NULL,     -- ISO date
        ratio_from        REAL,              -- e.g. 1 (old)
        ratio_to          REAL,              -- e.g. 2 (new) => 1:2 split
        value             REAL,              -- dividend amount per share
        notes             TEXT,
        created_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_ca_symbol
        ON corporate_actions(tradingsymbol, ex_date);

    -- ============================================================
    -- V1: Data fetch log (tracks what ranges are stored)
    -- ============================================================
    CREATE TABLE IF NOT EXISTS data_fetch_log (
        instrument_token  INTEGER NOT NULL,
        interval          TEXT    NOT NULL,
        from_ts           TEXT    NOT NULL,
        to_ts             TEXT    NOT NULL,
        row_count         INTEGER NOT NULL DEFAULT 0,
        fetched_at        TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP,

        PRIMARY KEY (instrument_token, interval, from_ts)
    );
    """,
    2: """
    -- ============================================================
    -- V2: Verified trader discovery foundation
    -- ============================================================
    CREATE TABLE IF NOT EXISTS app_users (
        id                TEXT PRIMARY KEY,
        email             TEXT UNIQUE,
        mobile_number     TEXT UNIQUE,
        password_hash      TEXT,
        interest           TEXT NOT NULL DEFAULT 'FOLLOW_TRADERS',
        created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
        user_id            TEXT PRIMARY KEY,
        full_name          TEXT NOT NULL,
        username           TEXT NOT NULL UNIQUE,
        display_name       TEXT NOT NULL,
        profile_photo_url  TEXT,
        country            TEXT,
        timezone           TEXT,
        created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES app_users(id)
    );

    CREATE TABLE IF NOT EXISTS brokers (
        id                 TEXT PRIMARY KEY,
        code               TEXT NOT NULL UNIQUE,
        display_name       TEXT NOT NULL,
        status             TEXT NOT NULL DEFAULT 'AVAILABLE',
        created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS host_profiles (
        id                 TEXT PRIMARY KEY,
        user_id            TEXT NOT NULL UNIQUE,
        username           TEXT NOT NULL UNIQUE,
        display_name       TEXT NOT NULL,
        profile_photo_url  TEXT,
        bio                TEXT,
        trading_experience TEXT,
        trading_style      TEXT NOT NULL,
        markets_traded     TEXT NOT NULL,
        risk_level         TEXT NOT NULL,
        broker_verified    INTEGER NOT NULL DEFAULT 0,
        track_record_start TEXT,
        host_status        TEXT NOT NULL DEFAULT 'DRAFT',
        verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
        followers          INTEGER NOT NULL DEFAULT 0,
        created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES app_users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_host_profiles_score_lookup
        ON host_profiles(host_status, verification_status, risk_level);

    CREATE TABLE IF NOT EXISTS host_performance_snapshots (
        id                 TEXT PRIMARY KEY,
        host_profile_id    TEXT NOT NULL,
        source             TEXT NOT NULL,
        return_7d          REAL NOT NULL DEFAULT 0,
        return_30d         REAL NOT NULL DEFAULT 0,
        return_90d         REAL NOT NULL DEFAULT 0,
        return_6m          REAL NOT NULL DEFAULT 0,
        return_1y          REAL NOT NULL DEFAULT 0,
        return_all_time    REAL NOT NULL DEFAULT 0,
        total_trades       INTEGER NOT NULL DEFAULT 0,
        winning_trades     INTEGER NOT NULL DEFAULT 0,
        losing_trades      INTEGER NOT NULL DEFAULT 0,
        win_rate           REAL NOT NULL DEFAULT 0,
        average_winner     REAL NOT NULL DEFAULT 0,
        average_loser      REAL NOT NULL DEFAULT 0,
        profit_factor      REAL NOT NULL DEFAULT 0,
        max_drawdown       REAL NOT NULL DEFAULT 0,
        current_drawdown   REAL NOT NULL DEFAULT 0,
        average_duration   TEXT,
        average_risk       REAL NOT NULL DEFAULT 0,
        best_trade         REAL NOT NULL DEFAULT 0,
        worst_trade        REAL NOT NULL DEFAULT 0,
        total_realized_pnl REAL NOT NULL DEFAULT 0,
        risk_adjusted_return REAL NOT NULL DEFAULT 0,
        consistency_score  REAL NOT NULL DEFAULT 0,
        track_record_length TEXT,
        calculated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (host_profile_id) REFERENCES host_profiles(id)
    );
    CREATE INDEX IF NOT EXISTS idx_perf_host_calculated
        ON host_performance_snapshots(host_profile_id, calculated_at);

    CREATE TABLE IF NOT EXISTS trader_score_snapshots (
        id                 TEXT PRIMARY KEY,
        host_profile_id    TEXT NOT NULL,
        score              REAL NOT NULL,
        risk_adjusted_component REAL NOT NULL,
        drawdown_component REAL NOT NULL,
        consistency_component REAL NOT NULL,
        profit_factor_component REAL NOT NULL,
        track_record_component REAL NOT NULL,
        trade_frequency_component REAL NOT NULL,
        copyability_component REAL NOT NULL,
        risk_discipline_component REAL NOT NULL,
        algorithm_version  TEXT NOT NULL DEFAULT 'v1',
        calculated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (host_profile_id) REFERENCES host_profiles(id)
    );
    CREATE INDEX IF NOT EXISTS idx_score_host_calculated
        ON trader_score_snapshots(host_profile_id, calculated_at);

    CREATE TABLE IF NOT EXISTS follow_relationships (
        id                 TEXT PRIMARY KEY,
        follower_user_id   TEXT NOT NULL,
        host_user_id       TEXT NOT NULL,
        status             TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (follower_user_id, host_user_id),
        FOREIGN KEY (follower_user_id) REFERENCES app_users(id),
        FOREIGN KEY (host_user_id) REFERENCES app_users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_follow_host
        ON follow_relationships(host_user_id, status);

    CREATE TABLE IF NOT EXISTS paper_portfolios (
        id                 TEXT PRIMARY KEY,
        follower_user_id   TEXT NOT NULL,
        host_profile_id    TEXT NOT NULL,
        virtual_capital    REAL NOT NULL,
        current_value      REAL NOT NULL,
        risk_per_trade     REAL NOT NULL,
        max_leverage       REAL NOT NULL,
        status             TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (follower_user_id) REFERENCES app_users(id),
        FOREIGN KEY (host_profile_id) REFERENCES host_profiles(id)
    );
    """,
    3: """
    -- ============================================================
    -- V3: Intermediary copy-trading event pipeline
    -- ============================================================
    CREATE TABLE IF NOT EXISTS host_trade_events (
        id                 TEXT PRIMARY KEY,
        host_user_id        TEXT NOT NULL,
        broker             TEXT NOT NULL DEFAULT 'DELTA_EXCHANGE',
        broker_order_id     TEXT NOT NULL,
        trade_symbol        TEXT NOT NULL,
        transaction_type    TEXT NOT NULL,
        quantity            INTEGER NOT NULL,
        average_price       REAL NOT NULL DEFAULT 0,
        product             TEXT NOT NULL DEFAULT 'NRML',
        order_type          TEXT NOT NULL DEFAULT 'MARKET',
        filled_quantity     INTEGER NOT NULL DEFAULT 0,
        raw_payload         TEXT NOT NULL,
        detected_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (host_user_id, broker, broker_order_id)
    );
    CREATE INDEX IF NOT EXISTS idx_host_trade_events_host
        ON host_trade_events(host_user_id, detected_at DESC);

    CREATE TABLE IF NOT EXISTS copy_execution_events (
        id                 TEXT PRIMARY KEY,
        host_trade_event_id TEXT NOT NULL,
        follower_user_id   TEXT NOT NULL,
        host_user_id        TEXT NOT NULL,
        copy_symbol         TEXT NOT NULL,
        transaction_type    TEXT NOT NULL,
        requested_quantity  INTEGER NOT NULL,
        order_type          TEXT NOT NULL DEFAULT 'MARKET',
        limit_price         REAL,
        status              TEXT NOT NULL DEFAULT 'PENDING_BROKER',
        status_reason       TEXT,
        follower_order_id   TEXT,
        created_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (host_trade_event_id, follower_user_id),
        FOREIGN KEY (host_trade_event_id) REFERENCES host_trade_events(id),
        FOREIGN KEY (follower_user_id) REFERENCES app_users(id),
        FOREIGN KEY (host_user_id) REFERENCES app_users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_copy_execution_events_status
        ON copy_execution_events(status, created_at DESC);
    """,
    4: """
    -- ============================================================
    -- V4: Host broker account snapshots for profile/performance
    -- ============================================================
    CREATE TABLE IF NOT EXISTS host_broker_snapshots (
        id                 TEXT PRIMARY KEY,
        host_user_id        TEXT NOT NULL,
        broker             TEXT NOT NULL DEFAULT 'DELTA_EXCHANGE',
        state_hash          TEXT NOT NULL,
        profile_payload     TEXT,
        margins_payload     TEXT,
        positions_payload   TEXT,
        orders_payload      TEXT,
        trades_payload      TEXT,
        created_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (host_user_id, broker, state_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_host_broker_snapshots_host
        ON host_broker_snapshots(host_user_id, created_at DESC);
    """,
    5: """
    -- ============================================================
    -- V5: Additional Delta profile inputs
    -- ============================================================
    ALTER TABLE host_broker_snapshots ADD COLUMN IF NOT EXISTS orders_history_payload TEXT;
    ALTER TABLE host_broker_snapshots ADD COLUMN IF NOT EXISTS wallet_transactions_payload TEXT;
    """,
    6: """
    -- ============================================================
    -- V6: Existing copy events become paper executions
    -- ============================================================
    UPDATE copy_execution_events
    SET status = 'PAPER_EXECUTED',
        status_reason = 'Paper copy executed. Real broker execution is pending until subscriber connects a live broker account.',
        updated_at = CURRENT_TIMESTAMP
    WHERE status = 'PENDING_BROKER';
    """,
    7: """
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'subscriber';
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS full_name TEXT;

    CREATE TABLE IF NOT EXISTS linked_brokers (
        id                 TEXT PRIMARY KEY,
        user_id            TEXT NOT NULL,
        broker             TEXT NOT NULL,
        status             TEXT NOT NULL DEFAULT 'CONNECTED',
        api_key_hint       TEXT,
        created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (user_id, broker),
        FOREIGN KEY (user_id) REFERENCES app_users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_paper_portfolios_follower
        ON paper_portfolios(follower_user_id, status);
    """,
    8: """
    ALTER TABLE linked_brokers ADD COLUMN IF NOT EXISTS credentials_blob TEXT;
    ALTER TABLE linked_brokers ADD COLUMN IF NOT EXISTS base_url TEXT;
    """,
    9: """
    ALTER TABLE linked_brokers ADD COLUMN IF NOT EXISTS last_snapshot TEXT;
    ALTER TABLE linked_brokers ADD COLUMN IF NOT EXISTS last_synced_at TEXT;
    ALTER TABLE linked_brokers ADD COLUMN IF NOT EXISTS last_error TEXT;
    """,
    11: """
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS retrigger_count INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS copy_retrigger_requests (
        request_id TEXT PRIMARY KEY,
        host_user_id TEXT NOT NULL REFERENCES app_users(id),
        host_trade_event_id TEXT NOT NULL REFERENCES host_trade_events(id),
        result_payload TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS copy_retrigger_history (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES copy_retrigger_requests(request_id),
        copy_event_id TEXT NOT NULL,
        previous_payload TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    """,
    10: """
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS copy_mode TEXT NOT NULL DEFAULT 'MANUAL';
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'PAPER';
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS copy_enabled BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS copy_quantity INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS max_daily_orders INTEGER NOT NULL DEFAULT 5;
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS max_slippage_pct REAL NOT NULL DEFAULT 0.5;
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS settings_version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'PAPER';
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS copy_mode TEXT NOT NULL DEFAULT 'MANUAL';
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS settings_version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS idx_copy_follower ON copy_execution_events(follower_user_id, created_at DESC);
    """,
    12: """
    -- Normalized subscriber trade ledger. Raw payloads are retained for audit/reconciliation.
    CREATE TABLE IF NOT EXISTS broker_position_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES app_users(id),
        broker TEXT NOT NULL,
        exchange TEXT NOT NULL DEFAULT '',
        symbol TEXT NOT NULL,
        product TEXT NOT NULL DEFAULT '',
        side TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 0,
        entry_price REAL NOT NULL DEFAULT 0,
        current_price REAL NOT NULL DEFAULT 0,
        realized_pnl REAL NOT NULL DEFAULT 0,
        unrealized_pnl REAL NOT NULL DEFAULT 0,
        fees REAL NOT NULL DEFAULT 0,
        total_pnl REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'OPEN',
        opened_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        closed_at TIMESTAMPTZ,
        last_synced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        raw_payload TEXT NOT NULL DEFAULT '{}',
        UNIQUE (user_id, broker, exchange, symbol, product)
    );
    CREATE INDEX IF NOT EXISTS idx_broker_positions_user
        ON broker_position_records(user_id, status, last_synced_at DESC);

    CREATE TABLE IF NOT EXISTS broker_trade_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES app_users(id),
        broker TEXT NOT NULL,
        broker_trade_id TEXT NOT NULL,
        broker_order_id TEXT,
        copy_event_id TEXT REFERENCES copy_execution_events(id),
        source TEXT NOT NULL DEFAULT 'REAL',
        exchange TEXT NOT NULL DEFAULT '',
        symbol TEXT NOT NULL,
        product TEXT NOT NULL DEFAULT '',
        side TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 0,
        execution_price REAL NOT NULL DEFAULT 0,
        fees REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD',
        order_type TEXT,
        executed_at TIMESTAMPTZ,
        last_synced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        raw_payload TEXT NOT NULL DEFAULT '{}',
        order_payload TEXT,
        UNIQUE (user_id, broker, broker_trade_id)
    );
    CREATE INDEX IF NOT EXISTS idx_broker_trades_user
        ON broker_trade_records(user_id, executed_at DESC, last_synced_at DESC);

    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS filled_quantity REAL NOT NULL DEFAULT 0;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS execution_price REAL;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS current_price REAL;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS realized_pnl REAL NOT NULL DEFAULT 0;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS unrealized_pnl REAL NOT NULL DEFAULT 0;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS fees REAL NOT NULL DEFAULT 0;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS total_pnl REAL NOT NULL DEFAULT 0;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD';
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS executed_at TIMESTAMPTZ;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS broker_payload TEXT;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
    """,
    13: """
    CREATE TABLE IF NOT EXISTS account_preferences (
        user_id TEXT PRIMARY KEY REFERENCES app_users(id),
        default_allocation_pct REAL NOT NULL DEFAULT 25,
        max_daily_loss REAL NOT NULL DEFAULT 500,
        auto_pause_drawdown_pct REAL NOT NULL DEFAULT 15,
        slippage_tolerance_pct REAL NOT NULL DEFAULT 0.5,
        notify_trade_executions BOOLEAN NOT NULL DEFAULT TRUE,
        notify_price_alerts BOOLEAN NOT NULL DEFAULT TRUE,
        notify_copy_updates BOOLEAN NOT NULL DEFAULT TRUE,
        notify_marketing BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO account_preferences (user_id)
        SELECT id FROM app_users ON CONFLICT (user_id) DO NOTHING;
    """,
    14: """
    -- Compact host analytics: one row per day, one current summary, and a
    -- bounded recent-outcome window. Delta remains the source of truth.
    CREATE TABLE IF NOT EXISTS host_performance_daily (
        host_user_id TEXT NOT NULL REFERENCES app_users(id),
        broker TEXT NOT NULL DEFAULT 'DELTA_EXCHANGE',
        snapshot_date DATE NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        equity REAL,
        available_balance REAL,
        realized_pnl REAL NOT NULL DEFAULT 0,
        unrealized_pnl REAL NOT NULL DEFAULT 0,
        fees REAL NOT NULL DEFAULT 0,
        funding REAL NOT NULL DEFAULT 0,
        deposits REAL NOT NULL DEFAULT 0,
        withdrawals REAL NOT NULL DEFAULT 0,
        net_pnl REAL NOT NULL DEFAULT 0,
        trade_count INTEGER NOT NULL DEFAULT 0,
        winning_trades INTEGER NOT NULL DEFAULT 0,
        losing_trades INTEGER NOT NULL DEFAULT 0,
        gross_profit REAL NOT NULL DEFAULT 0,
        gross_loss REAL NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (host_user_id, broker, snapshot_date)
    );
    CREATE INDEX IF NOT EXISTS idx_host_performance_daily_date
        ON host_performance_daily(host_user_id, snapshot_date DESC);

    CREATE TABLE IF NOT EXISTS host_performance_summary (
        host_user_id TEXT PRIMARY KEY REFERENCES app_users(id),
        broker TEXT NOT NULL DEFAULT 'DELTA_EXCHANGE',
        currency TEXT NOT NULL DEFAULT 'USD',
        equity REAL NOT NULL DEFAULT 0,
        available_balance REAL NOT NULL DEFAULT 0,
        realized_pnl REAL NOT NULL DEFAULT 0,
        unrealized_pnl REAL NOT NULL DEFAULT 0,
        fees REAL NOT NULL DEFAULT 0,
        funding REAL NOT NULL DEFAULT 0,
        total_pnl REAL NOT NULL DEFAULT 0,
        total_trades INTEGER NOT NULL DEFAULT 0,
        winning_trades INTEGER NOT NULL DEFAULT 0,
        losing_trades INTEGER NOT NULL DEFAULT 0,
        gross_profit REAL NOT NULL DEFAULT 0,
        gross_loss REAL NOT NULL DEFAULT 0,
        largest_position REAL NOT NULL DEFAULT 0,
        history_start TIMESTAMPTZ,
        history_end TIMESTAMPTZ,
        source TEXT NOT NULL DEFAULT 'DELTA_LIVE',
        last_synced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS host_recent_performance_trades (
        id TEXT PRIMARY KEY,
        host_user_id TEXT NOT NULL REFERENCES app_users(id),
        broker TEXT NOT NULL DEFAULT 'DELTA_EXCHANGE',
        broker_fill_id TEXT,
        symbol TEXT NOT NULL,
        side TEXT,
        quantity REAL NOT NULL DEFAULT 0,
        entry_price REAL NOT NULL DEFAULT 0,
        exit_price REAL NOT NULL DEFAULT 0,
        realized_pnl REAL NOT NULL DEFAULT 0,
        fees REAL NOT NULL DEFAULT 0,
        net_pnl REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD',
        occurred_at TIMESTAMPTZ NOT NULL,
        source TEXT NOT NULL DEFAULT 'DELTA_WALLET',
        UNIQUE (host_user_id, broker, id)
    );
    CREATE INDEX IF NOT EXISTS idx_host_recent_performance_trades
        ON host_recent_performance_trades(host_user_id, occurred_at DESC);
    """,
    15: """
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS price_source TEXT;
    """,
    16: """
    ALTER TABLE follow_relationships ALTER COLUMN copy_mode SET DEFAULT 'AUTO';
    UPDATE follow_relationships SET copy_enabled = CASE WHEN execution_mode = 'LIVE' THEN FALSE ELSE copy_enabled END,
        copy_mode = 'AUTO', settings_version = settings_version + 1, updated_at = CURRENT_TIMESTAMP
        WHERE copy_mode = 'MANUAL';
    UPDATE copy_execution_events SET status = 'SKIPPED',
        status_reason = 'Automatic copying now applies to new fills. Existing live approval subscriptions need explicit re-enabling.'
        WHERE status IN ('AWAITING_APPROVAL', 'QUEUED') AND copy_mode = 'MANUAL';
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS contract_value REAL;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS remaining_quantity REAL;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS signal_kind TEXT NOT NULL DEFAULT 'OPEN';
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS host_position_before REAL;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS host_position_after REAL;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS close_allocations TEXT;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS close_applied BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS client_order_id TEXT;
    ALTER TABLE copy_execution_events ADD COLUMN IF NOT EXISTS signal_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS idx_copy_open_lots ON copy_execution_events
        (follower_user_id, host_user_id, copy_symbol, execution_mode) WHERE closed_at IS NULL;
    """,
    17: """
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS trading_mode TEXT NOT NULL DEFAULT 'AUTOMATED'
        CHECK (trading_mode IN ('AUTOMATED', 'MANUAL', 'COPY'));
    -- Preserve existing subscriptions and their exit controls during the upgrade.
    UPDATE app_users SET trading_mode = 'COPY' WHERE id IN
        (SELECT follower_user_id FROM follow_relationships WHERE status = 'ACTIVE');
    """,

    18: """
    UPDATE app_users SET trading_mode = 'MANUAL' WHERE role = 'host';
    """,

    19: """
    ALTER TABLE follow_relationships ADD COLUMN IF NOT EXISTS match_host_quantity BOOLEAN NOT NULL DEFAULT FALSE;
    """,

    20: """
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS trading_experience TEXT;
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;
    -- Only accounts created after this migration go through broker onboarding.
    UPDATE app_users SET onboarding_completed_at = CURRENT_TIMESTAMP WHERE onboarding_completed_at IS NULL;
    """,

    21: """
    -- Existing accounts stay approved; new signups wait for an admin.
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'APPROVED'
        CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED'));
    ALTER TABLE app_users ALTER COLUMN approval_status SET DEFAULT 'PENDING';
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
    ALTER TABLE app_users ADD COLUMN IF NOT EXISTS review_note TEXT;
    CREATE INDEX IF NOT EXISTS idx_app_users_approval ON app_users(approval_status, created_at DESC);
    CREATE TABLE IF NOT EXISTS admin_users (
        id            TEXT PRIMARY KEY,
        username      TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_login_at TIMESTAMPTZ
    );
    """,
}
