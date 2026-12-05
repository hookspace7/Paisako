# Verified Trader Discovery and Copy Trading Platform Architecture

## 1. Product Requirement Document

### Vision

Build a verified trader discovery and social/copy trading platform around the promise: "Follow verified traders. Control your risk. Execute automatically."

The platform is not a pooled fund, managed account, or custody product. Users keep funds in their own broker or exchange accounts. Hosts publish verified trading profiles. Followers discover Hosts, inspect verified performance, follow them, paper-copy trades, receive manual signals, and later enable controlled auto copy trading through their own broker credentials and risk rules.

### Product Principles

- User funds always remain with the user's broker or exchange.
- Hosts never receive or control Follower broker credentials.
- Host trades are normalized into internal events before any downstream action.
- Every real automatic order passes through Follower configuration, risk checks, position sizing, slippage validation, execution validation, audit logging, and broker confirmation.
- The platform never blindly copies Host quantity.
- Performance data is calculated from broker-verified records whenever technically possible and is always labelled by source: `VERIFIED_LIVE`, `DEMO`, `PAPER`, or `BACKTEST`.
- ROI alone must never determine marketplace ranking.
- Emergency Stop must exist for Followers from the first auto copy release.

### Primary Roles

- `FOLLOWER`: Discovers Hosts, follows them, paper-copies, receives manual signals, and optionally enables auto copy trading.
- `HOST`: Connects a broker account, verifies a track record, publishes a profile, and generates normalized trade events.

One `User` can be both. Host capability is attached to the same account through `HostProfile`.

## 2. MVP Requirements

### MVP 1 - Discovery Foundation

- Email/password, mobile/password, and mobile OTP architecture.
- User profile with name, username, display name, photo, country, and timezone.
- Interest selection: follow traders, become a Host, or both.
- Host Mode application/profile.
- Generic broker architecture with first adapter for Delta Exchange.
- Broker account connection states and secure credential storage design.
- Verified performance import architecture.
- Trader Score calculation service.
- `/discover` marketplace.
- `/trader/[username]` Host profile.
- Follow/unfollow Host.

### MVP 2 - Paper and Signals

- Host trade ingestion and normalized `TradeEvent`.
- Paper portfolio and paper trade simulation from individual trade events.
- Manual trade signals with execute, modify, and ignore actions.
- In-app notifications.
- Audit logging for sensitive actions.

### MVP 3 - Controlled Auto Copy

- Copy trading configuration.
- Risk Engine.
- Position Sizing Engine.
- Slippage protection.
- Order Execution Service.
- CopyTradeMapping.
- Position Reconciliation Engine.
- Emergency Stop.

Out of scope initially: payments, Host subscriptions, chat, community feed, AI trading advice, native mobile app, ten broker integrations, and advanced Host monetization.

## 3. User Personas

### Trust-Building Follower

Wants to learn from skilled traders without risking money immediately. Needs clear verified performance, paper copy, risk controls, and non-promotional language.

### Active Manual Follower

Receives signals and decides trade-by-trade. Needs context, editable order details, and clear warnings before execution.

### Controlled Auto Copy Follower

Wants automation but with strict limits. Needs broker connection health, risk budget, emergency stop, skip reasons, and audit history.

### Verified Host

Wants credibility from broker-verified performance. Needs a professional public profile, verification status, follower analytics, and immutable performance calculations.

### Operations/Admin

Monitors system risk, failed orders, Host anomalies, broker status, verification queues, audit logs, and emergency suspensions.

## 4. User Journeys

### New Follower

Landing page -> signup -> verify email/mobile -> create profile -> choose "Follow Traders" -> browse `/discover` -> inspect Host profile -> follow -> start paper copy with virtual capital -> observe results -> connect Delta Exchange -> receive manual signals -> configure risk profile -> explicitly enable auto copy.

### Host

Signup -> create profile -> enable Host Mode -> connect Delta Exchange -> verify broker account -> import trading history -> calculate performance -> calculate Trader Score -> publish Host profile -> trade normally in broker -> broker events are detected -> Followers receive signals, paper simulations, or controlled copied executions.

### Auto Copy Execution

Host trade -> broker adapter event -> normalized `TradeEvent` -> duplicate check -> queue -> Follower config lookup -> risk validation -> position sizing -> slippage check -> order submission -> broker response -> order state tracking -> copy mapping -> notification -> audit log.

## 5. Screen and Page Architecture

### Public

- `/`: Landing page with value proposition, risk disclosure, how it works, marketplace preview, security, and Host CTA.
- `/discover`: polished marketplace with verified trader cards, filters, and risk-first sorting.
- `/trader/[username]`: Host profile with overview, performance, trades, statistics, and about tabs.

### Auth and Onboarding

- `/signup`: email/mobile/password and OTP entry.
- `/verify`: email or mobile verification.
- `/profile/setup`: profile completion.
- `/onboarding/intent`: follow, Host, or both.

### Follower App

- `/dashboard`: portfolio, today's P&L, copy P&L, paper P&L, active Hosts, open copy positions, margin, and risk usage.
- `/my-hosts`: followed Hosts and statuses.
- `/paper-copy`: paper portfolios and simulations.
- `/signals`: manual Host signals.
- `/auto-copy`: copy configurations and Emergency Stop.
- `/positions`: copy-managed and manual positions clearly separated.
- `/trade-history`: paper, manual, and copied trade history.
- `/broker-accounts`: connect, test, reconnect, disconnect.
- `/notifications`: in-app event center.
- `/settings`: profile, security, risk defaults, disclosures.

### Host App

- `/host/dashboard`: equity, P&L, drawdown, win rate, Trader Score, followers, open positions, and recent trades.
- `/host/performance`: verified performance and source labels.
- `/host/followers`: follower counts by mode.
- `/host/settings`: profile, markets, risk level, disclosures, Host status.

### Admin

- `/admin/users`, `/admin/hosts`, `/admin/verifications`, `/admin/broker-connections`, `/admin/trade-events`, `/admin/copied-trades`, `/admin/risk-events`, `/admin/audit-logs`, `/admin/system-health`.

## 6. Wireframe Descriptions

### Landing Page

Dark charcoal fintech layout. First viewport shows the headline "Follow verified traders. Control your risk. Execute automatically.", concise supporting text, primary CTA "Discover Traders", secondary CTA "Become a Host", and a trust panel showing verified performance, paper copy, and user-owned broker account flow. Avoid guaranteed-return language.

### Discover Traders

Left filter rail for risk, markets, style, and track record. Main area has sortable Host cards. Each card shows avatar, verified badge, display name, Trader Score, risk level, 30-day return, 12-month return, max drawdown, win rate, followers, markets, track record length, and actions: view profile, follow, paper copy. Default sort is `TOP_RATED`, not ROI.

### Host Profile

Header with profile image, name, verified badge, style, markets, score, risk level, followers, and track record. Primary actions are follow, paper copy, and connect and copy. Tabs separate overview, performance, trades, statistics, and about. Performance chart supports 7D, 30D, 3M, 6M, 1Y, and all.

### Auto Copy Setup

Step layout: choose Host, choose broker, set allocated capital, risk per trade, daily loss, monthly drawdown, leverage, simultaneous positions, slippage tolerance, symbols, direction, and consent. Final screen summarizes risk limits before enabling.

### Manual Signal

Signal card shows Host, symbol, side, entry, stop loss, take profit, leverage, Host risk, timestamp, and freshness. Buttons: execute, modify, ignore. Execute opens a backend-validated order confirmation, not a direct order submit.

## 7. System Architecture

Target stack requested by the product brief:

- Frontend: Next.js, React, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query.
- Backend: NestJS, TypeScript.
- Database: PostgreSQL.
- ORM: Prisma.
- Real-time: WebSockets.
- Queue/cache: Redis and BullMQ, designed for later Kafka migration.
- Deployment: Docker and Docker Compose for local MVP.

Core modules:

- Auth Service
- User Service
- Broker Connection Service
- Host Service
- Performance Service
- Trader Ranking Service
- Trade Ingestion Service
- Trade Normalization Service
- Signal Service
- Paper Trading Service
- Copy Trading Service
- Position Sizing Service
- Risk Engine
- Order Execution Service
- Position Reconciliation Service
- Notification Service
- Audit Service
- Admin Service
- Worker Services

## 8. Database ERD

Primary relationships:

- `User 1-1 UserProfile`
- `User 1-many UserSession`
- `User 1-many OtpVerification`
- `User 1-many BrokerAccount`
- `Broker 1-many BrokerAccount`
- `BrokerAccount 1-1 BrokerCredential`
- `User 0-1 HostProfile`
- `HostProfile 1-many HostVerification`
- `HostProfile 1-many HostPerformanceSnapshot`
- `HostProfile 1-many HostTrade`
- `HostTrade 1-many TradeEvent`
- `User follower 1-many FollowRelationship`
- `HostProfile host 1-many FollowRelationship`
- `User 1-many PaperPortfolio`
- `PaperPortfolio 1-many PaperTrade`
- `User 1-many CopyTradingConfiguration`
- `CopyTradingConfiguration 1-many FollowerTrade`
- `TradeEvent 1-many TradeSignal`
- `TradeEvent 1-many FollowerTrade`
- `FollowerTrade 1-many BrokerOrder`
- `TradeEvent 1-many CopyTradeMapping`
- `User 1-many Notification`
- `User 1-many AuditLog`
- `User 1-many RiskEvent`
- `HostProfile 1-many TraderScoreSnapshot`
- `SystemEvent` records platform-level incidents.

Key unique constraints:

- `User.email`, nullable unique.
- `User.mobileNumber`, nullable unique.
- `UserProfile.username`, unique.
- `HostProfile.username`, unique.
- `BrokerAccount(userId, brokerId, label)`.
- `TradeEvent.idempotencyKey`, unique.
- `FollowRelationship(followerUserId, hostUserId)`.
- `CopyTradingConfiguration(followerUserId, hostProfileId, brokerAccountId)`.
- `CopyTradeMapping(hostTradeEventId, followerUserId, followerTradeId)`.

## 9. Prisma Schema Design

Use enums for lifecycle and safety states:

```prisma
enum BrokerType { DELTA_EXCHANGE BYBIT BINANCE ZERODHA INTERACTIVE_BROKERS OTHER }
enum BrokerConnectionState { CONNECTED DISCONNECTED AUTHENTICATION_FAILED INVALID_PERMISSIONS BROKER_UNAVAILABLE }
enum HostStatus { DRAFT UNDER_REVIEW ACTIVE SUSPENDED }
enum VerificationStatus { UNVERIFIED PENDING VERIFIED REJECTED EXPIRED }
enum PerformanceSource { VERIFIED_LIVE DEMO PAPER BACKTEST }
enum RiskLevel { LOW MEDIUM HIGH }
enum FollowStatus { ACTIVE PAUSED UNFOLLOWED BLOCKED }
enum TradeEventType { POSITION_OPENED POSITION_INCREASED POSITION_REDUCED POSITION_CLOSED STOP_LOSS_ADDED STOP_LOSS_CHANGED TAKE_PROFIT_ADDED TAKE_PROFIT_CHANGED ORDER_CANCELLED LEVERAGE_CHANGED }
enum OrderState { CREATED VALIDATING SUBMITTED PARTIALLY_FILLED FILLED REJECTED CANCELLED FAILED }
enum CopyMode { PAPER MANUAL_SIGNAL AUTO_COPY }
enum Side { BUY SELL }
enum Direction { LONG SHORT }
enum AuditAction { LOGIN BROKER_CONNECTED BROKER_DISCONNECTED HOST_ENABLED FOLLOW_HOST UNFOLLOW_HOST PAPER_COPY_STARTED PAPER_COPY_STOPPED AUTO_COPY_ENABLED AUTO_COPY_DISABLED RISK_SETTINGS_CHANGED TRADE_EVENT_RECEIVED TRADE_VALIDATED TRADE_REJECTED ORDER_SUBMITTED ORDER_FILLED ORDER_PARTIALLY_FILLED ORDER_FAILED EMERGENCY_STOP ADMIN_COPY_SUSPENSION }
```

Representative models:

```prisma
model User {
  id           String   @id @default(cuid())
  email        String?  @unique
  mobileNumber String?  @unique
  passwordHash String?
  isActive     Boolean  @default(true)
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
}

model BrokerAccount {
  id              String @id @default(cuid())
  userId          String
  brokerId        String
  label           String
  state           BrokerConnectionState
  externalAccountId String?
  lastConnectedAt DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  @@unique([userId, brokerId, label])
}

model TradeEvent {
  id              String @id @default(cuid())
  idempotencyKey  String @unique
  hostUserId      String
  brokerAccountId String
  symbol          String
  side            Side
  direction       Direction?
  eventType       TradeEventType
  orderType       String?
  price           Decimal?
  quantity        Decimal?
  leverage        Decimal?
  stopLoss        Decimal?
  takeProfit      Decimal?
  brokerOrderId   String?
  brokerPositionId String?
  occurredAt      DateTime
  receivedAt      DateTime @default(now())
}
```

Production schema should include decimal precision, composite indexes on user/time/status fields, soft-delete columns where needed, and encrypted credential payload metadata.

## 10. REST API Specification

### Auth

- `POST /auth/signup`
- `POST /auth/login`
- `POST /auth/mobile/request-otp`
- `POST /auth/mobile/verify-otp`
- `POST /auth/logout`
- `GET /auth/session`

### Profile and Onboarding

- `GET /me`
- `PATCH /me/profile`
- `PATCH /me/intent`
- `POST /me/disclosures/accept`

### Brokers

- `GET /broker-accounts`
- `POST /broker-accounts`
- `POST /broker-accounts/:id/test`
- `POST /broker-accounts/:id/reconnect`
- `DELETE /broker-accounts/:id`
- `GET /brokers`

### Hosts and Discovery

- `POST /host/profile`
- `PATCH /host/profile`
- `POST /host/submit-review`
- `GET /discover`
- `GET /traders/:username`
- `GET /traders/:username/performance`
- `GET /traders/:username/trades`
- `POST /traders/:username/follow`
- `DELETE /traders/:username/follow`

### Paper Copy

- `POST /paper-portfolios`
- `GET /paper-portfolios`
- `GET /paper-portfolios/:id`
- `POST /paper-portfolios/:id/stop`

### Signals and Auto Copy

- `GET /signals`
- `POST /signals/:id/execute-preview`
- `POST /signals/:id/execute`
- `POST /signals/:id/ignore`
- `POST /copy-configurations`
- `PATCH /copy-configurations/:id`
- `POST /copy-configurations/:id/enable`
- `POST /copy-configurations/:id/disable`
- `POST /copy-configurations/:id/emergency-stop`

### Admin

- `GET /admin/hosts`
- `POST /admin/hosts/:id/suspend`
- `POST /admin/hosts/:id/resume`
- `GET /admin/audit-logs`
- `GET /admin/risk-events`
- `POST /admin/hosts/:id/pause-copying`

## 11. WebSocket and Event Specification

### Client Channels

- `user:{userId}:notifications`
- `user:{userId}:signals`
- `user:{userId}:broker-status`
- `user:{userId}:orders`
- `host:{hostProfileId}:performance`
- `admin:system-health`

### Internal Queue Events

- `broker.delta.order`
- `broker.delta.fill`
- `broker.delta.position`
- `trade.raw.received`
- `trade.normalized.created`
- `trade.duplicate.detected`
- `paper.trade.requested`
- `paper.trade.executed`
- `signal.created`
- `copy.execution.requested`
- `risk.validation.passed`
- `risk.validation.failed`
- `order.submitted`
- `order.partially_filled`
- `order.filled`
- `order.failed`
- `position.reconciliation.requested`
- `notification.created`
- `audit.created`

All internal events carry `eventId`, `correlationId`, `causationId`, `schemaVersion`, `occurredAt`, and `receivedAt`.

## 12. BrokerAdapter Interface

```ts
export interface BrokerAdapter {
  readonly brokerType: BrokerType;

  testConnection(credentials: BrokerCredentials): Promise<BrokerConnectionTest>;
  getAccount(account: BrokerAccountRef): Promise<BrokerAccountSnapshot>;
  getBalances(account: BrokerAccountRef): Promise<BrokerBalance[]>;
  getPositions(account: BrokerAccountRef): Promise<BrokerPosition[]>;
  getOrders(account: BrokerAccountRef): Promise<BrokerOrderSnapshot[]>;
  getTradeHistory(account: BrokerAccountRef, range: DateRange): Promise<BrokerTrade[]>;

  placeOrder(account: BrokerAccountRef, order: NormalizedOrderRequest): Promise<BrokerOrderResult>;
  modifyOrder(account: BrokerAccountRef, orderId: string, patch: ModifyOrderRequest): Promise<BrokerOrderResult>;
  cancelOrder(account: BrokerAccountRef, orderId: string): Promise<BrokerOrderResult>;
  closePosition(account: BrokerAccountRef, request: ClosePositionRequest): Promise<BrokerOrderResult>;

  subscribeToOrders(account: BrokerAccountRef, handler: BrokerEventHandler): Promise<SubscriptionHandle>;
  subscribeToFills(account: BrokerAccountRef, handler: BrokerEventHandler): Promise<SubscriptionHandle>;
  subscribeToPositions(account: BrokerAccountRef, handler: BrokerEventHandler): Promise<SubscriptionHandle>;
}
```

The business services depend only on `BrokerAdapter`, never directly on Delta Exchange SDK specifics.

## 13. Delta Exchange Adapter Architecture

`DeltaExchangeAdapter` responsibilities:

- Accept encrypted credential references from backend services and decrypt only in server-side secret boundaries.
- Validate minimum API permissions during connection test.
- Normalize Delta symbols, contract sizes, price precision, quantity precision, leverage, order types, margin mode, and position identifiers.
- Maintain private WebSocket subscriptions for orders, fills, and positions.
- Reconnect with backoff and mark connection state on failure.
- Convert Delta payloads into broker-neutral raw events.
- Never log API secrets, signatures, or full credential payloads.

Delta-specific translation belongs in `infrastructure/brokers/delta`. Domain modules consume normalized broker records.

## 14. TradeEvent Schema

Required fields:

- `id`
- `schemaVersion`
- `idempotencyKey`
- `hostUserId`
- `brokerAccountId`
- `symbol`
- `side`
- `direction`
- `eventType`
- `orderType`
- `price`
- `quantity`
- `filledQuantity`
- `remainingQuantity`
- `leverage`
- `stopLoss`
- `takeProfit`
- `brokerOrderId`
- `brokerPositionId`
- `source`
- `occurredAt`
- `receivedAt`
- `rawEventHash`

`idempotencyKey` should be derived from broker, account, broker order or position reference, event type, execution id if available, timestamp bucket only when necessary, and normalized quantity/price details. Database uniqueness is mandatory.

## 15. Risk Engine Architecture

Risk Engine input:

- Follower user and broker account.
- Host status and trade event.
- Copy configuration.
- Current balances, positions, open orders, realized/unrealized P&L.
- Market price and slippage tolerance.
- Emergency Stop state.

Checks:

- Copy trading enabled.
- Host active.
- Broker connected.
- Event valid and not duplicate.
- Event freshness.
- Symbol allowed.
- Direction allowed.
- Sufficient balance and margin.
- Max allocated capital.
- Max leverage.
- Max daily loss.
- Max monthly drawdown.
- Max simultaneous positions.
- Max slippage.
- Emergency Stop.
- Suspicious Host activity.

Output:

- `APPROVED` with normalized execution plan.
- `REJECTED` with `reasonCode`, human-readable reason, `tradeEventId`, `userId`, timestamp, and audit link.
- `MANUAL_CONFIRMATION_REQUIRED` for configurable cases such as slippage preference.

## 16. Position Sizing Engine

Supported modes:

- `PERCENTAGE_RISK`: size from account equity, risk percent, entry, and stop loss.
- `FIXED_CAPITAL`: allocate a fixed notional amount.
- `PROPORTIONAL_EQUITY`: scale Host allocation by Follower equity versus Host equity.
- `FIXED_QUANTITY`: use explicit Follower quantity.

All output is rounded to broker instrument precision and then revalidated by Risk Engine. Host quantity is an input signal, not an instruction.

## 17. Paper Trading Engine

Paper copy simulates each `TradeEvent`, not aggregate Host return. It applies:

- Virtual capital.
- Risk per trade.
- Position sizing mode.
- Slippage model.
- Fee model.
- Entry timing.
- Partial closes.
- Stop loss and take profit.
- Leverage limits.
- Contract precision.

Paper portfolios track starting capital, current value, realized P&L, unrealized P&L, max drawdown, trades, wins, losses, and Host-specific attribution.

## 18. Copy Trading Engine

The engine consumes approved `TradeEvent` jobs. It does not place orders directly. It orchestrates:

1. Load active copy configurations.
2. Skip disabled or emergency-stopped Followers.
3. Run Risk Engine.
4. Run Position Sizing Engine.
5. Run slippage validation.
6. Create `FollowerTrade` in `VALIDATING`.
7. Submit order through Order Execution Service.
8. Track order state transitions.
9. Create or update `CopyTradeMapping`.
10. Notify and audit.

## 19. Position Reconciliation Engine

Reconciliation compares:

- Platform copy-managed positions.
- Broker-reported positions.
- Open broker orders.
- CopyTradeMapping records.
- Manual user position deltas.

It never closes manual positions as part of Host close handling. If the Follower manually changes a copied position, the system updates copy-managed quantity, flags drift, and may pause auto copy based on policy.

## 20. Trader Score Algorithm

Initial configurable weighting:

- 30 percent risk-adjusted return.
- 20 percent maximum drawdown.
- 15 percent consistency.
- 10 percent profit factor.
- 10 percent track record length.
- 5 percent trade frequency.
- 5 percent copyability and slippage.
- 5 percent risk discipline.

Score is normalized from 0 to 100. Store component scores in `TraderScoreSnapshot` so changes to the algorithm can be versioned and audited. Default marketplace ranking uses Trader Score, verification quality, and risk discipline, not raw ROI.

## 21. Performance Calculation Methodology

Performance must be calculated by source bucket and never mixed across live, demo, paper, or backtest.

Metrics:

- Returns: 7D, 30D, 90D, 6M, 1Y, all-time.
- Total trades, wins, losses, win rate.
- Average winner and loser.
- Profit factor.
- Maximum and current drawdown.
- Average trade duration.
- Average risk.
- Best and worst trade.
- Realized P&L.
- Risk-adjusted return.
- Consistency score.
- Track record length.

Use broker statement/trade history as the source of truth for verified live data. Recompute snapshots on a schedule and after imported history changes. Host users cannot edit verified historical results.

## 22. Security Architecture

- HttpOnly secure cookies for web sessions where appropriate.
- CSRF protection for browser-authenticated mutations.
- Password hashing with a strong adaptive algorithm.
- OTP rate limits and expiry.
- Broker credentials encrypted at rest with envelope encryption.
- Decrypt broker secrets only in backend execution boundaries.
- No secrets in frontend, logs, analytics, or localStorage.
- RBAC for user, Host, and admin actions.
- Device/session history.
- 2FA-ready account model.
- Backend authorization for every financial operation.
- Risk Engine validation required for real orders.
- TLS in all deployed environments.
- Structured audit logs for sensitive actions.

## 23. Audit Architecture

Every sensitive action emits an immutable audit event:

- Actor: user, admin, system worker.
- Action type.
- Target entity.
- Correlation id.
- IP/device metadata where appropriate.
- Before/after summaries without secrets.
- Timestamp.
- Result.
- Failure reason if any.

Audit events should be append-only. Redaction rules must prevent broker secrets, OTPs, session tokens, or API signatures from being stored.

## 24. Failure Scenarios

- Broker WebSocket disconnects: mark connection degraded, reconnect with backoff, backfill missed orders/fills by REST, and pause execution if state is uncertain.
- Duplicate events: enforce unique `idempotencyKey`, distributed lock, and event state transitions.
- Out-of-order events: store all events, process by broker event time and dependency state, reconcile if close arrives before open.
- Host partial fills: generate proportional events only for filled quantity.
- Follower partial fills: keep order in `PARTIALLY_FILLED`, update copy-managed quantity, and reconcile remaining intent.
- Host closes while Follower order pending: cancel pending open if possible or create compensating close after fill confirmation.
- Insufficient margin: reject before order submission when known, record `INSUFFICIENT_MARGIN`, notify Follower.
- Follower manually modifies copied position: detect via reconciliation, adjust copy-managed quantity, flag drift, optionally pause.
- Follower manually closes copied position: mark mapping closed by user and prevent Host close from touching unrelated manual positions.
- Broker API timeout: mark order `SUBMITTED_UNKNOWN` internally, poll broker before retrying to avoid duplicate orders.
- Unknown broker order state: pause that trade workflow and reconcile by order id, fills, and position state.
- Price beyond slippage tolerance: skip or request manual confirmation based on Follower preference.
- Host or Follower credentials expire: mark authentication failed, pause related copying, notify owner.
- Host rapid trades: anomaly detector can pause copying, notify Host, Followers, and admin.
- Excessive Host leverage: Risk Engine rejects Followers whose configuration cannot accept the leverage.
- Worker crash mid-execution: idempotent jobs, durable states, and order reconciliation resume safely.
- Redis unavailable: stop consuming copy jobs that require locks/queues and surface system degraded.
- Database unavailable: stop financial operations and avoid accepting orders without persistence.
- Two workers process same trade: distributed lock plus database uniqueness prevents duplicate execution.
- Emergency Stop during execution: block new orders immediately; pending in-flight actions move to a conservative state and ask before closing positions.

## 25. Testing Strategy

- Unit tests for Trader Score, performance calculations, position sizing, risk rules, idempotency key generation, and Delta payload normalization.
- Integration tests for broker connection lifecycle, follow flow, paper copy simulation, manual signal execution preview, and auto copy validation.
- Contract tests for each BrokerAdapter.
- Failure tests for duplicate events, partial fills, timeouts, unknown order state, Redis outage, and worker crash recovery.
- Security tests for credential redaction, authorization, CSRF, rate limits, and audit emission.
- End-to-end tests for onboarding, discover, Host profile, follow, paper copy, broker connect, and Emergency Stop.

## 26. Next.js Folder Structure

```text
apps/web/
  app/
    (public)/
      page.tsx
      discover/page.tsx
      trader/[username]/page.tsx
    (auth)/
      signup/page.tsx
      verify/page.tsx
    (app)/
      dashboard/page.tsx
      my-hosts/page.tsx
      paper-copy/page.tsx
      signals/page.tsx
      auto-copy/page.tsx
      positions/page.tsx
      trade-history/page.tsx
      broker-accounts/page.tsx
      notifications/page.tsx
      settings/page.tsx
    host/
      dashboard/page.tsx
      performance/page.tsx
      followers/page.tsx
      settings/page.tsx
    admin/
  components/
  features/
    auth/
    brokers/
    discovery/
    host-profile/
    paper-copy/
    risk/
    signals/
  lib/
    api/
    query/
    validation/
```

## 27. NestJS Folder Structure

```text
apps/api/src/
  modules/
    auth/
    users/
    brokers/
    hosts/
    discovery/
    performance/
    trader-score/
    follows/
    trade-ingestion/
    trade-normalization/
    signals/
    paper-trading/
    copy-trading/
    risk-engine/
    position-sizing/
    order-execution/
    reconciliation/
    notifications/
    audit/
    admin/
  infrastructure/
    prisma/
    redis/
    queues/
    websockets/
    brokers/
      delta-exchange/
  common/
    guards/
    filters/
    interceptors/
    dto/
```

## 28. Worker Architecture

BullMQ queues:

- `broker-ingestion`
- `trade-normalization`
- `performance-import`
- `trader-score`
- `paper-copy`
- `manual-signals`
- `auto-copy`
- `order-status`
- `position-reconciliation`
- `notifications`
- `audit`
- `anomaly-detection`

Workers must be idempotent, persist state before side effects where possible, and use correlation ids for traceability. Kafka migration later maps each queue to a topic with consumer groups.

## 29. Docker Architecture

Local services:

- `web`: Next.js app.
- `api`: NestJS API.
- `worker`: shared worker image with queue-specific command.
- `postgres`: primary database.
- `redis`: queues, locks, short-lived cache.
- `nginx` or local reverse proxy, optional.

Volumes:

- PostgreSQL data.
- Redis data if persistence is enabled.

Environment:

- `DATABASE_URL`
- `REDIS_URL`
- `SESSION_SECRET`
- `BROKER_CREDENTIAL_ENCRYPTION_KEY`
- `DELTA_EXCHANGE_BASE_URL`
- `APP_PUBLIC_URL`

## 30. Development Roadmap

### Milestone 0 - Architecture Approval

Review this document, confirm target stack, broker priority, compliance constraints, and MVP boundaries.

### Milestone 1 - Project Foundation

Create monorepo apps, Docker Compose, Prisma schema, auth skeleton, user profile, disclosure acceptance, and base UI shell.

### Milestone 2 - Broker Foundation

Implement BrokerAdapter interface, Broker Connection Service, encrypted credential storage, Delta connection test, and broker account UI.

### Milestone 3 - Host and Discovery

Implement HostProfile, Host verification states, performance snapshot model, Trader Score snapshot model, `/discover`, and `/trader/[username]`.

### Milestone 4 - Follow and Paper Copy

Implement FollowRelationship, paper portfolio setup, paper execution engine, and paper dashboard.

### Milestone 5 - Trade Events and Signals

Implement Delta private stream ingestion, TradeEvent normalization, duplicate protection, manual signal generation, and signal UI.

### Milestone 6 - Controlled Auto Copy

Implement CopyTradingConfiguration, Risk Engine, Position Sizing Engine, Slippage Protection, Order Execution Service, CopyTradeMapping, reconciliation, and Emergency Stop.

### Milestone 7 - Admin and Hardening

Implement admin monitoring, Host suspension, risk events, audit search, anomaly detection, operational alerts, and failure scenario tests.

## Implementation Stop Point

No implementation should begin until Milestone 0 is approved. The first implementation milestone should include objective, screens, database changes, APIs, backend modules, frontend modules, security implications, tests, failure handling, and a completion checklist.
