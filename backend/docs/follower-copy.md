# Follower Copy Trading

## Relationship and Execution

A subscriber follows a host through the existing social API. Each active relationship stores its own manual/automatic mode, paper/live account, enabled state, fixed contracts per fill, daily order cap, and maximum price deviation. New relationships default to manual paper copying. Repeated follow requests preserve existing preferences; re-following an unfollowed host resets to manual paper.

The server monitor checks linked Delta hosts every 10 seconds, with a PostgreSQL advisory lock preventing overlapping monitors across API processes. Only newly recorded, timestamped fills from the last five minutes and after the relationship/settings start time produce signals. Known reduce-only fills are ignored. Historical imports are not copied.

- Manual: durable `AWAITING_APPROVAL` event; the follower approves or skips it.
- Automatic: durable `QUEUED` event; the server executes it without a browser session.
- Paper: records `PAPER_EXECUTED` at the host fill price, with no broker order.
- Live: uses the follower's encrypted linked Delta credentials to send a fixed-quantity limit IOC order bounded by the saved deviation from the host price. A submitted order is not a confirmed fill. The monitor reconciles it to executed, partial, or cancelled using broker order history.

Follower pages poll the authenticated inbox every five seconds. A bell badge and in-app notification appear throughout the signed-in follower app. These are not OS push notifications when the app is closed; server-side auto execution continues while the API is running.

## Execution Safeguards

The API derives follower identity from the authenticated session. A follower cannot approve another follower's signal, and host accounts cannot use follower routes. Server-side settings validation enforces positive integer quantities, finite price deviations, supported modes, and a linked follower account for live mode.

Unique fill/follower keys deduplicate broker polling. A per-follower transaction lock, event row lock, and persisted submission claim prevent concurrent approvals or worker retries from duplicating an order. Daily limits count paper and live accounts separately per host using UTC. Expired, paused, unfollowed, or superseded signals cannot execute. A settings change cancels pending signals; pause does not cancel orders already submitted or close existing positions.

Delta writes are not automatically retried. Ambiguous submissions become `UNKNOWN`; interrupted claims also become unknown after five minutes. Check these at the broker before taking further action. The system does not resubmit them.

## Host Retriggers

Hosts can use **Retrigger copy** from ongoing positions or the subscriber copy queue. The server verifies the Delta position is still open in the same direction and obtains a fresh quote before offering eligible active, enabled followers a new five-minute window. Retriggers always require manual approval, including for followers normally using automatic mode.

Missed, skipped, expired, failed, and confirmed cancelled attempts can be reopened. Successful, partially filled, submitted, uncertain, and still-active opportunities are excluded. Each request is idempotent; previous attempts are retained in an audit history, and cancelled attempts still count toward daily limits. Paused or unfollowed subscribers are not notified. Migration 11 installs the retrigger history and request tables on application startup.

## Subscriber Trade Ledger

Migration 12 stores normalized broker positions, immutable broker fills, and enriched copy executions. Every record retains its normalized quantities, prices, fees, P&L, timestamps, broker identifiers, and a raw broker payload for later reconciliation. Positions that disappear from a successful broker response are retained as closed records; a failed position request never closes stored positions.

The subscriber total is broker-reported P&L plus paper-copy P&L. Live copied P&L remains visible per copy but is not added again because it is already included in the broker position total. Paper and per-copy P&L use the latest synchronized mark price and are therefore marked-to-market estimates; the linked broker remains authoritative for live funds.

## Scope

Copying mirrors new host fills with a fixed number of contracts, not proportional portfolio allocation. Host exits are not linked to follower positions. Daily loss limits, drawdown stops, portfolio return history, billing, and OS push notifications are not implemented by this feature. The dashboard uses real broker equity/P&L when available and recorded copy counts for its activity chart; it does not manufacture returns or allocation values. Live monitoring requires stored Delta credentials for the host and follower; session-only or other brokers are not supported by the background monitor.

## Validation

Run `venv/bin/python -m pytest tests -q` from `backend`. Copy execution tests create and remove isolated PostgreSQL schemas using the configured database connection and mock all broker writes. They verify ownership, manual/auto behavior, deduplication, concurrent approval, expiry, settings invalidation, pause, daily limits, timeout handling, reconciliation, and write retry policy. No test places real orders.

Migration 10 runs through normal application startup. Frontend validation: `npm run build`; browser checks use mocked API responses for desktop/mobile layouts and approval, skip, mode settings, filters, pause, and error recovery.
