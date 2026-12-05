import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './hooks/useAuth'
import LandingPage from './components/LandingPage'
import AppShell from './components/AppShell'
import TradePanel from './components/TradePanel'
import DiscoverTraders from './components/DiscoverTraders'
import TraderProfile from './components/TraderProfile'
import PaperCopy from './components/PaperCopy'
import MyHosts from './components/MyHosts'
import HostTradingWorkspace from './components/HostTradingWorkspace'
import RoleDashboard from './components/RoleDashboard'
import MarketsDesk from './components/MarketsDesk'
import AccountSettingsPage from './components/AccountSettingsPage'
import Chart from './components/StockChart'
import SubscriberTradesPage from './components/SubscriberTradesPage'
import HostPerformancePage from './components/HostPerformancePage'
import SubscriberPerformancePage from './components/SubscriberPerformancePage'

function PerformancePage() {
  const { user } = useAuth()
  return user?.role === 'host' ? <HostPerformancePage /> : <SubscriberPerformancePage />
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route element={<AppShell />}>
            <Route path="discover" element={<DiscoverTraders />} />
            <Route path="trader/:username" element={<TraderProfile />} />
            <Route path="dashboard" element={<RoleDashboard />} />
            <Route path="trades" element={<SubscriberTradesPage />} />
            <Route path="host/dashboard" element={<HostTradingWorkspace />} />
            <Route path="performance" element={<PerformancePage />} />
            <Route path="markets" element={<MarketsDesk />} />
            <Route path="account" element={<AccountSettingsPage />} />
            <Route path="my-hosts" element={<MyHosts />} />
            <Route path="paper-copy" element={<PaperCopy />} />
            <Route path="broker-accounts" element={<AccountSettingsPage />} />
            <Route path="chart/:symbol?" element={<Chart />} />
            <Route path="trade" element={<TradePanel />} />
            <Route path="legacy-dashboard" element={<Navigate to="/markets" replace />} />
            <Route path="research/:symbol" element={<Navigate to="/markets" replace />} />
            <Route path="options-trader" element={<Navigate to="/markets" replace />} />
            <Route path="signals" element={<Navigate to="/markets" replace />} />
            <Route path="strategies" element={<Navigate to="/markets" replace />} />
            <Route path="ai" element={<Navigate to="/markets" replace />} />
            <Route path="ai-trader" element={<Navigate to="/markets" replace />} />
            <Route path="smart-trade" element={<Navigate to="/markets" replace />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
