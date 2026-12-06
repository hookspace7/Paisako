import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './hooks/useAuth'
import LandingPage from './components/LandingPage'
import AppShell from './components/AppShell'

const TradePanel = lazy(() => import('./components/TradePanel'))
const DiscoverTraders = lazy(() => import('./components/DiscoverTraders'))
const TraderProfile = lazy(() => import('./components/TraderProfile'))
const PaperCopy = lazy(() => import('./components/PaperCopy'))
const MyHosts = lazy(() => import('./components/MyHosts'))
const HostTradingWorkspace = lazy(() => import('./components/HostTradingWorkspace'))
const RoleDashboard = lazy(() => import('./components/RoleDashboard'))
const MarketsDesk = lazy(() => import('./components/MarketsDesk'))
const AccountSettingsPage = lazy(() => import('./components/AccountSettingsPage'))
const Chart = lazy(() => import('./components/StockChart'))
const SubscriberTradesPage = lazy(() => import('./components/SubscriberTradesPage'))
const HostPerformancePage = lazy(() => import('./components/HostPerformancePage'))
const SubscriberPerformancePage = lazy(() => import('./components/SubscriberPerformancePage'))
const DesignPreview = lazy(() => import('./components/DesignPreview'))
const AdminConsole = lazy(() => import('./components/AdminConsole'))

function PerformancePage() {
  const { user } = useAuth()
  return user?.role === 'host' ? <HostPerformancePage /> : <SubscriberPerformancePage />
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/admin" element={<AdminConsole />} />
            {import.meta.env.DEV && <Route path="/design" element={<DesignPreview />} />}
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
              {['legacy-dashboard', 'research/:symbol', 'options-trader', 'signals', 'strategies', 'ai', 'ai-trader', 'smart-trade'].map((path) => (
                <Route key={path} path={path} element={<Navigate to="/markets" replace />} />
              ))}
            </Route>
          </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
