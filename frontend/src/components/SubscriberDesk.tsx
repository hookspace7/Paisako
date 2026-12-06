import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  Check,
  CircleHelp,
  Compass,
  Copy,
  Pause,
  Settings2,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
  Zap,
} from 'lucide-react'
import { ColorType, createChart } from 'lightweight-charts'
import { getBrokerOverview, type BrokerOverview } from '../api/account'
import {
  copyInProgress,
  copyStatusLabel,
  pauseCopies,
  saveCopyRule,
  reviewCopy,
  type CopyRule,
  type FollowerEvent,
} from '../api/follower'
import { useFollowerDesk } from '../hooks/useFollowerDesk'
import { useAuth } from '../hooks/useAuth'
import './HostDashboard.css'
import './SubscriberDesk.css'
import SubscriberTrades from './SubscriberTrades'

const successful = (event: FollowerEvent) =>
  ['PAPER_EXECUTED', 'EXECUTED', 'PARTIAL'].includes(event.status)
const errorMessage = (err: unknown) =>
  (err as { response?: { data?: { detail?: string } } }).response?.data
    ?.detail || 'Unable to save this change. Please try again.'

function ActivityChart({
  events,
  days,
}: {
  events: FollowerEvent[]
  days: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const totals = new Map<string, number>()
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date()
      date.setUTCDate(date.getUTCDate() - i)
      totals.set(date.toISOString().slice(0, 10), 0)
    }
    events.filter(successful).forEach((event) => {
      const day = event.created_at.slice(0, 10)
      if (totals.has(day)) totals.set(day, totals.get(day)! + 1)
    })
    const chart = createChart(ref.current, {
      height: 195,
      width: ref.current.clientWidth,
      layout: {
        background: { type: ColorType.Solid, color: '#fff' },
        textColor: '#7384a1',
        fontSize: 11,
      },
      grid: {
        horzLines: { color: '#f0f4fa' },
        vertLines: { color: '#f0f4fa' },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      handleScroll: false,
      handleScale: false,
    })
    chart
      .addAreaSeries({
        lineColor: '#2F7BF5',
        topColor: '#145cff30',
        bottomColor: '#145cff02',
        lineWidth: 2,
        priceFormat: {
          type: 'custom',
          minMove: 1,
          formatter: (value: number) => String(Math.round(value)),
        },
        priceLineVisible: false,
      })
      .setData([...totals].map(([time, value]) => ({ time, value })))
    chart.timeScale().fitContent()
    const observer = new ResizeObserver(() => {
      if (ref.current) chart.applyOptions({ width: ref.current.clientWidth })
    })
    observer.observe(ref.current)
    return () => {
      observer.disconnect()
      chart.remove()
    }
  }, [events, days])
  return (
    <div
      ref={ref}
      className="host-chart"
      role="img"
      aria-label={`Completed copies per day over ${days} days`}
    />
  )
}

export default function SubscriberDesk() {
  const { data, loading, error, refresh } = useFollowerDesk()
  const { user } = useAuth()
  const location = useLocation()
  const [account, setAccount] = useState<BrokerOverview | null>(null)
  const [accountError, setAccountError] = useState('')
  const [draft, setDraft] = useState<CopyRule | null>(null)
  const [liveConfirmed, setLiveConfirmed] = useState(false)
  const [busy, setBusy] = useState('')
  const busyRef = useRef(false)
  const [feedback, setFeedback] = useState('')
  const [actionError, setActionError] = useState('')
  const [days, setDays] = useState(30)
  const hosts = data?.hosts ?? []
  const allEvents = data?.events ?? []
  const events = allEvents
  const pending = allEvents.filter(copyInProgress)
  const complete = events.filter(successful)
  const settled = events.filter((event) =>
    ['EXECUTED', 'PARTIAL', 'PAPER_EXECUTED', 'FAILED', 'CANCELLED'].includes(
      event.status,
    ),
  )
  const colors = [
    '#2F7BF5',
    '#06b87d',
    '#8456ed',
    '#ff9b29',
    '#ef5069',
    '#93a7c7',
  ]
  const currency = account?.balances.currency || 'USD'
  const money = (value: number) =>
    `${['USD', 'USDT', 'USDC'].includes(currency) ? '$' : currency + ' '}${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  const configuredHost = new URLSearchParams(location.search).get('configure')
  const openedConfiguration = useRef('')
  useEffect(() => {
    const host = data?.hosts.find(rule => rule.host_user_id === configuredHost)
    if (host && openedConfiguration.current !== location.key) {
      openedConfiguration.current = location.key
      setDraft({ ...host })
      setLiveConfirmed(false)
      setActionError('')
    }
  }, [configuredHost, data, location.key])
  useEffect(() => {
    const target = location.hash.slice(1)
    if (target && !loading)
      document
        .getElementById(target)
        ?.scrollIntoView({ behavior: 'auto', block: 'start' })
  }, [location.hash, loading])
  useEffect(() => {
    if (!user?.broker && !user?.broker_linked) return
    let active = true,
      running = false
    const load = async () => {
      if (running) return
      running = true
      try {
        const next = await getBrokerOverview()
        if (active) {
          setAccount(next)
          setAccountError(
            Object.keys(next.errors || {}).length
              ? 'Some broker figures could not refresh. View account for details.'
              : '',
          )
        }
      } catch {
        if (active)
          setAccountError(
            'Broker balances are unavailable. Copy notifications are shown separately.',
          )
      } finally {
        running = false
      }
    }
    void load()
    const timer = window.setInterval(load, 30000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [user?.user_id, user?.broker, user?.broker_linked])
  async function action(
    key: string,
    run: () => Promise<unknown>,
    success: string,
  ) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(key)
    setActionError('')
    setFeedback('')
    try {
      await run()
      setFeedback(success)
      await refresh()
    } catch (err) {
      setActionError(errorMessage(err))
    } finally {
      busyRef.current = false
      setBusy('')
    }
  }
  const metrics = [
    {
      label: 'Broker equity',
      value: account ? money(account.balances.equity) : 'N/A',
      note: account?.cached
        ? 'Cached account snapshot'
        : 'Live account balance',
      icon: Wallet,
    },
    {
      label: 'Open P&L',
      value: account ? money(account.pnl.unrealized) : 'N/A',
      note: 'All broker positions',
      icon: TrendingUp,
    },
    {
      label: 'Followed traders',
      value: String(hosts.length),
      note: `${hosts.filter((host) => host.copy_enabled).length} enabled`,
      icon: Users,
    },
    {
      label: 'Copy completion',
      value: settled.length
        ? `${Math.round((complete.length / settled.length) * 100)}%`
        : 'N/A',
      note: 'Latest recorded outcomes',
      icon: Copy,
    },
    {
      label: 'Copies in progress',
      value: String(pending.length),
      note: 'Queued or awaiting broker fill',
      icon: Bell,
    },
    {
      label: 'Automatic hosts',
      value: String(
        hosts.filter((host) => host.copy_enabled && host.copy_mode === 'AUTO')
          .length,
      ),
      note: 'With saved copy rules',
      icon: ShieldCheck,
    },
  ]
  const distribution = hosts
    .map((host) => ({
      name: host.display_name,
      count: complete.filter(
        (event) => event.host_user_id === host.host_user_id,
      ).length,
    }))
    .filter((item) => item.count)
    .sort((a, b) => b.count - a.count)
  const slices =
    distribution.length > 6
      ? [
          ...distribution.slice(0, 5),
          {
            name: 'Others',
            count: distribution
              .slice(5)
              .reduce((sum, item) => sum + item.count, 0),
          },
        ]
      : distribution
  const total = slices.reduce((sum, item) => sum + item.count, 0)
  let angle = 0
  const gradient = slices
    .map((item, index) => {
      const start = angle
      angle += (item.count / total) * 100
      return `${colors[index]} ${start}% ${angle}%`
    })
    .join(', ')
  return (
    <div className="host-dashboard subscriber-desk" aria-busy={loading}>
      <header className="subscriber-intro">
        <div>
          <p className="host-eyebrow">SUBSCRIBER DESK</p>
          <h1>Copy expert traders with confidence.</h1>
          <p>Copy future fills automatically. Paper is simulated; live uses your own broker account.</p>
          <div className="host-actions">
            <Link to="/discover" className="host-button">
              <Compass size={17} />
              Discover traders
              <ArrowRight size={15} />
            </Link>
            <a href="#copy-settings" className="host-button secondary">
              <ShieldCheck size={17} />
              Manage risk
            </a>
          </div>
        </div>
        <div className="subscriber-mode-summary">
          <span className="host-icon">
            <Zap size={21} />
          </span>
          <div>
            <strong>Your copy preferences</strong>
            <p>
              {
                hosts.filter(
                  (host) => host.copy_enabled && host.copy_mode === 'AUTO',
                ).length
              }{' '}
              automatic /{' '}
              {
                hosts.filter(
                  (host) => !host.copy_enabled || host.copy_mode !== 'AUTO',
                ).length
              }{' '}
              paused or awaiting setup
            </p>
            <small>Live copying requires your explicit confirmation.</small>
          </div>
        </div>
      </header>
      {(error || actionError) && (
        <div className="host-notice error" role="alert">
          {actionError || error}
          <button onClick={() => void refresh()}>Retry</button>
        </div>
      )}
      {feedback && (
        <div className="host-notice" role="status">
          {feedback}
          <button onClick={() => setFeedback('')}>Dismiss</button>
        </div>
      )}
      {accountError && (
        <p className="subscriber-account-note">
          {accountError} <Link to="/account">View account</Link>
        </p>
      )}
      <section className="host-metrics">
        {metrics.map((item) => (
          <article key={item.label} className="host-metric">
            <p>
              <item.icon size={18} />
              {item.label}
            </p>
            <strong className={loading ? 'host-skeleton' : ''}>
              {!loading && item.value}
            </strong>
            <small>{item.note}</small>
          </article>
        ))}
      </section>
      <section id="copy-activity" className="host-panel subscriber-approvals">
        <div className="host-panel-heading">
          <h2>
            <Bell size={17} />
            Copy activity{' '}
            <span className="subscriber-counter">{pending.length}</span>
          </h2>
          <span className="subscriber-live">
            {error ? 'Connection lost' : 'Updates every 5 seconds'}
          </span>
        </div>
        {allEvents.length ? (
          [...allEvents.filter(event => event.status === 'AWAITING_APPROVAL'), ...allEvents.filter(event => event.status !== 'AWAITING_APPROVAL').slice(0, 5)].map((event) => (
              <article className="subscriber-signal" key={event.id}>
                <span className="subscriber-avatar">
                  {event.host_name?.slice(0, 1) || 'T'}
                </span>
                <div className="subscriber-signal-title">
                  <strong>{event.host_name}</strong>
                  <p>
                    <span
                      className={`host-side ${event.transaction_type === 'BUY' ? 'buy' : 'sell'}`}
                    >
                      {event.transaction_type}
                    </span>{' '}
                    {event.copy_symbol}{' '}
                    <span className="subscriber-muted">
                      {event.signal_kind === 'REDUCE' ? 'Reduce position' : 'Host fill'} {event.limit_price.toLocaleString()}
                    </span>
                  </p>
                </div>
                <div>
                  <strong>
                    {event.requested_quantity} contract
                    {event.requested_quantity === 1 ? '' : 's'}
                  </strong>
                  <small>
                    {event.execution_mode === 'PAPER'
                      ? 'Paper simulation'
                      : 'Live: your own broker'}
                  </small>
                </div>
                <div>
                  <strong className={event.status === 'FAILED' || event.status === 'UNKNOWN' ? 'host-negative' : successful(event) ? 'host-positive' : ''}>
                    {copyStatusLabel(event.status)}
                  </strong>
                  <small>{event.status_reason}</small>
                  {event.status === 'AWAITING_APPROVAL' && <div>
                    <button type="button" onClick={() => void action(event.id, async () => { await reviewCopy(event.id, 'approve') }, 'Copy request processed. Check its execution status.')}>Approve</button>
                    <button type="button" onClick={() => void action(event.id, async () => { await reviewCopy(event.id, 'skip') }, 'Signal skipped.')}>Skip</button>
                  </div>}
                </div>
              </article>
          ))
        ) : (
          <div className="subscriber-clear">
            <ShieldCheck size={20} />
            <span>
              {loading
                ? 'Checking host signals...'
                : 'Waiting for future host fills. Enabled traders copy automatically; past trades are never copied retroactively.'}
            </span>
          </div>
        )}
      </section>
      <div className="subscriber-analytics">
        <section className="host-panel">
          <div className="host-panel-heading">
            <h2>Copy activity</h2>
            <div className="host-periods">
              {[7, 30, 90].map((value) => (
                <button
                  key={value}
                  aria-pressed={days === value}
                  onClick={() => setDays(value)}
                >
                  {value}D
                </button>
              ))}
            </div>
          </div>
          <ActivityChart events={events} days={days} />
          <div className="host-chart-stats">
            <div>
              <strong>{complete.length}</strong>
              <small>Completed copies</small>
            </div>
            <div>
              <strong>
                {
                  events.filter((event) => event.execution_mode === 'LIVE')
                    .length
                }
              </strong>
              <small>Live records</small>
            </div>
            <div>
              <strong>
                {
                  events.filter((event) => event.execution_mode === 'PAPER')
                    .length
                }
              </strong>
              <small>Paper records</small>
            </div>
          </div>
        </section>
        <section className="host-panel">
          <div className="host-panel-heading">
            <h2>Copies by trader</h2>
          </div>
          {slices.length ? (
            <div className="host-distribution">
              <div
                className="host-donut"
                style={{ background: `conic-gradient(${gradient})` }}
              >
                <div>
                  <strong>{total}</strong>
                  <span>Copies</span>
                </div>
              </div>
              <ul>
                {slices.map((item, index) => (
                  <li key={item.name}>
                    <i style={{ background: colors[index] }} />
                    <span>{item.name}</span>
                    <strong>{Math.round((item.count / total) * 100)}%</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="host-empty">
              <Users size={28} />
              <strong>Your copy mix starts here</strong>
              <span>Completed copies will appear by trader.</span>
            </div>
          )}
        </section>
        <section className="host-panel">
          <div className="host-panel-heading">
            <h2>Risk controls</h2>
            <a href="#copy-settings">
              View settings
              <ArrowRight size={14} />
            </a>
          </div>
          <dl className="host-insights">
            <div>
              <dt>
                <ShieldCheck size={17} />
                Copy execution
              </dt>
              <dd>Automatic</dd>
            </div>
            <div>
              <dt>
                <Settings2 size={17} />
                Order limits
              </dt>
              <dd>Per trader</dd>
            </div>
            <div>
              <dt>
                <TrendingUp size={17} />
                Live execution
              </dt>
              <dd>Price-bounded IOC</dd>
            </div>
            <div>
              <dt>
                <Pause size={17} />
                Copying enabled
              </dt>
              <dd>
                {hosts.filter((host) => host.copy_enabled).length} traders
              </dd>
            </div>
          </dl>
          <button
            className="subscriber-pause"
            disabled={!!busy || !hosts.some((host) => host.copy_enabled)}
            onClick={() =>
              void action(
                'pause',
                pauseCopies,
                'All copying paused. Already submitted orders and open positions remain at your broker.',
              )
            }
          >
            <Pause size={15} />
            Pause all copying
          </button>
        </section>
      </div>
      <section id="copy-settings" className="host-panel subscriber-settings">
        <div className="host-panel-heading">
          <h2>My traders & copy settings</h2>
          {!data?.liveBrokerConnected && <Link to="/account#account-brokers">Connect Delta for live copying</Link>}
          <Link to="/discover">
            Find traders
            <ArrowRight size={14} />
          </Link>
        </div>
        <div className="subscriber-rules">
          {hosts.map((host) => (
            <article key={host.host_user_id}>
              <span className="subscriber-avatar">
                {host.display_name.slice(0, 1)}
              </span>
              <div>
                <Link to={`/trader/${host.username}`}>
                  <strong>{host.display_name}</strong>
                </Link>
                <small>
                  {host.match_host_quantity ? 'Match host fill' : `${host.copy_quantity} contracts`} / up to {host.max_daily_orders}{' '}
                  orders per day
                </small>
              </div>
              <span
                className={`subscriber-mode ${host.execution_mode === 'LIVE' ? 'live' : ''}`}
              >
                {host.execution_mode === 'PAPER' ? 'Paper simulation' : 'Live: own broker'}
              </span>
              <span className="subscriber-muted">
                {host.copy_enabled ? host.copy_mode === 'AUTO' ? 'Automatic' : 'Manual approval' : 'Paused'}
              </span>
              <button
                title={`Configure ${host.display_name}`}
                className="host-button secondary"
                onClick={() => {
                  setDraft({ ...host })
                  setLiveConfirmed(false)
                  setActionError('')
                }}
              >
                <Settings2 size={15} />
                Configure
              </button>
            </article>
          ))}
          {!hosts.length && (
            <div className="host-empty">
              <Users size={28} />
              <strong>Follow your first trader</strong>
              <Link to="/discover" className="host-button">
                Explore traders
                <ArrowRight size={15} />
              </Link>
            </div>
          )}
        </div>
        {draft && (
          <form
            className="subscriber-editor"
            onSubmit={(event) => {
              event.preventDefault()
              if (draft.execution_mode === 'LIVE' && draft.copy_enabled && (!liveConfirmed || !data?.liveBrokerConnected)) {
                setActionError('Connect your own broker and confirm live copying before enabling it.')
                return
              }
              void action(
                'settings',
                async () => {
                  await saveCopyRule(draft)
                  setDraft(null)
                },
                draft.copy_enabled
                  ? 'Copy settings saved for future host fills. Past trades will not be copied.'
                  : 'Copying paused. Existing positions and submitted orders remain unchanged.',
              )
            }}
          >
            <div className="subscriber-editor-heading">
              <h3>Copy settings: {draft.display_name}</h3>
              <button type="button" onClick={() => setDraft(null)}>
                Cancel
              </button>
            </div>
            <div className="subscriber-form-grid">
              <label>Copy execution<select value={draft.copy_mode} onChange={event => setDraft({...draft, copy_mode: event.target.value as 'AUTO' | 'MANUAL'})}>
                <option value="AUTO">Automatic mirroring</option><option value="MANUAL">Approve each trade</option>
              </select></label>
              <label>
                Execution account
                <select
                  value={draft.execution_mode}
                  onChange={(event) => {
                    setLiveConfirmed(false)
                    setDraft({
                      ...draft,
                      execution_mode: event.target.value as 'PAPER' | 'LIVE',
                      copy_enabled: false,
                    })
                  }}
                >
                  <option value="PAPER">Paper simulation</option>
                  <option value="LIVE" disabled={!data?.liveBrokerConnected}>
                    Live: my own Delta account
                    {data?.liveBrokerConnected ? '' : ' (connect broker first)'}
                  </option>
                </select>
              </label>
              <label>
                Copy quantity
                <select value={draft.match_host_quantity ? 'MATCH' : 'FIXED'}
                  onChange={event => setDraft({ ...draft, match_host_quantity: event.target.value === 'MATCH' })}>
                  <option value="MATCH">Match host fill</option>
                  <option value="FIXED">Fixed contracts per fill</option>
                </select>
              </label>
              {!draft.match_host_quantity && <label>
                Contracts per host fill
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  required
                  value={draft.copy_quantity}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      copy_quantity: Number(event.target.value),
                    })
                  }
                />
              </label>}
              <label>
                Maximum orders per day
                <input
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  required
                  value={draft.max_daily_orders}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      max_daily_orders: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label>
                Maximum price deviation (%)
                <input
                  type="number"
                  min={0.01}
                  max={5}
                  step={0.01}
                  required
                  value={draft.max_slippage_pct}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      max_slippage_pct: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label className="subscriber-toggle">
                <input
                  type="checkbox"
                  checked={draft.copy_enabled}
                  disabled={!draft.copy_enabled && draft.execution_mode === 'LIVE' && !data?.liveBrokerConnected}
                  onChange={(event) => {
                    setLiveConfirmed(false)
                    setDraft({ ...draft, copy_enabled: event.target.checked })
                  }}
                />
                Enable copying
              </label>
              {draft.execution_mode === 'LIVE' && draft.copy_enabled && <label className="subscriber-toggle col-span-full">
                <input className="shrink-0" type="checkbox" required checked={liveConfirmed} onChange={event => setLiveConfirmed(event.target.checked)} />
                <span>{draft.copy_mode === 'AUTO' ? 'I confirm automatic orders using real funds in my own Delta account, without per-trade approval.' : 'I confirm that approved trades use real funds in my own Delta account.'}</span>
              </label>}
            </div>
            <p className="subscriber-rule-note">
              {draft.copy_mode === 'AUTO' ? 'Future host fills are copied automatically using these limits.' : 'Each future host fill, including exits, requires your approval.'} Past trades are never copied retroactively.{' '}
              {draft.execution_mode === 'LIVE'
                ? 'Live orders use real funds in your Delta account.'
                : 'Paper copies do not place broker orders.'}{' '}
              Saving cancels pending signals. Limits reset at 00:00 UTC.
            </p>
            <button className="host-button" disabled={!!busy || (draft.execution_mode === 'LIVE' && draft.copy_enabled && (!liveConfirmed || !data?.liveBrokerConnected))} type="submit">
              {busy === 'settings'
                ? 'Saving...'
                : draft.execution_mode === 'LIVE' && draft.copy_enabled
                  ? 'Confirm live copying'
                  : 'Save copy settings'}
            </button>
          </form>
        )}
      </section>
      <div className="subscriber-bottom">
        <SubscriberTrades account={account} events={allEvents} loading={loading} accountError={accountError} connected={!!(user?.broker || user?.broker_linked)} />
        <section className="host-panel">
          <div className="host-panel-heading">
            <h2>Recent activity</h2>
            <Bell size={16} className="text-blue-600" />
          </div>
          <div className="host-activity">
            {[...allEvents.filter(event => event.status === 'AWAITING_APPROVAL'), ...allEvents.filter(event => event.status !== 'AWAITING_APPROVAL').slice(0, 5)].map((event) => (
              <div key={event.id}>
                <span className="host-icon">
                  {successful(event) ? <Check size={16} /> : <Bell size={16} />}
                </span>
                <p>
                  <strong>
                    {event.host_name}: {event.copy_symbol}
                  </strong>
                  <small>
                    {copyStatusLabel(event.status)} /{' '}
                    {event.execution_mode.toLowerCase()}
                  </small>
                </p>
                <time>
                  {new Date(event.created_at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
              </div>
            ))}
            {!allEvents.length && (
              <div className="host-empty">
                Your trading activity will appear here.
              </div>
            )}
          </div>
          <div className="subscriber-quick">
            <Link to="/account">
              <Wallet size={17} />
              Portfolio
            </Link>
            <Link to="/broker-accounts">
              <Settings2 size={17} />
              Connect broker
            </Link>
          </div>
        </section>
      </div>
      <footer className="host-footer">
        <CircleHelp size={14} />
        Latest 200 copy records. Paper trades are simulated. Live copies use your own broker account.
        Pausing stops future copies; it does not close existing positions or cancel submitted broker orders.
      </footer>
    </div>
  )
}
