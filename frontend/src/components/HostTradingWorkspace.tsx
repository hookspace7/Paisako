import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BarChart3, Check, CircleHelp, Compass, Copy, List, PieChart, RefreshCw, ShieldCheck, Target, TrendingUp, UserRound, Users, Wallet } from 'lucide-react'
import { createChart, ColorType } from 'lightweight-charts'
import { getHostDesk, syncHostTrades, retriggerHostCopy, type CopyOverview } from '../api/social'
import { useAuth } from '../hooks/useAuth'
import './HostDashboard.css'

const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value)
const colors = ['#2F7BF5', '#08b879', '#8055ee', '#ff9a24', '#f4526c', '#96abc9']
const periods = ['7D', '30D', '90D', '1Y', 'All'] as const
type Period = typeof periods[number]

function PnlChart({ points }: { points: { date: string; pnl: number }[] }) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!container.current || !points.length) return
    const chart = createChart(container.current, {
      height: 195, width: container.current.clientWidth,
      layout: { background: { type: ColorType.Solid, color: '#ffffff' }, textColor: '#647594', fontFamily: 'Avenir Next, sans-serif', fontSize: 11 },
      grid: { vertLines: { color: '#f1f5fa' }, horzLines: { color: '#f1f5fa' } },
      rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false }, handleScroll: false, handleScale: false,
    })
    let value = 0
    chart.addAreaSeries({ lineColor: '#2F7BF5', topColor: '#2165ff40', bottomColor: '#2165ff03', lineWidth: 2, priceLineVisible: false }).setData(points.map(point => ({ time: point.date, value: value += point.pnl })))
    chart.timeScale().fitContent()
    const observer = new ResizeObserver(() => { if (container.current) chart.applyOptions({ width: container.current.clientWidth }) })
    observer.observe(container.current)
    return () => { observer.disconnect(); chart.remove() }
  }, [points])
  return <div className="host-chart" ref={container} role="img" aria-label="Cumulative realized profit and loss for the selected period">{!points.length && <div className="host-empty"><TrendingUp size={30} /><strong>No realized P&L in this period</strong><span>Recorded profit and loss will appear after broker sync.</span></div>}</div>
}

export default function HostTradingWorkspace() {
  const { user } = useAuth()
  const [overview, setOverview] = useState<CopyOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [period, setPeriod] = useState<Period>('30D')
  const [expandedActivity, setExpandedActivity] = useState(false)
  const [details, setDetails] = useState<'fills' | 'copies' | 'followers'>('fills')
  const syncLock = useRef(false)
  const [retriggering, setRetriggering] = useState(false)
  const retriggerLock = useRef(false)
  const requestIds = useRef(new Map<string, string>())
  async function retrigger(target: { trade_id?: string; symbol?: string; side?: string }) {
    if (retriggerLock.current) return
    retriggerLock.current = true
    setRetriggering(true); setError(''); setMessage('')
    const key = target.trade_id || `${target.symbol}:${target.side}`
    const request_id = requestIds.current.get(key) || crypto.randomUUID()
    requestIds.current.set(key, request_id)
    try {
      const result = await retriggerHostCopy({ ...target, request_id })
      requestIds.current.delete(key)
      setMessage(`${result.notified} followers notified with a fresh 5-minute manual approval window. ${result.excluded} existing copies excluded.`)
      await load()
    } catch (err) {
      const detail = (err as { response?: { data?: { detail?: unknown } } }).response?.data?.detail
      setError(typeof detail === 'string' ? detail : 'Could not retrigger copying. Retry to check the same request.')
    } finally { retriggerLock.current = false; setRetriggering(false) }
  }
  const connected = Boolean(user?.broker || user?.broker_linked)
  const load = useCallback(async () => {
    try { setOverview(await getHostDesk()); setError('') }
    catch { setError('Could not refresh the host desk. Check your connection and try again.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (!document.hidden && !syncLock.current) void load() }, 30000)
    return () => window.clearInterval(timer)
  }, [load])
  async function sync() {
    if (syncLock.current) return
    syncLock.current = true
    setSyncing(true); setMessage(''); setError('')
    try {
      const result = await syncHostTrades()
      setOverview(await getHostDesk())
      setMessage(result.stateChanged ? `Broker synced. ${result.newHostTrades} new fills; ${result.copyOrdersPrepared} copy orders prepared.` : 'Broker is up to date. No new fills detected.')
    } catch { setError('Broker sync failed. Check your broker connection and try again.') }
    finally { syncLock.current = false; setSyncing(false) }
  }
  async function share() {
    if (!overview?.host.username) return
    try { await navigator.clipboard.writeText(`${window.location.origin}/trader/${encodeURIComponent(overview.host.username)}`); setMessage('Your host profile link was copied.') }
    catch { setError('Could not copy the link. Open your profile to share its address.') }
  }
  const metrics = overview?.hostMetrics
  const followers = overview?.followers ?? []
  const trades = overview?.hostTrades ?? []
  const copies = overview?.copyEvents ?? []
  const positions = overview?.openPositions ?? []
  const profile = overview?.host.username ? `/trader/${encodeURIComponent(overview.host.username)}` : '/account'
  const steps = [
    { title: 'Broker connected', detail: connected ? `${user?.broker || 'Broker'} linked` : 'Connect your account', done: connected, to: '/broker-accounts' },
    { title: 'Host profile', detail: overview?.host.username ? 'Profile available' : 'Set up your profile', done: Boolean(overview?.host.username), to: profile },
    { title: 'Published fills', detail: trades.length ? 'Trades recorded' : 'Sync your first fills', done: Boolean(trades.length), to: '#host-records' },
    { title: 'First follower', detail: followers.length ? 'Your audience is growing' : 'Share your profile', done: followers.length > 0, to: '#host-records' },
  ]
  const progress = steps.filter(step => step.done).length * 25
  const points = useMemo(() => {
    const days = { '7D': 7, '30D': 30, '90D': 90, '1Y': 365, All: Infinity }[period]
    const cutoff = new Date()
    if (days !== Infinity) cutoff.setUTCDate(cutoff.getUTCDate() - days + 1)
    return (metrics?.dailyPnl ?? []).filter(point => days === Infinity || point.date >= cutoff.toISOString().slice(0, 10))
  }, [metrics?.dailyPnl, period])
  const distribution = metrics?.tradeDistribution ?? []
  const totalDistribution = distribution.reduce((sum, item) => sum + item.count, 0)
  const slices = distribution.length > 6 ? [...distribution.slice(0, 5), { symbol: 'Others', count: distribution.slice(5).reduce((sum, item) => sum + item.count, 0) }] : distribution
  let angle = 0
  const donut = slices.map((item, index) => { const start = angle; angle += item.count / totalDistribution * 100; return `${colors[index]} ${start}% ${angle}%` }).join(', ')
  const activity = [
    ...(overview?.lastBrokerSnapshotAt ? [{ id: 'sync', title: 'Broker snapshot captured', detail: 'Positions and account state refreshed', date: overview.lastBrokerSnapshotAt, icon: RefreshCw }] : []),
    ...trades.map(trade => ({ id: trade.id, title: 'Trade published', detail: `${trade.transaction_type} ${trade.quantity} ${trade.trade_symbol} at ${money(trade.average_price)}`, date: trade.detected_at, icon: TrendingUp })),
    ...followers.filter(follower => follower.created_at).map(follower => ({ id: follower.follower_user_id, title: 'New follower', detail: `${follower.display_name} started following you`, date: follower.created_at!, icon: Users })),
    ...copies.map(copy => ({ id: copy.id, title: `Copy ${copy.status.toLowerCase().replace(/_/g, ' ')}`, detail: `${copy.copy_symbol} - ${copy.follower_name || 'Subscriber'}`, date: copy.created_at, icon: Copy })),
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  const metricItems = [
    { label: 'Followers', value: String(followers.length || overview?.subscribers.active || 0), note: 'Your trading audience', icon: UserRound },
    { label: 'Recent copiers', value: String(new Set(copies.filter(copy => copy.status === 'EXECUTED' || copy.status === 'PAPER_EXECUTED').map(copy => copy.follower_user_id)).size), note: 'From latest 50 copy events', icon: Users },
    { label: 'Open P&L', value: money(overview?.profit?.openPnl ?? 0), note: `${positions.length} open positions`, icon: BarChart3 },
    { label: 'Realized P&L', value: money(overview?.profit?.realizedPnl ?? metrics?.realizedPnl ?? 0), note: 'Reported by broker', icon: PieChart },
    { label: 'Total profit', value: money(overview?.profit?.totalPnl ?? metrics?.realizedPnl ?? 0), note: 'Open + realized P&L', icon: TrendingUp },
    { label: 'Win rate', value: metrics && metrics.winningTrades + metrics.losingTrades > 0 ? `${metrics.winRate.toFixed(1)}%` : 'N/A', note: `${metrics?.winningTrades ?? 0} wins / ${metrics?.losingTrades ?? 0} losses`, icon: Target },
  ]
  return <div className="host-dashboard" aria-busy={loading}>
    <header className="host-intro">
      <div><p className="host-eyebrow">HOST DESK</p><h1>Turn your trading into opportunity.</h1><p>Grow your following, share your performance, and build your trading brand with PaisaKo.</p></div>
      <div className="host-actions"><Link className="host-button secondary" to="/markets"><Compass size={17} />Open market terminal</Link><button className="host-button" onClick={sync} disabled={syncing || !connected}><RefreshCw size={17} className={syncing ? 'host-spin' : ''} />{syncing ? 'Syncing...' : 'Sync now'}</button></div>
    </header>
    <div className="host-workflow">{[{ icon: UserRound, title: 'Connect a broker', text: 'Bring your trading account' }, { icon: List, title: 'Show your track record', text: 'Build trust with real results' }, { icon: Users, title: 'Get followers', text: 'Let others follow your trades' }, { icon: BarChart3, title: 'Grow your presence', text: 'Build a trading community' }].map(item => <div key={item.title}><span className="host-icon"><item.icon size={22} /></span><span><strong>{item.title}</strong><small>{item.text}</small></span></div>)}</div>
    {error && <div className="host-notice error" role="alert">{error}<button onClick={() => void load()}>Retry</button></div>}
    {message && <div className="host-notice" role="status">{message}<button onClick={() => setMessage('')}>Dismiss</button></div>}
    <section className="host-checklist" aria-label="Host profile completion">
      <div className="host-progress" style={{ background: `conic-gradient(#2F7BF5 ${progress}%, #e9eef7 0)` }}><span>{progress}%</span></div>
      <div className="host-checklist-title"><h2>{progress === 100 ? 'Your host profile is ready' : 'Complete your host profile'}</h2><p>Build your track record and start attracting followers.</p></div>
      <div className="host-steps">{steps.map((step, index) => <a href={step.to} key={step.title} onClick={() => { if (index === 3) setDetails('followers') }}><span className={step.done ? 'done' : ''}>{step.done ? <Check size={15} /> : index + 1}</span><div><strong>{step.title}</strong><small>{step.detail}</small></div></a>)}</div>
      <Link to={profile} className="host-button">{overview?.host.username ? 'View profile' : 'View account'}<ArrowRight size={16} /></Link>
    </section>
    <section className="host-metrics" aria-label="Trading overview">{metricItems.map(item => <article className="host-metric" key={item.label}><p><item.icon size={18} />{item.label}</p><strong className={loading ? 'host-skeleton' : item.value.startsWith('-') ? 'host-negative' : ''}>{!loading && (overview ? item.value : 'N/A')}</strong><small>{item.note}</small></article>)}</section>
    <div className="host-analytics">
      <section className="host-panel"><div className="host-panel-heading"><h2>Realized P&L curve</h2><div className="host-periods" aria-label="Chart period">{periods.map(value => <button key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{value}</button>)}</div></div><PnlChart points={points} /><div className="host-chart-stats"><div><strong className={points.reduce((sum, p) => sum + p.pnl, 0) < 0 ? 'host-negative' : 'host-positive'}>{points.length ? money(points.reduce((sum, p) => sum + p.pnl, 0)) : 'N/A'}</strong><small>Realized P&L ({period})</small></div><div><strong>{overview ? money(metrics?.grossNotional ?? 0) : 'N/A'}</strong><small>Gross notional, all time</small></div><div><strong>{metrics?.totalTrades ?? 0}</strong><small>Total fills</small></div></div></section>
      <section className="host-panel"><div className="host-panel-heading"><h2>Trade distribution</h2></div>{slices.length ? <div className="host-distribution"><div className="host-donut" style={{ background: `conic-gradient(${donut})` }} role="img" aria-label={`${totalDistribution} fills across ${distribution.length} markets`}><div><strong>{totalDistribution.toLocaleString()}</strong><span>Fills</span></div></div><ul>{slices.map((item, index) => <li key={item.symbol}><i style={{ background: colors[index] }} /><span>{item.symbol}</span><strong>{Math.round(item.count / totalDistribution * 100)}%</strong></li>)}</ul></div> : <div className="host-empty"><PieChart size={30} /><strong>No trades recorded</strong><span>Your market mix will appear here.</span></div>}</section>
      <section className="host-panel"><div className="host-panel-heading"><h2>Host insights</h2><a href="#host-records" title="View trading records"><ArrowRight size={17} /></a></div><dl className="host-insights"><div><dt><Target size={17} />Top market</dt><dd>{distribution[0]?.symbol ?? 'N/A'}</dd></div><div><dt><Wallet size={17} />Trading fees</dt><dd>{overview ? money(metrics?.totalFees ?? 0) : 'N/A'}</dd></div><div><dt><ShieldCheck size={17} />Closed outcomes</dt><dd>{(metrics?.winningTrades ?? 0) + (metrics?.losingTrades ?? 0)}</dd></div><div><dt><Users size={17} />Follower copies</dt><dd>{copies.length} recent</dd></div></dl><p className="host-insight-note"><CircleHelp size={18} />A consistent track record helps followers understand your trading. Profit is never guaranteed.</p></section>
    </div>
    <div className="host-bottom">
      <section className="host-panel"><div className="host-panel-heading"><h2>Ongoing trades <span className="host-count">{positions.length}</span></h2><Link to="/account">View account <ArrowRight size={14} /></Link></div><div className="host-table-scroll"><table className="host-table"><thead><tr>{['Symbol', 'Side', 'Quantity', 'Entry price', 'Live price', 'Open P&L', 'Status', 'Copy hook'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{positions.map((pos, i) => <tr key={`${pos.symbol}-${i}`}><td><Link to={`/chart/${encodeURIComponent(pos.symbol)}`}>{pos.symbol}</Link></td><td><span className={`host-side ${pos.side.toUpperCase() === 'BUY' ? 'buy' : 'sell'}`}>{pos.side}</span></td><td>{pos.quantity}</td><td>{pos.entryPrice != null ? money(pos.entryPrice) : 'N/A'}</td><td>{money(pos.ltp)}</td><td className={pos.unrealizedPnl < 0 ? 'host-negative' : 'host-positive'}>{money(pos.unrealizedPnl)}</td><td><span className="host-open">Open</span></td><td><button className="host-button secondary" disabled={retriggering} title="Notify eligible followers with a new manual approval window" onClick={() => void retrigger({ symbol: pos.symbol, side: pos.side.toUpperCase() })}><RefreshCw size={14} />Retrigger copy</button></td></tr>)}{!positions.length && <tr><td colSpan={8} className="host-table-empty">{loading ? 'Loading positions...' : 'No open positions. Your next broker position will appear here.'}</td></tr>}</tbody></table></div></section>
      <section className="host-panel"><div className="host-panel-heading"><h2>Recent activity</h2><button onClick={() => setExpandedActivity(!expandedActivity)}>{expandedActivity ? 'Show less' : 'View all'}<ArrowRight size={14} /></button></div><div className="host-activity">{activity.slice(0, expandedActivity ? 50 : 4).map(item => <div key={item.id}><span className="host-icon"><item.icon size={16} /></span><p><strong>{item.title}</strong><small>{item.detail}</small></p><time dateTime={item.date} title={new Date(item.date).toLocaleString()}>{new Date(item.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time></div>)}{!activity.length && <div className="host-empty"><RefreshCw size={25} /><span>No recent activity yet.</span></div>}</div></section>
    </div>
    <section className="host-panel" id="host-records"><div className="host-panel-heading"><div className="host-record-tabs" aria-label="Trading records">{(['fills', 'copies', 'followers'] as const).map(tab => <button key={tab} onClick={() => setDetails(tab)} aria-pressed={details === tab}>{tab === 'fills' ? 'Published fills' : tab === 'copies' ? 'Subscriber copy queue' : 'Followers'}</button>)}</div><button onClick={share} disabled={!overview?.host.username}><Copy size={14} />Share profile</button></div><div className="host-table-scroll"><table className="host-table"><thead><tr>{(details === 'fills' ? ['Symbol', 'Side', 'Quantity', 'Average price', 'Detected'] : details === 'copies' ? ['Subscriber', 'Symbol', 'Quantity', 'Status', 'Details', 'Copy hook'] : ['Name', 'Joined']).map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{details === 'fills' ? trades.map(trade => <tr key={trade.id}><td>{trade.trade_symbol}</td><td><span className={`host-side ${trade.transaction_type === 'BUY' ? 'buy' : 'sell'}`}>{trade.transaction_type}</span></td><td>{trade.quantity}</td><td>{money(trade.average_price)}</td><td>{new Date(trade.detected_at).toLocaleString()}</td></tr>) : details === 'copies' ? copies.map(copy => <tr key={copy.id}><td>{copy.follower_name || copy.follower_user_id}</td><td>{copy.copy_symbol}</td><td>{copy.requested_quantity}</td><td className={copy.status === 'FAILED' ? 'host-negative' : ''}>{copy.status.replace(/_/g, ' ')}</td><td>{copy.status_reason || 'No additional details'}</td><td><button className="host-button secondary" disabled={retriggering} title="Notify all eligible followers for this host fill" onClick={() => void retrigger({ trade_id: copy.host_trade_event_id })}><RefreshCw size={14} />Retrigger copy</button></td></tr>) : followers.map(follower => <tr key={follower.follower_user_id}><td>{follower.display_name}</td><td>{follower.created_at ? new Date(follower.created_at).toLocaleDateString() : 'N/A'}</td></tr>)}{!(details === 'fills' ? trades.length : details === 'copies' ? copies.length : followers.length) && <tr><td colSpan={5} className="host-table-empty">{loading ? 'Loading records...' : details === 'followers' ? 'No followers yet. Share your published profile to grow your audience.' : 'No records yet.'}</td></tr>}</tbody></table></div></section>
    <footer className="host-footer"><ShieldCheck size={14} />Broker-reported data. USD amounts. Chart uses fill detection dates.<span>Last snapshot: {overview?.lastBrokerSnapshotAt ? new Date(overview.lastBrokerSnapshotAt).toLocaleString() : 'Not synced'}</span></footer>
  </div>
}
