import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUpRight, CandlestickChart, Maximize2, Minimize2, RefreshCw, Search, Star } from 'lucide-react'
import { Link } from 'react-router-dom'
import { getBrokerOverview, type BrokerOverview } from '../api/account'
import { apiErrorInfo } from '../api/errors'
import { getCryptoTickers, getCryptoUniverse, getDeltaOrderTicket, type CryptoProduct, type DeltaOrderTicket, type Quote } from '../api/market'
import { cancelOrder, closePosition, placeOrder, type Order, type PlaceOrderRequest } from '../api/orders'
import { useAuth } from '../hooks/useAuth'
import ChartWithControls from './ChartWithControls'
import Modal from './Modal'
import './HostMarketTerminal.css'

const featured: CryptoProduct[] = [
  { symbol: 'BTCUSD', label: 'Bitcoin', kind: 'crypto' },
  { symbol: 'ETHUSD', label: 'Ethereum', kind: 'crypto' },
  { symbol: 'SOLUSD', label: 'Solana', kind: 'crypto' },
  { symbol: 'XAUTUSD', label: 'Gold perpetual', kind: 'gold' },
]
const marketKey = (symbol: string) => 'DELTA:' + symbol.replace(/^DELTA:/, '')
const price = (value?: number | null, digits = 8) => typeof value === 'number' && Number.isFinite(value)
  ? value.toLocaleString('en-US', { maximumFractionDigits: digits }) : '—'
const isPending = (order: Order) => ['OPEN', 'PENDING', 'TRIGGER PENDING', 'TRIGGER_PENDING', 'NEW', 'UNTRIGGERED', 'PARTIALLY_FILLED'].includes(order.status)
type Position = BrokerOverview['positions'][number]
type Action = { kind: 'order'; order: PlaceOrderRequest } | { kind: 'close'; position: Position } | { kind: 'cancel'; order: Order }

export default function HostMarketTerminal() {
  const { user } = useAuth()
  const connected = user?.broker === 'delta'
  const [products, setProducts] = useState(featured)
  const [symbol, setSymbol] = useState(featured[0].symbol)
  const [favorites, setFavorites] = useState(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('tradehook-terminal-watchlist') || 'null')
      if (Array.isArray(saved) && saved.every(item => typeof item === 'string')) return saved as string[]
    } catch { /* The default watchlist is available without storage. */ }
    return featured.map(item => item.symbol)
  })
  const [marketTab, setMarketTab] = useState<'Watchlist' | 'All'>('Watchlist')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [quotes, setQuotes] = useState<Record<string, Quote>>({})
  const [quoteTime, setQuoteTime] = useState<number>()
  const [quoteError, setQuoteError] = useState(false)
  const [ticketSnapshot, setTicketSnapshot] = useState<{ ticket: DeltaOrderTicket; at: number }>()
  const [account, setAccount] = useState<BrokerOverview>()
  const [accountError, setAccountError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [tab, setTab] = useState<'Positions' | 'Open orders' | 'Fills'>('Positions')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY')
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET')
  const [quantity, setQuantity] = useState('1')
  const [limit, setLimit] = useState('')
  const [action, setAction] = useState<Action>()
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const [notice, setNotice] = useState<{ error: boolean; text: string }>()

  useEffect(() => {
    let active = true
    getCryptoUniverse().then(rows => {
      if (active && rows.length) setProducts(Array.from(new Map([...featured, ...rows].map(row => [row.symbol, row])).values()))
    }).catch(() => {})
    return () => { active = false }
  }, [])

  const visible = products.filter(item => search.trim()
    ? (item.symbol + ' ' + item.label).toLowerCase().includes(search.trim().toLowerCase())
    : marketTab === 'All' || favorites.includes(item.symbol))
  const pageCount = Math.max(1, Math.ceil(visible.length / 6))
  const currentPage = Math.min(page, pageCount - 1)
  const marketRows = visible.slice(currentPage * 6, currentPage * 6 + 6)
  // The selected contract remains in the quote batch even when off the watchlist page.
  const quoteKeys = [...new Set([symbol, ...marketRows.map(item => item.symbol)])].map(marketKey).join(',')
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    setQuoteTime(undefined)
    setQuotes({})
    async function tick() {
      try {
        const rows = await getCryptoTickers(quoteKeys.split(','))
        if (active) {
          setQuotes(rows)
          setQuoteTime(Date.now())
          setQuoteError(!rows[marketKey(symbol)]?.last_price)
        }
      } catch {
        if (active) setQuoteError(true)
      } finally {
        if (active) timer = setTimeout(tick, 5000)
      }
    }
    void tick()
    return () => { active = false; clearTimeout(timer) }
  }, [quoteKeys, symbol])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    setTicketSnapshot(undefined)
    if (!connected) return
    async function refreshTicket() {
      try {
        const ticket = await getDeltaOrderTicket(symbol)
        if (active) setTicketSnapshot({ ticket, at: Date.now() })
      } catch {
        if (active) setTicketSnapshot(undefined)
      } finally {
        if (active) timer = setTimeout(refreshTicket, 4000)
      }
    }
    void refreshTicket()
    return () => { active = false; clearTimeout(timer) }
  }, [connected, symbol, user?.user_id])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    if (!connected) {
      setAccount(undefined)
      setAccountError('')
      return
    }
    async function loadAccount() {
      try {
        const next = await getBrokerOverview()
        if (active) {
          setAccount(next)
          setAccountError(next.cached || next.errors?.positions || next.errors?.orders || next.errors?.trades
            ? 'Some broker data is unavailable. Check the status of any outstanding orders.' : '')
        }
      } catch (error) {
        if (active) setAccountError(apiErrorInfo(error, 'Account data could not be refreshed.').message)
      } finally {
        if (active) timer = setTimeout(loadAccount, 15000)
      }
    }
    void loadAccount()
    return () => { active = false; clearTimeout(timer) }
  }, [connected, refresh, user?.user_id])

  function toggleFavorite(next: string) {
    const updated = favorites.includes(next) ? favorites.filter(item => item !== next) : [...favorites, next]
    setFavorites(updated)
    try { localStorage.setItem('tradehook-terminal-watchlist', JSON.stringify(updated)) } catch { /* Storage can be disabled. */ }
  }

  function selectSymbol(next: string) {
    if (next === symbol) return
    setSymbol(next)
    setLimit('')
    setSearch('')
  }

  function review(event: FormEvent) {
    event.preventDefault()
    if (!ticketReady || lock.current || Date.now() - (ticketSnapshot?.at ?? 0) > 12000) return
    const size = Number(quantity)
    const limitPrice = Number(limit)
    if (!Number.isSafeInteger(size) || size < 1 || (orderType === 'LIMIT' && (!Number.isFinite(limitPrice) || limitPrice <= 0))) return
    setAction({ kind: 'order', order: {
      symbol: marketKey(symbol), transaction_type: side, quantity: size, order_type: orderType,
      product: 'NRML', ...(orderType === 'LIMIT' ? { price: limitPrice } : {}),
      tag: 'th' + crypto.randomUUID().replace(/-/g, '').slice(0, 27),
    } })
  }

  async function submit() {
    if (!action || lock.current || !connected) return
    if (action.kind === 'order' && (!ticketReady || Date.now() - (ticketSnapshot?.at ?? 0) > 12000)) {
      setAction(undefined)
      setNotice({ error: true, text: 'Delta quote is unavailable or stale. Wait for a fresh quote and review the order again.' })
      return
    }
    lock.current = true
    setSaving(true)
    setNotice(undefined)
    try {
      if (action.kind === 'cancel') {
        await cancelOrder(action.order.order_id)
        setNotice({ error: false, text: 'Cancellation requested. Check open orders and fills for the final status.' })
      } else {
        const result = action.kind === 'order' ? await placeOrder(action.order) : await closePosition({
          symbol: marketKey(action.position.tradingsymbol), quantity: Math.abs(action.position.quantity),
          transaction_type: action.position.quantity > 0 ? 'SELL' : 'BUY', product: 'NRML', order_type: 'MARKET',
        })
        if (!result.order_id) throw new Error('Missing broker order reference')
        setNotice({ error: false, text: `Order ${result.order_id} submitted. Confirmed fills enter the subscriber copy queue.` })
        setTab(action.kind === 'order' && action.order.order_type === 'LIMIT' ? 'Open orders' : 'Fills')
      }
    } catch (error) {
      const detail = apiErrorInfo(error, 'Broker response could not be confirmed.')
      setNotice({ error: true, text: `${detail.message} Check open orders and fills before submitting again.` })
    } finally {
      setAction(undefined)
      setRefresh(value => value + 1)
      lock.current = false
      setSaving(false)
    }
  }

  const quote = quotes[marketKey(symbol)]
  const ticket = ticketSnapshot?.ticket.symbol === symbol ? ticketSnapshot.ticket : undefined
  const { bid, ask } = ticket ?? {}
  const quoteDigits = ticket?.tickSize.split('.')[1]?.replace(/0+$/, '').length ?? 0
  const estimatePrice = orderType === 'LIMIT' ? Number(limit) : side === 'BUY' ? ask : bid
  const assetUnits = ticket ? Number(quantity) * ticket.contractValue : 0
  const estimatedNotional = ticket?.linear && estimatePrice && assetUnits > 0 ? estimatePrice * assetUnits : undefined
  const selected = products.find(item => item.symbol === symbol)
  const match = (row: { tradingsymbol: string }) => !selectedOnly || marketKey(row.tradingsymbol) === marketKey(symbol)
  const positions = account?.positions.filter(match) ?? []
  const orders = account?.orders.filter(row => isPending(row) && match(row)) ?? []
  const fills = account?.trades.filter(match) ?? []
  const currency = account?.balances.currency || ''
  const balance = (value?: number) => typeof value === 'number' ? `${price(value)} ${currency}` : '—'
  const ticketReady = connected && !!ticket?.fresh && !!ticket?.tradable && !!(side === 'BUY' ? ask && ask > 0 : bid && bid > 0) && !saving
  const actionTitle = action?.kind === 'close' ? 'Review position close' : action?.kind === 'cancel' ? 'Cancel open order' : 'Review order'

  return <div className="market-terminal">
    <header className="terminal-heading">
      <div className="terminal-title"><CandlestickChart size={22} /><div><h1>Market terminal</h1><p>Host execution · Delta Exchange</p></div></div>
      <div className="terminal-heading-actions">
        <Link to="/dashboard#host-records">Copy activity <ArrowUpRight size={14} /></Link>
        <Link to="/account" className="terminal-connection" data-connected={connected}>{connected ? 'Delta connected' : 'Connect Delta'}</Link>
      </div>
    </header>

    <div className={`terminal-grid ${expanded ? 'terminal-expanded' : ''}`}>
      <aside className="terminal-panel terminal-watch">
        <h2>Markets</h2>
        <label className="terminal-search"><Search size={16} /><input aria-label="Search markets" placeholder="Search markets" value={search} onChange={event => { setPage(0); setSearch(event.target.value) }} /></label>
        <div className="terminal-tabs" aria-label="Market lists">
          {(['Watchlist', 'All'] as const).map(item => <button key={item} type="button" aria-pressed={marketTab === item} onClick={() => { setSearch(''); setPage(0); setMarketTab(item) }}>{item}</button>)}
        </div>
        <div className="terminal-list-caption"><span>Contract</span><span>Last</span></div>
        <div className="terminal-symbols">
          {marketRows.map(item => <div className="terminal-symbol" key={item.symbol} data-selected={item.symbol === symbol}>
            <button type="button" className="terminal-star" aria-label={`${favorites.includes(item.symbol) ? 'Remove' : 'Add'} ${item.symbol} ${favorites.includes(item.symbol) ? 'from' : 'to'} watchlist`} aria-pressed={favorites.includes(item.symbol)} onClick={() => toggleFavorite(item.symbol)}><Star size={15} /></button>
            <button type="button" className="terminal-symbol-select" aria-pressed={item.symbol === symbol} onClick={() => selectSymbol(item.symbol)}>
              <span><strong>{item.symbol}</strong><small>{item.label}</small></span><span>{price(quotes[marketKey(item.symbol)]?.last_price || undefined)}</span>
            </button>
          </div>)}
          {!visible.length && <p className="terminal-empty">{search ? 'No matching contracts.' : 'Add contracts from All to build your watchlist.'}</p>}
        </div>
        {pageCount > 1 && <div className="terminal-pages">
          <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
          <span>{currentPage + 1} / {pageCount}</span>
          <button type="button" disabled={currentPage === pageCount - 1} onClick={() => setPage(currentPage + 1)}>Next</button>
        </div>}
      </aside>

      <section className="terminal-panel terminal-chart" aria-label="Market chart">
        <div className="terminal-instrument">
          <div><h2>{symbol}</h2><p>{selected?.label || 'Delta perpetual'}</p></div>
          <div><strong className="terminal-last-price">{price(quote?.last_price || undefined)}</strong><p>{quoteError ? 'Quote unavailable' : quoteTime ? 'Delta India chart feed' : 'Loading quote'}</p></div>
          <dl className="terminal-ohlc">{(['open', 'high', 'low', 'close'] as const).map(key => <div key={key}><dt>{key} · 24h</dt><dd>{price(quote?.ohlc?.[key] || undefined)}</dd></div>)}</dl>
          <button type="button" className="terminal-icon" aria-label={expanded ? 'Restore chart layout' : 'Expand chart'} title={expanded ? 'Restore chart layout' : 'Expand chart'} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>
        </div>
        <ChartWithControls symbol={marketKey(symbol)} variant="dark" initialInterval="15minute" compactHeader collapsibleAnalysis height={expanded ? 550 : 440} liveLtp={!quoteError ? quote?.last_price : null} />
      </section>

      <aside className="terminal-panel terminal-ticket">
        <header><h2>Order ticket</h2><span>{symbol}</span></header>
        <form onSubmit={review}>
          <div className="terminal-sides" aria-label="Order side">
            <button type="button" data-side="sell" aria-pressed={side === 'SELL'} onClick={() => setSide('SELL')}>Sell <strong>{price(bid, quoteDigits)}</strong><small>Bid {ticket?.quoteCurrency}</small></button>
            <button type="button" data-side="buy" aria-pressed={side === 'BUY'} onClick={() => setSide('BUY')}>Buy <strong>{price(ask, quoteDigits)}</strong><small>Ask {ticket?.quoteCurrency}</small></button>
          </div>
          <div className="terminal-tabs" aria-label="Order type">
            <button type="button" aria-pressed={orderType === 'MARKET'} onClick={() => setOrderType('MARKET')}>Market</button>
            <button type="button" aria-pressed={orderType === 'LIMIT'} onClick={() => setOrderType('LIMIT')}>Limit</button>
          </div>
          <label className="terminal-field">Quantity <span>Lots (contracts)</span><input required type="number" min="1" step="1" value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
          {orderType === 'LIMIT' && <label className="terminal-field">Limit price <span>{ticket?.quoteCurrency || 'Quote currency'}</span><input required type="number" min={ticket?.tickSize || '0'} step={ticket?.tickSize || 'any'} value={limit} onChange={event => setLimit(event.target.value)} /></label>}
          <dl className="terminal-ticket-details">
            {ticket && <div><dt>Size per lot</dt><dd>{price(ticket.contractValue)} {ticket.contractUnitCurrency}</dd></div>}
            {ticket && <div><dt>Price increment</dt><dd>{ticket.tickSize} {ticket.quoteCurrency}</dd></div>}
            {estimatedNotional !== undefined && <div><dt>Estimated notional</dt><dd>{price(estimatedNotional, 4)} {ticket?.quoteCurrency}</dd></div>}
            <div><dt>Available balance</dt><dd>{balance(account?.errors?.margins || account?.cached ? undefined : account?.balances.available)}</dd></div>
            <div><dt>Time in force</dt><dd>{orderType === 'LIMIT' ? 'Good till canceled' : 'Market execution'}</dd></div>
          </dl>
          {connected ? <button className="terminal-primary" type="submit" data-side={side.toLowerCase()} disabled={!ticketReady}>Review {side.toLowerCase()} order</button>
            : <Link className="terminal-primary" to="/account">Connect Delta to trade</Link>}
          <p className="terminal-ticket-note">{connected && !ticketReady && !saving ? ticket && !ticket.tradable ? 'This Delta contract is not open for trading.' : 'Waiting for a current quote from your Delta account.' : 'Confirmed fills are sent to eligible subscribers according to their copy settings.'}</p>
        </form>
      </aside>

      <section className="terminal-panel terminal-records" aria-label="Broker trading activity">
        <div className="terminal-records-head">
          <div className="terminal-tabs" aria-label="Trading records">
            {(['Positions', 'Open orders', 'Fills'] as const).map(item => <button type="button" key={item} aria-pressed={item === tab} onClick={() => setTab(item)}>{item}{item === 'Positions' ? ` (${positions.length})` : item === 'Open orders' ? ` (${orders.length})` : ''}</button>)}
          </div>
          <label><input type="checkbox" checked={selectedOnly} onChange={event => setSelectedOnly(event.target.checked)} /> Selected contract only</label>
          <button className="terminal-icon" type="button" aria-label="Refresh broker data" title="Refresh broker data" disabled={!connected} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={16} /></button>
        </div>
        {notice && <p className="terminal-message" role={notice.error ? 'alert' : 'status'} data-error={notice.error}>{notice.text}</p>}
        {accountError && <p className="terminal-message" role="status" data-error="true">{accountError}</p>}
        <div className="terminal-table-scroll">
          <table>
            <thead><tr>{(tab === 'Positions' ? ['Contract', 'Side', 'Contracts', 'Entry', 'Mark', 'Open P&L', 'Action']
              : ['Contract', 'Side', 'Contracts', tab === 'Fills' ? 'Fill price' : 'Limit price', 'Status', 'Order ID', ...(tab === 'Open orders' ? ['Action'] : [])]).map(item => <th scope="col" key={item}>{item}</th>)}</tr></thead>
            <tbody>
              {tab === 'Positions' && positions.map(row => <tr key={row.tradingsymbol}>
                <td><button type="button" onClick={() => selectSymbol(row.tradingsymbol)}>{row.tradingsymbol}</button></td>
                <td data-side={row.quantity > 0 ? 'buy' : 'sell'}>{row.quantity > 0 ? 'Long' : 'Short'}</td>
                <td>{Math.abs(row.quantity)}</td><td>{price(row.average_price)}</td><td>{price(row.last_price || undefined)}</td><td>{balance(row.unrealized_pnl)}</td>
                <td><button type="button" disabled={!connected || !!account?.cached || !!accountError || saving} onClick={() => setAction({ kind: 'close', position: row })}>Close</button></td>
              </tr>)}
              {tab === 'Open orders' && orders.map(row => <tr key={row.order_id}>
                <td>{row.tradingsymbol}</td><td data-side={row.transaction_type.toLowerCase()}>{row.transaction_type}</td><td>{row.filled_quantity} / {row.quantity}</td>
                <td>{price(row.limit_price ? Number(row.limit_price) : undefined)}</td><td>{row.status}</td><td>{row.order_id}</td>
                <td><button type="button" disabled={!connected || !!account?.cached || !!accountError || saving} onClick={() => setAction({ kind: 'cancel', order: row })}>Cancel</button></td>
              </tr>)}
              {tab === 'Fills' && fills.map((row, index) => <tr key={row.trade_id || `${row.order_id}-${index}`}><td>{row.tradingsymbol}</td><td data-side={row.transaction_type.toLowerCase()}>{row.transaction_type}</td><td>{row.filled_quantity}</td><td>{price(row.average_price)}{row.currency ? ` ${row.currency}` : ''}</td><td>{row.status}</td><td>{row.order_id}</td></tr>)}
              {!(tab === 'Positions' ? positions.length : tab === 'Open orders' ? orders.length : fills.length) && <tr><td colSpan={7} className="terminal-empty">{!connected ? 'Connect Delta to see your trading activity.' : accountError ? 'Broker activity could not be confirmed.' : !account ? 'Loading broker activity…' : `No ${tab.toLowerCase()} to show.`}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="terminal-panel terminal-assets"><h2>Account</h2><dl className="terminal-ticket-details">
        <div><dt>Equity</dt><dd>{balance(account?.errors?.margins ? undefined : account?.balances.equity)}</dd></div>
        <div><dt>Available</dt><dd>{balance(account?.errors?.margins ? undefined : account?.balances.available)}</dd></div>
        <div><dt>Open P&L</dt><dd>{balance(account?.errors?.positions ? undefined : account?.pnl.unrealized)}</dd></div>
      </dl>{account?.cached && <p className="terminal-ticket-note">Last saved broker snapshot</p>}</section>
    </div>

    <Modal title={actionTitle} open={!!action} onClose={() => { if (!lock.current) setAction(undefined) }}>
      {action?.kind === 'order' && <p>{action.order.transaction_type === 'BUY' ? 'Buy' : 'Sell'} <strong>{action.order.quantity} {action.order.symbol.replace('DELTA:', '')}</strong> contracts {action.order.price ? `at a limit of ${price(action.order.price, quoteDigits)} ${ticket?.quoteCurrency ?? ''}` : 'at market price'} on your connected Delta account.</p>}
      {action?.kind === 'close' && <p>Close <strong>{Math.abs(action.position.quantity)} {action.position.tradingsymbol}</strong> contracts at market price. This order can only reduce the position.</p>}
      {action?.kind === 'cancel' && <p>Cancel the remaining quantity of <strong>{action.order.tradingsymbol}</strong> order {action.order.order_id}. Any fills already made will remain.</p>}
      <div className="terminal-confirm"><button type="button" disabled={saving} onClick={() => setAction(undefined)}>Back</button><button className="terminal-primary" type="button" disabled={saving || !connected} onClick={() => void submit()}>{saving ? 'Sending…' : action?.kind === 'cancel' ? 'Confirm cancellation' : action?.kind === 'close' ? 'Confirm close' : 'Submit order'}</button></div>
    </Modal>
  </div>
}
