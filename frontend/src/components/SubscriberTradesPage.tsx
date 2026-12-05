import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { getTradeLedger, syncTradeLedger, type TradeLedgerOverview } from '../api/follower'
import { useAuth } from '../hooks/useAuth'
import { useFollowerDesk } from '../hooks/useFollowerDesk'
import SubscriberTrades from './SubscriberTrades'
import './HostDashboard.css'
import './SubscriberDesk.css'

export default function SubscriberTradesPage() {
  const { user } = useAuth()
  const { data, loading, error, refresh } = useFollowerDesk()
  const [ledger, setLedger] = useState<TradeLedgerOverview | null>(null)
  const [accountError, setAccountError] = useState('')
  const [syncing, setSyncing] = useState(false)

  async function loadStored() {
    try {
      const next = await getTradeLedger()
      setLedger(next)
      setAccountError(next.pricing?.status === 'STALE' ? next.pricing.message || 'Live marks are temporarily unavailable.' : '')
    } catch (err) {
      setAccountError((err as Error).message || 'Stored trade records are unavailable right now.')
    }
  }

  async function syncBroker() {
    if (!user?.broker && !user?.broker_linked) return loadStored()
    setSyncing(true)
    try {
      setLedger(await syncTradeLedger())
      setAccountError('')
    } catch (err) {
      setAccountError((err as Error).message || 'Broker sync failed. Showing the latest saved records.')
      await loadStored()
    } finally {
      setSyncing(false)
    }
  }

  useEffect(() => {
    void loadStored().then(() => void syncBroker())
    const timer = window.setInterval(() => void syncBroker(), 30000)
    return () => window.clearInterval(timer)
  }, [user?.user_id, user?.broker, user?.broker_linked])

  async function sync() {
    await Promise.all([refresh(), syncBroker()])
  }

  return (
    <div className="host-dashboard subscriber-desk subscriber-trades-page" aria-busy={loading || syncing}>
      <header className="subscriber-trades-page-header">
        <div>
          <p className="host-eyebrow">MY TRADES</p>
          <h1>Open book, closes, and P&amp;L in one place.</h1>
          <p>Copied trades show opens and reductions with live marks. Close paper or live copies yourself, or let host exits mirror automatically.</p>
        </div>
        <button className="host-button" onClick={() => void sync()} disabled={syncing}>
          <RefreshCw size={16} className={syncing ? 'host-spin' : ''} />
          {syncing ? 'Syncing...' : 'Sync now'}
        </button>
      </header>
      {error && <div className="host-notice error" role="alert">{error}<button onClick={() => void refresh()}>Retry</button></div>}
      {accountError && <p className="subscriber-trade-warning" role="status">{accountError}</p>}
      <Link className="host-button secondary" to="/performance">View account performance</Link>
      <SubscriberTrades
        ledger={ledger}
        events={data?.events ?? ledger?.copyEvents ?? []}
        loading={loading}
        accountError={accountError}
        connected={!!(user?.broker || user?.broker_linked)}
        onRefresh={sync}
      />
    </div>
  )
}
