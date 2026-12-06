import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ColorType, createChart } from 'lightweight-charts'
import { RefreshCw } from 'lucide-react'
import { getTradeLedger, syncTradeLedger, type TradeLedgerOverview } from '../api/follower'
import { useAuth } from '../hooks/useAuth'
import './HostDashboard.css'

const dateLabel = (value: string) => new Date(value).toLocaleString()
const money = (value: number, currency: string) =>
  `${currency} ${value.toLocaleString(undefined, { maximumFractionDigits: 4 })}`
const amountByCurrency = (rows: { currency: string; value: number }[]) => {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.value)
  return [...totals].map(([currency, value]) => money(value, currency)).join(' · ') || '—'
}

function OutcomeChart({ points }: { points: { time: string; value: number }[] }) {
  const chartElement = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!chartElement.current || !points.length) return
    const chart = createChart(chartElement.current, {
      autoSize: true, height: 240,
      layout: { background: { type: ColorType.Solid, color: '#fff' }, textColor: '#52655b', fontFamily: 'Inter Variable, Inter, sans-serif' },
      grid: { vertLines: { visible: false }, horzLines: { color: '#e9efeb' } },
      rightPriceScale: { borderColor: '#d9e3dd' }, timeScale: { borderColor: '#d9e3dd' },
    })
    chart.addHistogramSeries({ priceFormat: { type: 'price', precision: 4, minMove: .0001 } })
      .setData(points.map(point => ({ ...point, color: point.value < 0 ? '#bd3450' : '#2F7BF5' })))
    chart.timeScale().fitContent()
    return () => chart.remove()
  }, [points])
  return points.length > 0
    ? <div ref={chartElement} className="h-60 min-w-0" role="img" aria-label="Daily net results for fully closed copies. Exact values are listed below." />
    : <div className="host-empty">No fully closed copies with recorded P&amp;L in this selection.</div>
}

export default function SubscriberPerformancePage() {
  const { user } = useAuth()
  const connected = Boolean(user?.broker || user?.broker_linked)
  const [ledger, setLedger] = useState<TradeLedgerOverview | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'LIVE' | 'PAPER'>('PAPER')
  const [days, setDays] = useState(30)
  const [selectedCurrency, setSelectedCurrency] = useState('')

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        let next: TradeLedgerOverview
        if (connected) {
          try { next = await syncTradeLedger() }
          catch {
            if (active) setError('Broker sync failed. Showing the latest saved records.')
            next = await getTradeLedger()
          }
        } else {
          next = await getTradeLedger()
        }
        if (active) setLedger(next)
      } catch {
        if (active) setError('Performance records could not be refreshed.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [connected, refresh, user?.user_id])

  const openPositions = ledger?.positions.filter(row => row.status === 'OPEN') ?? []
  const fills = ledger?.fills ?? []
  const outcomes = useMemo(() => (ledger?.copyEvents ?? []).flatMap(event => {
    const time = Date.parse(event.closed_at ?? '')
    if (event.execution_mode !== mode || event.signal_kind !== 'OPEN' || !event.currency || !Number.isFinite(time)
      || typeof event.total_pnl !== 'number' || !Number.isFinite(event.total_pnl) || !(event.filled_quantity && event.filled_quantity > 0)) return []
    if (time < Date.now() - days * 86400000) return []
    return [{ event, time, pnl: event.total_pnl }]
  }).sort((a, b) => b.time - a.time), [ledger, mode, days])
  const currencies = Array.from(new Set(outcomes.map(row => row.event.currency!))).sort()
  const currency = currencies.includes(selectedCurrency) ? selectedCurrency : currencies[0] ?? ''
  const closed = outcomes.filter(row => row.event.currency === currency)
  const gains = closed.filter(row => row.pnl > 0)
  const losses = closed.filter(row => row.pnl < 0)
  const net = closed.reduce((sum, row) => sum + row.pnl, 0)
  const points = useMemo(() => {
    const totals = new Map<string, number>()
    for (const row of outcomes) {
      if (row.event.currency !== currency) continue
      const day = new Date(row.time).toISOString().slice(0, 10)
      totals.set(day, (totals.get(day) ?? 0) + row.pnl)
    }
    return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([time, value]) => ({ time, value }))
  }, [outcomes, currency])

  return <div className="host-dashboard space-y-5" aria-busy={loading}>
    <header className="host-intro">
      <div><p className="host-eyebrow">SUBSCRIBER</p><h1>Account performance</h1>
        <p>Review broker activity and see how your closed copies performed.</p></div>
      <div className="host-actions"><Link className="host-button secondary" to="/trades">My trades</Link>
        <button className="host-button" disabled={loading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={16} />{loading ? 'Refreshing…' : 'Refresh data'}</button></div>
    </header>
    {error && <div className="host-notice error" role="alert">{error}</div>}
    {!connected && <div className="host-notice">Connect a broker to pull in positions and fills. <Link className="underline" to="/account">Broker settings</Link></div>}
    <section className="host-panel">
      <div className="host-panel-heading"><h2>Broker activity</h2><span>Latest saved snapshot</span></div>
      <div className="host-metrics p-3">
        <article className="host-metric"><p>Open positions</p><strong>{ledger ? openPositions.length : '—'}</strong></article>
        <article className="host-metric"><p>Unrealized P&amp;L</p><strong>{amountByCurrency(openPositions.map(row => ({ currency: row.currency, value: row.unrealized_pnl })))}</strong></article>
        <article className="host-metric"><p>Realized P&amp;L on open positions</p><strong>{amountByCurrency(openPositions.map(row => ({ currency: row.currency, value: row.realized_pnl })))}</strong><small>Broker snapshot, not account lifetime P&amp;L</small></article>
        <article className="host-metric"><p>Recorded broker fills</p><strong>{ledger ? fills.length : '—'}</strong><small>Up to 500 recent fills, including live copies</small></article>
      </div>
      <div className="host-table-scroll"><table className="host-table">
        <thead><tr>{['Filled at', 'Symbol', 'Source', 'Side', 'Quantity', 'Fill price'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{fills.slice(0, 10).map(row => <tr key={row.id}>
          <td>{row.executed_at ? dateLabel(row.executed_at) : '—'}</td><td>{row.symbol}</td><td>{row.source === 'COPY' ? 'Live copy' : 'Broker'}</td><td>{row.side}</td><td>{row.quantity}</td><td>{money(row.execution_price, row.currency)}</td>
        </tr>)}{!fills.length && <tr><td colSpan={6}>{loading ? 'Loading recent fills…' : 'No broker fills recorded.'}</td></tr>}</tbody>
      </table></div>
    </section>
    <section className="host-panel">
      <div className="host-panel-heading"><h2>Closed copy performance</h2></div>
      <div className="flex flex-wrap items-end gap-4 px-4 pb-4">
        <label className="grid gap-1">Execution<select className="rounded border border-slate-300 p-2" value={mode} onChange={event => setMode(event.target.value === 'LIVE' ? 'LIVE' : 'PAPER')}><option value="PAPER">Paper simulation</option><option value="LIVE">Live copy</option></select></label>
        <label className="grid gap-1">Period<select className="rounded border border-slate-300 p-2" value={days} onChange={event => setDays(Number(event.target.value))}>{[7, 30, 90].map(value => <option value={value} key={value}>Last {value} days</option>)}</select></label>
        {currencies.length > 1 && <label className="grid gap-1">Currency<select className="rounded border border-slate-300 p-2" value={currency} onChange={event => setSelectedCurrency(event.target.value)}>{currencies.map(value => <option key={value}>{value}</option>)}</select></label>}
      </div>
      <div className="host-metrics px-3">
        <article className="host-metric"><p>Net result</p><strong className={net < 0 ? 'host-negative' : 'host-positive'}>{closed.length ? money(net, currency) : '—'}</strong></article>
        <article className="host-metric"><p>Profitable copies</p><strong>{closed.length ? money(gains.reduce((sum, row) => sum + row.pnl, 0), currency) : '—'}</strong></article>
        <article className="host-metric"><p>Losing copies</p><strong>{closed.length ? money(losses.reduce((sum, row) => sum + row.pnl, 0), currency) : '—'}</strong></article>
        <article className="host-metric"><p>Closed copies</p><strong>{ledger ? closed.length : '—'}</strong><small>{gains.length} profitable · {losses.length} losing</small></article>
      </div>
      <div className="px-4 py-3"><h3 className="mb-2 font-semibold">Daily net result {currency && `· ${currency}`}</h3><OutcomeChart points={points} />
        <p className="mt-2 text-xs text-slate-600">Grouped by closing date in UTC from the latest 200 copy events. Includes fully closed copies only. {mode === 'PAPER' ? 'Paper results exclude fees and funding.' : 'Live results include recorded copy fees and may also appear in your broker records.'}</p>
      </div>
      {closed.length > 0 && <div className="host-table-scroll"><table className="host-table">
        <thead><tr>{['Closed at', 'Host', 'Symbol', 'Side', 'Net result'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{closed.map(({ event, pnl }) => <tr key={event.id}><td>{dateLabel(event.closed_at!)}</td><td>{event.host_name || 'Host'}</td><td>{event.copy_symbol}</td><td>{event.transaction_type}</td><td className={pnl < 0 ? 'host-negative' : 'host-positive'}>{money(pnl, currency)}</td></tr>)}</tbody>
      </table></div>}
    </section>
  </div>
}
