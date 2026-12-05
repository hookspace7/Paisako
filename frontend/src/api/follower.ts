import { apiClient } from './client'

export interface CopyRule {
  host_user_id: string
  username: string
  display_name: string
  copy_mode: 'MANUAL' | 'AUTO'
  execution_mode: 'PAPER' | 'LIVE'
  copy_enabled: boolean
  match_host_quantity?: boolean
  copy_quantity: number
  max_daily_orders: number
  max_slippage_pct: number
}
export interface FollowerEvent {
  retrigger_count?: number
  id: string
  host_user_id: string
  host_name: string
  copy_symbol: string
  transaction_type: 'BUY' | 'SELL'
  requested_quantity: number
  limit_price: number
  status: string
  status_reason: string
  follower_order_id?: string
  execution_mode: 'PAPER' | 'LIVE'
  copy_mode: 'MANUAL' | 'AUTO'
  created_at: string
  expires_at?: string
  filled_quantity?: number
  remaining_quantity?: number
  contract_value?: number
  signal_kind?: 'OPEN' | 'REDUCE'
  execution_price?: number
  current_price?: number
  realized_pnl?: number
  unrealized_pnl?: number
  fees?: number
  total_pnl?: number
  currency?: string
  executed_at?: string
  closed_at?: string
  last_synced_at?: string
  price_source?: 'SIGNAL_REFERENCE' | 'BROKER_FILL' | 'CONNECTED_BROKER_MARK' | 'DELTA_PUBLIC_MARK'
}
export interface TradePosition {
  id: string
  broker: string
  exchange: string
  symbol: string
  product: string
  side: 'BUY' | 'SELL'
  quantity: number
  entry_price: number
  current_price: number
  realized_pnl: number
  unrealized_pnl: number
  fees: number
  total_pnl: number
  currency: string
  status: 'OPEN' | 'CLOSED'
  opened_at: string
  closed_at?: string
  last_synced_at: string
}
export interface StoredTradeFill {
  id: string
  broker_trade_id: string
  broker_order_id?: string
  copy_event_id?: string
  source: 'REAL' | 'COPY'
  symbol: string
  side: 'BUY' | 'SELL'
  quantity: number
  execution_price: number
  fees: number
  currency: string
  executed_at?: string
}
export interface TradeLedgerOverview {
  positions: TradePosition[]
  fills: StoredTradeFill[]
  copyEvents: FollowerEvent[]
  summary: {
    brokerPnl: number
    paperCopyPnl: number
    totalPnl: number
    openPositions: number
    recordedFills: number
    pricedCopies: number
    lastPriceUpdate?: string
  }
  pricing?: {
    status: 'LIVE' | 'STALE' | 'NO_TRADES'
    source: string
    symbolsUpdated: number
    updatedAt?: string | null
    message?: string
  }
}
export interface FollowerOverview {
  hosts: CopyRule[]
  events: FollowerEvent[]
  pending: number
  liveBrokerConnected: boolean
  monitorIntervalSeconds: number
}
export const getFollowerDesk = async () =>
  (await apiClient.get<FollowerOverview>('/api/follower/desk')).data
export const getTradeLedger = async () =>
  (await apiClient.get<TradeLedgerOverview>('/api/follower/trades')).data
export const syncTradeLedger = async () =>
  (await apiClient.post<TradeLedgerOverview>('/api/follower/trades/sync')).data
export const saveCopyRule = async (rule: CopyRule) =>
  apiClient.put(
    `/api/follower/hosts/${encodeURIComponent(rule.host_user_id)}/settings`,
    rule,
  )
export const pauseCopies = async () => apiClient.post('/api/follower/pause')
export const closeCopiedTrade = async (eventId: string, quantity?: number) =>
  (await apiClient.post(`/api/follower/copies/${encodeURIComponent(eventId)}/close`, quantity ? { quantity } : {})).data

export const copyInProgress = (event: FollowerEvent) =>
  ['AWAITING_APPROVAL', 'QUEUED', 'SUBMITTING', 'SUBMITTED'].includes(event.status)
export const copyStatusLabel = (status: string) => {
  if (status === 'PAPER_EXECUTED') return 'Executed (simulated)'
  if (status === 'AWAITING_APPROVAL') return 'Awaiting approval'
  if (status === 'SUBMITTING') return 'Submitting to broker'
  if (status === 'SUBMITTED') return 'Submitted / awaiting fill'
  if (status === 'PARTIAL') return 'Partially filled'
  if (status === 'UNKNOWN') return 'Unknown / check broker'
  return status.toLowerCase().replace(/_/g, ' ')
}

export const reviewCopy = async (eventId: string, decision: 'approve' | 'skip') =>
  (await apiClient.post(`/api/follower/events/${encodeURIComponent(eventId)}/${decision}`)).data
