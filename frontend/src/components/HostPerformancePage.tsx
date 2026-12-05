import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3, CalendarDays,
  ChevronLeft, ChevronRight, CircleDollarSign, Database, Download, Gauge, LineChart, RefreshCw, ShieldCheck,
  Target, TrendingDown, Wallet,
} from 'lucide-react'
import { ColorType, createChart } from 'lightweight-charts'
import {
  getHostPerformance, syncHostTrades, type HostPerformanceOverview,
} from '../api/social'
import { apiErrorInfo, type ApiErrorInfo } from '../api/errors'
import { useAuth } from '../hooks/useAuth'
import './HostPerformancePage.css'

const periods = [7, 30, 90, 365] as const
type ChartMode = 'equity' | 'cumulative' | 'daily' | 'drawdown'

function formatMoney(value: number | null | undefined, currency = 'USD') {
  if (value == null) return 'N/A'
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency, maximumFractionDigits: 2,
  }).format(value)
}

function formatMetric(value: number | null | undefined, suffix = '', digits = 1) {
  return value == null ? 'N/A' : `${value.toFixed(digits)}${suffix}`
}

function PerformanceChart({ data, mode }: { data: HostPerformanceOverview['chart']; mode: ChartMode }) {
  const ref = useRef<HTMLDivElement>(null)
  const points = useMemo(() => data.filter(point => mode !== 'equity' || point.equity != null), [data, mode])

  useEffect(() => {
    if (!ref.current || !points.length) return
    const chart = createChart(ref.current, {
      width: ref.current.clientWidth,
      height: 270,
      layout: { background: { type: ColorType.Solid, color: '#ffffff' }, textColor: '#71809b', fontFamily: 'Avenir Next, ui-sans-serif, sans-serif', fontSize: 11 },
      grid: { vertLines: { color: '#eef2f7' }, horzLines: { color: '#eef2f7' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, rightOffset: 1 },
      crosshair: { vertLine: { color: '#8aaaf0', labelBackgroundColor: '#145cff' }, horzLine: { color: '#8aaaf0', labelBackgroundColor: '#145cff' } },
    })
    if (mode === 'daily') {
      chart.addHistogramSeries({ priceLineVisible: false, lastValueVisible: true }).setData(points.map(point => ({
        time: point.date,
        value: point.dailyPnl,
        color: point.dailyPnl >= 0 ? '#0aa878' : '#e5485d',
      })))
    } else {
      const negative = mode === 'drawdown'
      const series = chart.addAreaSeries({
        lineColor: negative ? '#e5485d' : '#145cff',
        topColor: negative ? 'rgba(229,72,93,.05)' : 'rgba(20,92,255,.24)',
        bottomColor: negative ? 'rgba(229,72,93,.22)' : 'rgba(20,92,255,.02)',
        lineWidth: 2,
        priceLineVisible: false,
      })
      series.setData(points.map(point => ({
        time: point.date,
        value: mode === 'equity' ? point.equity! : mode === 'drawdown' ? point.drawdown : point.cumulativePnl,
      })))
    }
    chart.timeScale().fitContent()
    const observer = new ResizeObserver(() => {
      if (ref.current) chart.applyOptions({ width: ref.current.clientWidth })
    })
    observer.observe(ref.current)
    return () => { observer.disconnect(); chart.remove() }
  }, [mode, points])

  return <div className="performance-chart" ref={ref} role="img" aria-label={`${mode} performance chart`}>
    {!points.length && <div className="performance-empty"><LineChart size={30} /><strong>No {mode} history yet</strong><span>Sync Delta to begin the compact daily record.</span></div>}
  </div>
}

export default function HostPerformancePage() {
  const { user } = useAuth()
  const [period, setPeriod] = useState<(typeof periods)[number]>(30)
  const [chartMode, setChartMode] = useState<ChartMode>('cumulative')
  const [tradePage, setTradePage] = useState(1)
  const [data, setData] = useState<HostPerformanceOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<ApiErrorInfo | null>(null)
  const [message, setMessage] = useState('')
  const connected = Boolean(user?.broker || user?.broker_linked)

  const load = useCallback(async (days: number, page: number) => {
    setLoading(true)
    try {
      const next = await getHostPerformance(days, page, 10)
      setData(next)
      if (next.pagination.page !== page) setTradePage(next.pagination.page)
      setError(null)
    }
    catch (err) { setError(apiErrorInfo(err, 'Performance data could not be loaded. Try again shortly.')) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { void load(period, tradePage) }, [load, period, tradePage])

  async function sync() {
    if (syncing) return
    setSyncing(true); setError(null); setMessage('')
    try {
      const result = await syncHostTrades()
      await load(period, tradePage)
      setMessage(result.newHostTrades
        ? `${result.newHostTrades} new fills imported. Delta performance aggregates are current.`
        : 'Delta balances, positions and performance aggregates are current.')
    } catch (err) { setError(apiErrorInfo(err, 'Delta sync failed. Verify the broker connection and retry.')) }
    finally { setSyncing(false) }
  }

  function exportCsv() {
    if (!data) return
    const rows = [
      ['Date', 'Symbol', 'Side', 'Quantity', 'Entry price', 'Exit price', 'Gross P&L', 'Fees', 'Net P&L'],
      ...data.recentTrades.map(trade => [trade.date, trade.symbol, trade.side || '', trade.quantity, trade.entryPrice, trade.exitPrice, trade.realizedPnl, trade.fees, trade.netPnl]),
    ]
    const csv = rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = `tradehook-host-performance-${period}d-page-${tradePage}.csv`; anchor.click()
    URL.revokeObjectURL(url)
  }

  const currency = data?.summary.currency || 'USD'
  const summary = data?.summary
  const totalBreakdown = data?.breakdown.reduce((sum, item) => sum + Math.abs(item.pnl), 0) || 0
  let breakdownAngle = 0
  const breakdownColors = ['#f5a524', '#2165ff', '#7b61e8', '#08a979', '#ef5265', '#94a3b8']
  const breakdown = (data?.breakdown || []).slice(0, 6)
  const donut = breakdown.map((item, index) => {
    const start = breakdownAngle
    breakdownAngle += totalBreakdown ? Math.abs(item.pnl) / totalBreakdown * 100 : 0
    return `${breakdownColors[index]} ${start}% ${breakdownAngle}%`
  }).join(', ')
  const maxMonth = Math.max(...(data?.monthly.map(item => Math.abs(item.pnl)) || [0]), 1)
  const metricItems = [
    { label: 'Total P&L', value: formatMoney(summary?.totalPnl, currency), note: 'Net closed + current open', icon: CircleDollarSign, tone: (summary?.totalPnl || 0) < 0 ? 'negative' : 'positive' },
    { label: 'Win rate', value: formatMetric(summary?.winRate, '%'), note: summary?.closedTrades ? `${summary.winningTrades} wins / ${summary.losingTrades} losses` : 'Needs closed Delta outcomes', icon: Target },
    { label: 'Closed outcomes', value: summary ? summary.closedTrades.toLocaleString() : 'N/A', note: `${period}-day broker window`, icon: BarChart3 },
    { label: 'Profit factor', value: formatMetric(summary?.profitFactor, '', 2), note: 'Gross wins / gross losses', icon: Gauge },
    { label: 'Avg. win / loss', value: `${formatMoney(summary?.averageWin, currency)} / ${formatMoney(summary?.averageLoss, currency)}`, note: 'After mapped commissions', icon: Activity },
    { label: 'Max drawdown', value: formatMetric(summary?.maxDrawdownPct, '%'), note: data?.dataQuality.equityHistoryAvailable ? 'From daily equity snapshots' : 'Builds from daily syncs', icon: TrendingDown },
  ]

  return <div className="performance-page" aria-busy={loading}>
    <header className="performance-header">
      <div><p className="performance-eyebrow">HOST / PERFORMANCE</p><h1>Performance analytics</h1><p>Broker-sourced P&L, compact daily history, and outcomes your followers can trust.</p></div>
      <div className="performance-header-actions">
        <div className="performance-period" aria-label="Reporting period"><CalendarDays size={16} />{periods.map(value => <button key={value} aria-pressed={period === value} onClick={() => { setTradePage(1); setPeriod(value) }}>{value === 365 ? '1Y' : `${value}D`}</button>)}</div>
        <button className="performance-button secondary" onClick={exportCsv} disabled={!data?.recentTrades.length} title="Export the visible trade-history page"><Download size={17} />Export page</button>
        <button className="performance-button" onClick={sync} disabled={!connected || syncing}><RefreshCw size={17} className={syncing ? 'performance-spin' : ''} />{syncing ? 'Syncing' : 'Sync Delta'}</button>
      </div>
    </header>

    <nav className="performance-tabs" aria-label="Performance sections">
      <a href="#overview"><BarChart3 size={16} />Overview</a>
      <a href="#history"><Wallet size={16} />Trade history</a>
      <a href="#risk"><ShieldCheck size={16} />Risk & drawdown</a>
      <a href="#monthly"><CalendarDays size={16} />Monthly reports</a>
    </nav>

    {error && <div className="performance-notice error" role="alert"><span>{error.message}{error.reference && !error.message.includes(error.reference) ? <small>Reference: {error.reference}</small> : null}</span><div>{error.action && ['CONNECT_BROKER', 'RECONNECT_BROKER', 'UPDATE_BROKER_KEY'].includes(error.action) && <Link to="/account">Broker settings</Link>}<button onClick={() => error.code?.startsWith('BROKER_') ? void sync() : void load(period, tradePage)}>Retry</button></div></div>}
    {message && <div className="performance-notice" role="status">{message}<button onClick={() => setMessage('')}>Dismiss</button></div>}
    {!connected && <div className="performance-notice warning"><span>Connect Delta to build a verified host performance record.</span><Link to="/account">Open broker settings <ArrowRight size={14} /></Link></div>}

    <section className="performance-source" aria-label="Data source">
      <span className="performance-source-icon"><Database size={19} /></span>
      <div><strong>Delta live is the source of truth</strong><p>Equity and open P&L come from live balances and positions. Closed outcomes come from Delta wallet cashflows with commissions mapped by fill ID.</p></div>
      <span className="performance-status"><i />{data?.dataQuality.lastSyncedAt ? 'Verified sync' : 'Awaiting first sync'}</span>
      <time>{data?.dataQuality.lastSyncedAt ? new Date(data.dataQuality.lastSyncedAt).toLocaleString() : ''}</time>
    </section>

    <section className="performance-metrics" id="overview" aria-label="Performance overview">
      {metricItems.map(item => <article key={item.label} className="performance-metric"><p><item.icon size={17} />{item.label}</p><strong className={loading ? 'performance-skeleton' : item.tone ? `performance-${item.tone}` : ''}>{loading ? '' : item.value}</strong><small>{item.note}</small></article>)}
    </section>

    <div className="performance-primary-grid">
      <section className="performance-panel performance-equity">
        <div className="performance-panel-heading"><div><h2>Broker P&amp;L curve</h2><p>{chartMode === 'equity' ? 'Exact stored Delta balance snapshots' : chartMode === 'daily' ? 'Delta cashflow + funding - commissions' : chartMode === 'drawdown' ? 'Peak-to-trough closed P&L drawdown' : 'Cumulative Delta net closed P&L'}</p></div><div className="performance-chart-modes">{(['equity', 'cumulative', 'daily', 'drawdown'] as ChartMode[]).map(mode => <button key={mode} aria-pressed={chartMode === mode} onClick={() => setChartMode(mode)}>{mode === 'cumulative' ? 'Cumulative P&L' : mode === 'daily' ? 'Daily P&L' : mode[0].toUpperCase() + mode.slice(1)}</button>)}</div></div>
        <PerformanceChart data={data?.chart || []} mode={chartMode} />
        <div className="performance-chart-footer"><div><span>Account equity</span><strong>{formatMoney(summary?.equity, currency)}</strong></div><div><span>Available balance</span><strong>{formatMoney(summary?.availableBalance, currency)}</strong></div><div><span>Realized, {period}D</span><strong className={(summary?.realizedPnl || 0) < 0 ? 'performance-negative' : 'performance-positive'}>{formatMoney(summary?.realizedPnl, currency)}</strong></div><div><span>Open P&L</span><strong className={(summary?.unrealizedPnl || 0) < 0 ? 'performance-negative' : 'performance-positive'}>{formatMoney(summary?.unrealizedPnl, currency)}</strong></div></div>
      </section>

      <section className="performance-panel performance-breakdown">
        <div className="performance-panel-heading"><div><h2>Outcome breakdown</h2><p>By instrument in this period</p></div></div>
        {breakdown.length ? <div className="performance-donut-layout"><div className="performance-donut" style={{ background: `conic-gradient(${donut})` }}><div><strong>{formatMoney(summary?.realizedPnl, currency)}</strong><span>Net closed P&L</span></div></div><ul>{breakdown.map((item, index) => <li key={item.symbol}><i style={{ background: breakdownColors[index] }} /><span>{item.symbol}<small>{item.trades} outcomes</small></span><strong className={item.pnl < 0 ? 'performance-negative' : 'performance-positive'}>{formatMoney(item.pnl, currency)}</strong></li>)}</ul></div> : <div className="performance-empty"><Target size={30} /><strong>No closed outcomes</strong><span>Instrument attribution appears after Delta reports a position cashflow.</span></div>}
      </section>
    </div>

    <section className="performance-insight-strip" id="risk">
      <article><span className="performance-insight-icon positive"><ArrowUpRight size={18} /></span><p>Best outcome<small>{data?.recentTrades.length ? data.recentTrades.find(trade => trade.netPnl === summary?.bestTrade)?.symbol || 'Recent window' : 'No outcome yet'}</small></p><strong className="performance-positive">{formatMoney(summary?.bestTrade, currency)}</strong></article>
      <article><span className="performance-insight-icon negative"><ArrowDownRight size={18} /></span><p>Worst outcome<small>{data?.recentTrades.length ? data.recentTrades.find(trade => trade.netPnl === summary?.worstTrade)?.symbol || 'Recent window' : 'No outcome yet'}</small></p><strong className="performance-negative">{formatMoney(summary?.worstTrade, currency)}</strong></article>
      <article><span className="performance-insight-icon"><Wallet size={18} /></span><p>Largest open position<small>Current notional</small></p><strong>{formatMoney(summary?.largestPosition, currency)}</strong></article>
      <article><span className="performance-insight-icon"><CircleDollarSign size={18} /></span><p>Trading costs<small>Commission in period</small></p><strong>{formatMoney(summary?.fees, currency)}</strong></article>
      <article><span className="performance-insight-icon"><Activity size={18} /></span><p>Funding<small>Broker wallet adjustments</small></p><strong className={(summary?.funding || 0) < 0 ? 'performance-negative' : 'performance-positive'}>{formatMoney(summary?.funding, currency)}</strong></article>
    </section>

    <div className="performance-lower-grid">
      <section className="performance-panel" id="history">
        <div className="performance-panel-heading"><div><h2>Recent closed outcomes</h2><p>Normalized from Delta wallet cashflows; capped at {data?.dataQuality.recentOutcomeLimit || 150} rows</p></div><span className="performance-record-count">{data?.recentTrades.length || 0} shown</span></div>
        <div className="performance-table-scroll"><table className="performance-table"><thead><tr>{['Date', 'Instrument', 'Side', 'Qty', 'Entry', 'Exit', 'Gross P&L', 'Fees', 'Net P&L'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data?.recentTrades.map(trade => <tr key={trade.id}><td><time dateTime={trade.date}>{new Date(trade.date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></td><td><Link to={`/chart/${encodeURIComponent(trade.symbol)}`}>{trade.symbol}</Link></td><td><span className={`performance-side ${(trade.side || '').toLowerCase()}`}>{trade.side || 'N/A'}</span></td><td>{trade.quantity}</td><td>{formatMoney(trade.entryPrice, trade.currency)}</td><td>{formatMoney(trade.exitPrice, trade.currency)}</td><td className={trade.realizedPnl < 0 ? 'performance-negative' : 'performance-positive'}>{formatMoney(trade.realizedPnl, trade.currency)}</td><td>{formatMoney(trade.fees, trade.currency)}</td><td className={trade.netPnl < 0 ? 'performance-negative' : 'performance-positive'}><strong>{formatMoney(trade.netPnl, trade.currency)}</strong></td></tr>)}{!data?.recentTrades.length && <tr><td colSpan={9}><div className="performance-empty table"><Wallet size={26} /><strong>No closed Delta outcomes in this period</strong><span>Open positions remain visible on the Host desk.</span></div></td></tr>}</tbody></table></div>
        {(data?.pagination.totalPages || 0) > 1 && <div className="performance-pagination"><span>Showing {(data!.pagination.page - 1) * data!.pagination.pageSize + 1}-{Math.min(data!.pagination.page * data!.pagination.pageSize, data!.pagination.totalItems)} of {data!.pagination.totalItems}</span><div><button aria-label="Previous trade page" disabled={data!.pagination.page <= 1 || loading} onClick={() => setTradePage(page => Math.max(1, page - 1))}><ChevronLeft size={15} /></button><strong>Page {data!.pagination.page} of {data!.pagination.totalPages}</strong><button aria-label="Next trade page" disabled={data!.pagination.page >= data!.pagination.totalPages || loading} onClick={() => setTradePage(page => page + 1)}><ChevronRight size={15} /></button></div></div>}
      </section>

      <aside className="performance-side-stack" id="monthly">
        <section className="performance-panel performance-monthly"><div className="performance-panel-heading"><div><h2>Monthly performance</h2><p>Net closed P&L</p></div></div><div className="performance-bars">{data?.monthly.map(item => <div key={item.month}><span className={item.pnl < 0 ? 'negative' : ''} style={{ height: `${Math.max(Math.abs(item.pnl) / maxMonth * 88, item.pnl ? 8 : 2)}px` }} title={formatMoney(item.pnl, currency)} /><small>{new Date(`${item.month}-02`).toLocaleDateString(undefined, { month: 'short' })}</small></div>)}</div></section>
        <section className="performance-panel"><div className="performance-panel-heading"><div><h2>Outcome sessions</h2><p>UTC execution time</p></div></div><ul className="performance-session-list">{data?.sessions.map((session, index) => <li key={session.name}><i style={{ background: breakdownColors[index] }} /><span>{session.name}<small>{session.trades} outcomes</small></span><strong className={session.pnl < 0 ? 'performance-negative' : 'performance-positive'}>{formatMoney(session.pnl, currency)}</strong></li>)}{!data?.sessions.length && <li className="performance-muted">Session data appears with closed outcomes.</li>}</ul></section>
        <section className="performance-panel performance-storage-note"><Database size={20} /><div><h2>Compact by design</h2><p>PaisaKo stores one aggregate per day and only the latest outcome window. The complete ledger stays with Delta.</p></div></section>
      </aside>
    </div>
  </div>
}
