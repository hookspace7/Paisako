import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link } from 'react-router-dom'
import { Bell, X } from 'lucide-react'
import { copyInProgress, getFollowerDesk, type FollowerOverview } from '../api/follower'
import { useAuth } from './useAuth'

const Context = createContext<{
  data: FollowerOverview | null
  loading: boolean
  error: string
  refresh: () => Promise<void>
}>({ data: null, loading: true, error: '', refresh: async () => {} })
export const useFollowerDesk = () => useContext(Context)

export function FollowerDeskProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated } = useAuth()
  const active = isAuthenticated && user?.role === 'subscriber' && user?.trading_mode === 'COPY'
  const [data, setData] = useState<FollowerOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(0)
  const seen = useRef(new Set<string>())
  const inFlight = useRef(false)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    if (!active || inFlight.current) return
    const current = generation.current
    inFlight.current = true
    try {
      const next = await getFollowerDesk()
      if (current !== generation.current) return
      const eventKey = (event: FollowerOverview['events'][number]) =>
        `${event.id}:${event.status}:${event.filled_quantity ?? 0}:${event.retrigger_count ?? 0}`
      const updates = next.events.filter(event => !seen.current.has(eventKey(event)))
      if (updates.length) setNotice(updates.length)
      next.events.forEach(event => seen.current.add(eventKey(event)))
      setData(next)
      setError('')
    } catch {
      if (current === generation.current)
        setError('Trade notifications are offline. Retry to reconnect.')
    } finally {
      inFlight.current = false
      if (current === generation.current) setLoading(false)
    }
  }, [active, user?.user_id])
  useEffect(() => {
    generation.current++
    seen.current.clear()
    setData(null)
    setLoading(active)
    setNotice(0)
    void refresh()
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => {
      generation.current++
      window.clearInterval(timer)
    }
  }, [refresh, active])
  return (
    <Context.Provider value={{ data, loading, error, refresh }}>
      {children}
      {active && notice > 0 && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 flex max-w-[calc(100vw-40px)] items-center gap-3 rounded-lg border border-blue-200 bg-white p-4 text-sm shadow-lg"
        >
          <Bell size={20} className="text-blue-600" />
          <Link
            to="/dashboard#copy-activity"
            onClick={() => setNotice(0)}
            className="font-semibold text-blue-700"
          >
            {notice} copy status update{notice === 1 ? '' : 's'}
          </Link>
          <button title="Dismiss notification" onClick={() => setNotice(0)}>
            <X size={16} />
          </button>
        </div>
      )}
    </Context.Provider>
  )
}

export function FollowerNotificationBell() {
  const { data, error } = useFollowerDesk()
  const inProgress = data?.events.filter(copyInProgress).length ?? 0
  const failed = data?.events.filter(event => ['FAILED', 'UNKNOWN'].includes(event.status)).length ?? 0
  return (
    <Link
      to="/dashboard#copy-activity"
      title={error || `Copy activity: ${inProgress} in progress, ${failed} failed or unknown`}
      aria-label={`Copy activity: ${inProgress} in progress, ${failed} failed or unknown`}
      className="relative p-2 text-slate-500"
    >
      <Bell size={19} />
      {inProgress + failed > 0 && (
        <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-blue-600 px-1 text-center text-[10px] text-white">
          {inProgress + failed}
        </span>
      )}
      {error && (
        <span className="absolute right-0 top-0 h-2 w-2 rounded-full bg-red-500" />
      )}
    </Link>
  )
}
