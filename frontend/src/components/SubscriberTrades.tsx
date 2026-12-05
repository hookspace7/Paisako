import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, Search, Wallet, XCircle } from 'lucide-react'
import type { BrokerOverview } from '../api/account'
import { closeCopiedTrade, copyInProgress, copyStatusLabel, type FollowerEvent, type TradeLedgerOverview } from '../api/follower'

const completed = new Set(['EXECUTED', 'PARTIAL', 'PAPER_EXECUTED'])
const number = (value: number | undefined) =>
  value != null && Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 6 }) : 'N/A'
const percent = (value: number) => `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`

const openQuantity = (event: FollowerEvent) =>
  event.remaining_quantity ?? event.filled_quantity ?? 0

const isOpenCopy = (event: FollowerEvent) =>
  event.signal_kind === 'OPEN' &&
  !event.closed_at &&
  openQuantity(event) > 0 &&
  completed.has(event.status)

const isClosedCopy = (event: FollowerEvent) =>
  (event.signal_kind === 'REDUCE' && completed.has(event.status)) ||
  (event.signal_kind === 'OPEN' && (event.closed_at || (completed.has(event.status) && openQuantity(event) <= 0)))

export default function SubscriberTrades({ account, ledger, events, loading, accountError, connected, onRefresh }: {
  account?: BrokerOverview | null
  ledger?: TradeLedgerOverview | null
  events: FollowerEvent[]
  loading: boolean
  accountError: string
  connected: boolean
  onRefresh?: () => void | Promise<void>
}) {
  const [view, setView] = useState<'unified' | 'broker'>('unified')
  const [lifecycle, setLifecycle] = useState<'open' | 'closed' | 'all'>('open')
  const [mode, setMode] = useState('ALL')
  const [outcome, setOutcome] = useState('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [closingId, setClosingId] = useState('')
  const [closeError, setCloseError] = useState('')
  const query = search.trim().toLowerCase()
  const lifecycleFiltered = events.filter(event => {
    if (lifecycle === 'open') return isOpenCopy(event) || copyInProgress(event)
    if (lifecycle === 'closed') return isClosedCopy(event)
    return true
  })
  const copies = lifecycleFiltered.filter(event =>
    (mode === 'ALL' || event.execution_mode === mode) &&
    (outcome === 'all' || (outcome === 'executed' && completed.has(event.status)) ||
      (outcome === 'queued' && copyInProgress(event)) ||
      (outcome === 'failed' && ['FAILED', 'UNKNOWN'].includes(event.status))) &&
    `${event.copy_symbol} ${event.host_name} ${event.follower_order_id || ''} ${event.signal_kind || ''}`.toLowerCase().includes(query),
  )
  const positionRows = ledger?.positions ?? account?.positions ?? []
  const positions = positionRows.filter(position =>
    position.quantity !== 0 && ('symbol' in position ? position.symbol : position.tradingsymbol).toLowerCase().includes(query),
  )
  const count = view === 'unified' ? copies.length : positions.length
  const currentPage = Math.min(page, Math.max(0, Math.ceil(count / 8) - 1))
  const start = currentPage * 8
  const brokerUnavailable = ledger ? false : !account || !!account.errors?.positions

  async function closeCopy(event: FollowerEvent) {
    setCloseError('')
    setClosingId(event.id)
    try {
      await closeCopiedTrade(event.id)
      await onRefresh?.()
    } catch (err) {
      setCloseError((err as Error).message || 'Unable to close this copied position.')
    } finally {
      setClosingId('')
    }
  }

  return (
    <section id="copied-trades" className="host-panel subscriber-trades">
      <div className="host-panel-heading">
        <h2>My trades</h2>
        <Link to="/account">View broker account</Link>
      </div>
      <div className="subscriber-trade-switch" role="group" aria-label="Trade source">
        <button aria-pressed={view === 'unified'} onClick={() => { setView('unified'); setPage(0) }}>
          <Copy size={18} /><span>Copied trades<small>Open book, closes, and P&amp;L</small></span>
        </button>
        <button aria-pressed={view === 'broker'} onClick={() => { setView('broker'); setPage(0) }}>
          <Wallet size={18} /><span>Broker positions<small>Net totals from your linked account</small></span>
        </button>
      </div>
      {view === 'unified' && (
        <div className="subscriber-lifecycle-tabs" role="tablist" aria-label="Copy lifecycle">
          {(['open', 'closed', 'all'] as const).map(tab => (
            <button key={tab} role="tab" aria-selected={lifecycle === tab} onClick={() => { setLifecycle(tab); setPage(0) }}>
              {tab === 'open' ? 'Open' : tab === 'closed' ? 'Closed' : 'All'}
            </button>
          ))}
        </div>
      )}
      <div className="subscriber-trade-filters">
        <label className="subscriber-trade-search"><Search size={16} /><input
          aria-label="Search trades" placeholder={view === 'unified' ? 'Symbol, trader, or order ID' : 'Search symbol'}
          value={search} onChange={event => { setSearch(event.target.value); setPage(0) }}
        /></label>
        {view === 'unified' && <>
          <select aria-label="Filter execution account" value={mode} onChange={event => { setMode(event.target.value); setPage(0) }}>
            <option value="ALL">All accounts</option><option value="PAPER">Paper only</option><option value="LIVE">Live only</option>
          </select>
          <select aria-label="Filter copy outcome" value={outcome} onChange={event => { setOutcome(event.target.value); setPage(0) }}>
            <option value="all">All copy attempts</option><option value="queued">Queued / in progress</option><option value="executed">Executed copies</option><option value="failed">Failed / unknown</option>
          </select>
        </>}
      </div>
      <p className="subscriber-trade-context">
        {view === 'broker'
          ? 'Broker positions are net totals and may include live copies. Manual and copied lots are not separated by the broker.'
          : lifecycle === 'open'
            ? 'Open copied lots follow host fills automatically. Use Close to exit a paper or live copy without waiting for the host.'
            : lifecycle === 'closed'
              ? 'Closed copies include host-driven reductions and subscriber-initiated closes. Realized P&amp;L is shown on the originating open lot.'
              : 'Full copy ledger: opens, reductions, queued signals, and realized or mark-to-market P&amp;L.'}
      </p>
      {closeError && <p className="subscriber-trade-warning" role="alert">{closeError}</p>}
      {view === 'unified' && ledger?.pricing && <p className={`subscriber-price-status ${ledger.pricing.status.toLowerCase()}`}>
        <i />{ledger.pricing.status === 'LIVE'
          ? `Live Delta marks for ${ledger.pricing.symbolsUpdated} market${ledger.pricing.symbolsUpdated === 1 ? '' : 's'}${ledger.pricing.updatedAt ? ` - updated ${new Date(ledger.pricing.updatedAt).toLocaleTimeString()}` : ''}`
          : ledger.pricing.status === 'NO_TRADES' ? 'Live results begin after the first copy executes.' : ledger.pricing.message || 'Showing the latest saved prices.'}
      </p>}
      {view === 'broker' && accountError && <p role="status" className="subscriber-trade-warning">{accountError}</p>}
      {view === 'broker' && account?.cached && <p className="subscriber-trade-warning">Cached broker snapshot{account.last_synced_at ? `: ${new Date(account.last_synced_at).toLocaleString()}` : ''}</p>}
      <div className="host-table-scroll">
        <table className="host-table" aria-label={view === 'unified' ? 'Copied trades' : 'Broker positions'}>
          <thead><tr>{(view === 'unified'
            ? ['Symbol / trader', 'Side', 'Filled qty', 'Entry price', 'Current mark', 'P&L', 'Source', 'Status', 'Actions']
            : ['Symbol', 'Side', 'Net qty', 'Entry price', 'Live price', 'Open P&L', 'Status']
          ).map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>
            {view === 'unified' ? copies.slice(start, start + 8).map(event => <tr key={event.id}>
              <td><strong>{event.copy_symbol}</strong><small className="subscriber-trade-secondary">{event.host_name}{event.signal_kind ? ` / ${event.signal_kind === 'REDUCE' ? 'Reduce' : 'Open'}` : ''}</small></td>
              <td><span className={`host-side ${event.transaction_type === 'BUY' ? 'buy' : 'sell'}`}>{event.transaction_type}</span></td>
              <td>{number(event.filled_quantity)}<small className="subscriber-trade-secondary">Requested {number(event.requested_quantity)}{event.remaining_quantity != null ? ` / Remaining ${number(event.remaining_quantity)}` : ''}</small></td>
              <td>{event.filled_quantity && event.filled_quantity > 0 ? number(event.execution_price) : 'N/A'}<small className="subscriber-trade-secondary">Reference {number(event.limit_price)}</small></td>
              <td>{number(event.current_price)}<small className="subscriber-trade-secondary">{event.price_source === 'DELTA_PUBLIC_MARK' ? 'Delta mark' : event.price_source === 'CONNECTED_BROKER_MARK' ? 'Broker mark' : event.price_source === 'BROKER_FILL' ? 'Broker fill' : 'Signal reference'}{event.last_synced_at ? ` / ${new Date(event.last_synced_at).toLocaleTimeString()}` : ''}</small></td>
              <td className={(event.total_pnl ?? 0) < 0 ? 'host-negative' : 'host-positive'}><strong>{event.filled_quantity && event.filled_quantity > 0 ? number(event.total_pnl) : 'N/A'}</strong> <small>{event.currency || 'USD'}</small>{event.execution_price && event.filled_quantity && event.total_pnl != null ? <small className="subscriber-trade-secondary">{event.contract_value && event.contract_value > 0 ? `${percent(event.total_pnl / (event.execution_price * event.filled_quantity * event.contract_value) * 100)} - ` : ''}Open {number(event.unrealized_pnl)} - Fees {number(event.fees)}</small> : null}</td>
              <td><span className={`subscriber-mode ${event.execution_mode === 'LIVE' ? 'live' : ''}`}>{event.execution_mode === 'PAPER' ? 'Paper copy' : 'Live copy'}</span></td>
              <td><details><summary className={completed.has(event.status) ? 'host-positive' : ['FAILED', 'UNKNOWN'].includes(event.status) ? 'host-negative' : ''}>
                {copyStatusLabel(event.status)}
              </summary><p className="subscriber-event-detail">{event.status_reason}{event.fees ? ` Fees: ${number(event.fees)} ${event.currency || 'USD'}.` : ''}{event.follower_order_id && ` Order: ${event.follower_order_id}`}</p></details></td>
              <td>{isOpenCopy(event) ? <button type="button" className="subscriber-close-copy" disabled={closingId === event.id} onClick={() => void closeCopy(event)}>
                <XCircle size={14} />{closingId === event.id ? 'Closing...' : 'Close'}
              </button> : <span className="subscriber-trade-secondary">—</span>}</td>
            </tr>) : !brokerUnavailable && positions.slice(start, start + 8).map((position, index) => {
              const stored = 'symbol' in position
              const symbol = stored ? position.symbol : position.tradingsymbol
              const side = stored ? position.side : position.quantity > 0 ? 'BUY' : 'SELL'
              const pnl = stored ? position.total_pnl : position.unrealized_pnl ?? position.pnl
              return <tr key={`${position.exchange}:${symbol}:${position.product}:${index}`}>
              <td><strong>{symbol}</strong><small className="subscriber-trade-secondary">{position.exchange} / {position.product}</small></td>
              <td><span className={`host-side ${side === 'BUY' ? 'buy' : 'sell'}`}>{side}</span></td>
              <td>{number(Math.abs(position.quantity))}</td>
              <td>{number(stored ? position.entry_price : position.average_price)}</td><td>{number(stored ? position.current_price : position.last_price)}</td>
              <td className={pnl < 0 ? 'host-negative' : 'host-positive'}><strong>{number(pnl)}</strong> <small>{stored ? position.currency : account?.balances.currency}</small>{stored && position.entry_price && position.quantity ? <small className="subscriber-trade-secondary">{percent(pnl / (position.entry_price * position.quantity) * 100)}</small> : null}</td>
              <td><span className={stored && position.status === 'CLOSED' ? 'subscriber-mode' : 'host-open'}>{stored ? position.status.toLowerCase() : 'Open'}</span></td>
            </tr>})}
            {(!count || (view === 'broker' && brokerUnavailable)) && <tr><td colSpan={view === 'unified' ? 9 : 7} className="host-table-empty">
              {view === 'unified' ? loading ? 'Loading copied trades...' : query || mode !== 'ALL' || outcome !== 'all' ? 'No copies match these filters.' : lifecycle === 'open' ? 'No open copied positions. Enable copying on a host to follow future fills.'
                : lifecycle === 'closed' ? 'No closed copies yet.' : 'Waiting for future host fills. Enabled copying runs automatically; past trades are never copied retroactively.'
                : !connected ? <Link to="/broker-accounts">Connect a broker to see real trades</Link>
                  : brokerUnavailable ? accountError || account?.errors?.positions ? 'Broker positions unavailable. Try refreshing your account.' : 'Loading broker positions...'
                    : query ? 'No positions match your search.' : 'No open broker positions.'}
            </td></tr>}
          </tbody>
        </table>
      </div>
      {count > 8 && <div className="subscriber-pagination"><span>Page {currentPage + 1} of {Math.ceil(count / 8)}</span>
        <button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
        <button disabled={start + 8 >= count} onClick={() => setPage(currentPage + 1)}>Next</button>
      </div>}
    </section>
  )
}
