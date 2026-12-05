import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useEffect, useState, type FormEvent } from 'react'
import { Bell, ChevronRight, CreditCard, Link2, RefreshCw, Settings2, ShieldCheck, Unlink, UserRound, Wallet } from 'lucide-react'
import { getAccountSettings, updateTradingMode, getBrokerOverview, unlinkBroker, updateAccountPreferences, updateAccountProfile, type AccountPreferences, type AccountSettingsData, type BrokerOverview } from '../api/account'
import { getLoginUrl, loginWithDelta } from '../api/auth'
import { getBrokerCatalog, type BrokerCatalogItem } from '../api/social'
import { useAuth } from '../hooks/useAuth'
import './AccountSettings.css'

const brokerAlias = (code: string) => code === 'DELTA_EXCHANGE' ? ['DELTA_EXCHANGE', 'delta'] : code === 'ZERODHA' ? ['KITE', 'kite', 'ZERODHA'] : [code]
const message = (error: unknown, fallback: string) => (error as { response?: { data?: { detail?: string } } }).response?.data?.detail || fallback
const money = (value = 0, currency = 'USD') => `${['USD', 'USDT', 'USDC'].includes(currency) ? '$' : `${currency} `}${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`

export default function AccountSettingsPage() {
  const { user, refresh: refreshAuth } = useAuth()
  const [searchParams] = useSearchParams()
  const hostProfile = searchParams.get('host')
  const { hash } = useLocation()
  const [settings, setSettings] = useState<AccountSettingsData | null>(null)
  const [overview, setOverview] = useState<BrokerOverview | null>(null)
  const [catalog, setCatalog] = useState<BrokerCatalogItem[]>([])
  const [tab, setTab] = useState('overview')
  const [editingProfile, setEditingProfile] = useState(false)
  const [showDelta, setShowDelta] = useState(false)
  const [confirmUnlink, setConfirmUnlink] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const connected = settings?.brokers.filter(item => item.status === 'CONNECTED') ?? []

  useEffect(() => {
    if (!settings || !hash.startsWith('#account-')) return
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash, settings])

  async function load() {
    setError('')
    try {
      const [account, brokers] = await Promise.all([getAccountSettings(), getBrokerCatalog()])
      setSettings(account)
      setCatalog(brokers)
      if (account.brokers.some(item => item.status === 'CONNECTED')) {
        try { setOverview(await getBrokerOverview()) } catch { setOverview(null) }
      } else setOverview(null)
    } catch (err) { setError(message(err, 'Account settings could not be loaded.')) }
  }

  useEffect(() => { void load() }, [])

  function open(section: string) {
    setTab(section)
    document.getElementById(`account-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  async function disconnect(code: string) {
    if (confirmUnlink !== code) { setConfirmUnlink(code); return }
    setBusy(`unlink:${code}`); setError(''); setNotice('')
    try {
      await unlinkBroker(code)
      await refreshAuth({ silent: true })
      setConfirmUnlink('')
      setNotice('Broker disconnected. Stored credentials were removed; trade history was retained.')
      await load()
    } catch (err) { setError(message(err, 'Broker could not be disconnected.')) }
    finally { setBusy('') }
  }

  const initials = (settings?.profile.display_name || user?.user_name || 'U').split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
  const currency = overview?.balances.currency || 'USD'
  return <div className="account-workspace">
    <header className="account-header"><div><p>ACCOUNT</p><h1>Account &amp; Settings</h1><span>Manage your profile, broker connections, trading preferences, and notifications.</span></div>
      <button className="account-primary" onClick={() => void load()}><RefreshCw size={16} />Refresh account</button></header>
    <nav className="account-tabs" aria-label="Account sections">
      {[['overview','Overview',Wallet],['profile','Personal details',UserRound],['brokers','Broker connections',CreditCard],['preferences','Trading preferences',Settings2],['notifications','Notifications',Bell]].map(([id,label,Icon]) =>
        <button key={String(id)} aria-pressed={tab === id} onClick={() => open(String(id))}><Icon size={16}/>{String(label)}</button>)}</nav>
    {error && <div className="account-notice error" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
    {notice && <div className="account-notice" role="status">{notice}<button onClick={() => setNotice('')}>Dismiss</button></div>}
    {!settings ? <div className="account-loading">Loading account settings...</div> : <>
      {user?.role === 'subscriber' && <section id="account-preferences" className="account-panel account-section">
        <div className="account-panel-heading"><div><h2>Trading mode</h2><p>Automated is the default. Select Copy Trading to subscribe to hosts and configure copying.</p></div></div>
        <label>Workspace <select aria-label="Trading mode" value={user?.trading_mode || 'AUTOMATED'} disabled={busy === 'mode'} onChange={async event => {
          setBusy('mode'); setError(''); setNotice('')
          try { await updateTradingMode(event.target.value as 'AUTOMATED' | 'MANUAL' | 'COPY'); await refreshAuth({silent:true}); setNotice('Trading mode saved. Changing workspace does not enable live execution.') }
          catch (err) { setError(message(err, 'Trading mode could not be saved.')) }
          finally { setBusy('') }
        }}><option value="AUTOMATED">Automated</option><option value="MANUAL">Manual</option><option value="COPY">Copy Trading</option></select></label>
        {hostProfile && user.trading_mode === 'COPY' && <Link className="account-primary mt-3 w-fit" to={`/trader/${encodeURIComponent(hostProfile)}`}>Return to host profile</Link>}
      </section>}
      <section id="account-overview" className="account-overview-grid">
        <article className="account-panel account-profile-card"><div className="account-avatar">{initials}</div><div className="account-profile-title"><h2>{settings.profile.display_name}</h2><p>{settings.profile.email}</p></div><button onClick={() => { setEditingProfile(true); open('profile') }}>Edit profile</button>
          <dl><div><dt>Account type</dt><dd>{settings.profile.role === 'host' ? 'Host' : 'Subscriber'}</dd></div><div><dt>User ID</dt><dd>{settings.profile.user_id.slice(0, 12)}</dd></div><div><dt>Location</dt><dd>{settings.profile.country || 'Not set'}</dd></div><div><dt>Time zone</dt><dd>{settings.profile.timezone || 'Not set'}</dd></div><div><dt>Member since</dt><dd>{new Date(settings.profile.created_at).toLocaleDateString()}</dd></div></dl></article>
        <article className="account-panel account-balance-card"><div className="account-panel-heading"><div><p>Broker account</p><h2>{connected.length ? `${connected.length} connected` : 'Paper mode'}</h2></div><span className={connected.length ? 'connected' : ''}>{connected.length ? 'Active' : 'No broker'}</span></div>
          <div className="account-balance"><div><small>Equity</small><strong>{overview ? money(overview.balances.equity, currency) : 'N/A'}</strong></div><div><small>Available</small><strong>{overview ? money(overview.balances.available, currency) : 'N/A'}</strong></div><div><small>Total P&amp;L</small><strong className={(overview?.pnl.total || 0) < 0 ? 'negative' : 'positive'}>{overview ? money(overview.pnl.total, currency) : 'N/A'}</strong></div></div>
          <button className="account-link" onClick={() => open('brokers')}>{connected.length ? 'Manage brokers' : 'Link a broker'}<ChevronRight size={15}/></button></article>
        <article className="account-panel account-quick"><h2>Quick actions</h2><button onClick={() => open('brokers')}><Link2 size={17}/><span>Link broker<small>Connect a trading account</small></span><ChevronRight size={15}/></button><button onClick={() => open('preferences')}><Settings2 size={17}/><span>Trading preferences<small>Allocation and risk defaults</small></span><ChevronRight size={15}/></button><button onClick={() => open('notifications')}><Bell size={17}/><span>Notifications<small>Choose account alerts</small></span><ChevronRight size={15}/></button></article>
      </section>
      <section id="account-profile" className="account-panel account-section"><div className="account-panel-heading"><div><h2>Personal details</h2><p>Your PaisaKo identity and regional settings.</p></div><button onClick={() => setEditingProfile(value => !value)}>{editingProfile ? 'Cancel' : 'Edit'}</button></div>{editingProfile ? <ProfileForm settings={settings} onSaved={async profile => { setSettings({...settings, profile}); setEditingProfile(false); await refreshAuth({silent:true}); setNotice('Profile updated.') }} /> : <div className="account-detail-grid"><Detail label="Full name" value={settings.profile.full_name}/><Detail label="Email" value={settings.profile.email}/><Detail label="Country" value={settings.profile.country || 'Not set'}/><Detail label="Time zone" value={settings.profile.timezone || 'Not set'}/></div>}</section>
      <section id="account-brokers" className="account-panel account-section"><div className="account-panel-heading"><div><h2>Broker connections</h2><p>Only available integrations can be linked. Planned brokers are shown transparently.</p></div><span>{connected.length} active</span></div>
        {showDelta && <DeltaForm onCancel={() => setShowDelta(false)} onLinked={async () => { setShowDelta(false); await refreshAuth({silent:true}); setNotice('Delta Exchange connected and verified.'); await load() }} />}
        <div className="account-broker-grid">{catalog.map(broker => { const meta = settings.brokers.find(item => brokerAlias(broker.code).includes(item.broker)); const isConnected = broker.status === 'CONNECTED' || meta?.status === 'CONNECTED'; const supported = broker.code === 'DELTA_EXCHANGE' || broker.code === 'ZERODHA'; return <article key={broker.code} className="account-broker"><div className="account-broker-mark">{broker.displayName.slice(0,2).toUpperCase()}</div><div><h3>{broker.displayName}</h3><p className={isConnected ? 'connected' : ''}>{isConnected ? 'Connected' : supported ? 'Available' : 'Coming soon'}</p>{meta?.api_key_hint && <small>Key {meta.api_key_hint}</small>}{meta?.last_synced_at && <small>Synced {new Date(meta.last_synced_at).toLocaleString()}</small>}</div><div className="account-broker-actions">{isConnected ? <><button onClick={() => void disconnect(broker.code)} className="danger" disabled={!!busy}><Unlink size={14}/>{confirmUnlink === broker.code ? 'Confirm unlink' : 'Unlink'}</button>{confirmUnlink === broker.code && <button onClick={() => setConfirmUnlink('')}>Cancel</button>}</> : supported ? <button onClick={() => broker.code === 'DELTA_EXCHANGE' ? setShowDelta(true) : window.location.assign(getLoginUrl())}><Link2 size={14}/>Connect</button> : <button disabled>Planned</button>}</div></article>})}</div></section>
      {(user?.role === 'host' || user?.trading_mode === 'COPY') && <Preferences settings={settings} onSaved={preferences => { setSettings({...settings, preferences}); setNotice('Trading preferences saved.') }}/>}
      <Notifications settings={settings} onSaved={preferences => { setSettings({...settings, preferences}); setNotice('Notification preferences saved.') }}/>
      <section className="account-panel account-security"><ShieldCheck size={20}/><div><h2>Credential security</h2><p>Broker secrets are encrypted on the server and never returned to this browser. Unlinking removes stored credentials but keeps audit and trade history.</p></div></section>
    </>}
  </div>
}

function Detail({label,value}:{label:string,value:string}) { return <div><small>{label}</small><strong>{value}</strong></div> }

function ProfileForm({settings,onSaved}:{settings:AccountSettingsData,onSaved:(profile:AccountSettingsData['profile'])=>Promise<void>}) {
  const [form,setForm]=useState({full_name:settings.profile.full_name,country:settings.profile.country || '',timezone:settings.profile.timezone || 'Asia/Kolkata'}); const [busy,setBusy]=useState(false); const [error,setError]=useState('')
  async function submit(event:FormEvent){event.preventDefault();setBusy(true);setError('');try{await onSaved(await updateAccountProfile(form))}catch(err){setError(message(err,'Profile could not be saved.'))}finally{setBusy(false)}}
  return <form className="account-form" onSubmit={submit}><label>Full name<input value={form.full_name} onChange={e=>setForm({...form,full_name:e.target.value})} required/></label><label>Country<input value={form.country} onChange={e=>setForm({...form,country:e.target.value})}/></label><label>Time zone<select value={form.timezone} onChange={e=>setForm({...form,timezone:e.target.value})}><option>Asia/Kolkata</option><option>UTC</option><option>America/New_York</option><option>Europe/London</option><option>Asia/Singapore</option></select></label>{error&&<p role="alert">{error}</p>}<button className="account-primary" disabled={busy}>{busy?'Saving...':'Save profile'}</button></form>
}

function Preferences({settings,onSaved}:{settings:AccountSettingsData,onSaved:(value:AccountPreferences)=>void}) { const [form,setForm]=useState(settings.preferences); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); async function save(){setBusy(true);setError('');try{onSaved(await updateAccountPreferences(form))}catch(err){setError(message(err,'Trading preferences could not be saved.'))}finally{setBusy(false)}} return <section id={settings.profile.role === 'host' ? 'account-preferences' : 'account-copy-preferences'} className="account-panel account-section"><div className="account-panel-heading"><div><h2>Trading preferences</h2><p>Defaults for copy allocation and risk controls.</p></div><button className="account-primary" onClick={()=>void save()} disabled={busy}>{busy?'Saving...':'Save settings'}</button></div><div className="account-form four"><label>Default allocation<input type="number" min="1" max="100" value={form.default_allocation_pct} onChange={e=>setForm({...form,default_allocation_pct:Number(e.target.value)})}/><span>% per trader</span></label><label>Maximum daily loss<input type="number" min="0" value={form.max_daily_loss} onChange={e=>setForm({...form,max_daily_loss:Number(e.target.value)})}/><span>Account currency</span></label><label>Auto-pause drawdown<input type="number" min="0" max="100" value={form.auto_pause_drawdown_pct} onChange={e=>setForm({...form,auto_pause_drawdown_pct:Number(e.target.value)})}/><span>% drawdown</span></label><label>Slippage tolerance<input type="number" min="0.01" max="10" step="0.01" value={form.slippage_tolerance_pct} onChange={e=>setForm({...form,slippage_tolerance_pct:Number(e.target.value)})}/><span>% from signal price</span></label></div>{error&&<p className="negative" role="alert">{error}</p>}</section> }

function Notifications({settings,onSaved}:{settings:AccountSettingsData,onSaved:(value:AccountPreferences)=>void}) { const [form,setForm]=useState(settings.preferences); const [error,setError]=useState(''); const fields:[keyof AccountPreferences,string,string][]=[['notify_trade_executions','Trade executions','Copy and broker order outcomes'],['notify_price_alerts','Price alerts','Market alerts you create'],['notify_copy_updates','Copy updates','Host signals and retriggers'],['notify_marketing','Product news','Occasional PaisaKo updates']]; async function toggle(key:keyof AccountPreferences){const previous=form;const next={...form,[key]:!form[key]};setForm(next);setError('');try{onSaved(await updateAccountPreferences(next))}catch(err){setForm(previous);setError(message(err,'Notification preference could not be saved.'))}} return <section id="account-notifications" className="account-panel account-section"><div className="account-panel-heading"><div><h2>Notifications</h2><p>Choose which in-app and account updates are enabled.</p></div></div><div className="account-toggles">{fields.map(([key,label,detail])=><label key={key}><span>{label}<small>{detail}</small></span><input type="checkbox" checked={Boolean(form[key])} onChange={()=>void toggle(key)}/></label>)}</div>{error&&<p className="negative" role="alert">{error}</p>}</section> }

function DeltaForm({onCancel,onLinked}:{onCancel:()=>void,onLinked:()=>Promise<void>}) { const [form,setForm]=useState({api_key:'',api_secret:'',base_url:'https://api.india.delta.exchange'}); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); async function submit(event:FormEvent){event.preventDefault();setBusy(true);setError('');try{await loginWithDelta(form);await onLinked()}catch(err){setError(message(err,'Delta rejected the connection.'))}finally{setBusy(false)}} return <form className="account-connect" onSubmit={submit}><div><h3>Connect Delta Exchange</h3><p>Credentials are verified before they are encrypted and stored.</p></div>{<><label>API key<input required value={form.api_key} onChange={e=>setForm({...form,api_key:e.target.value})}/></label><label>API secret<input required type="password" value={form.api_secret} onChange={e=>setForm({...form,api_secret:e.target.value})}/></label><label>Environment<select value={form.base_url} onChange={e=>setForm({...form,base_url:e.target.value})}><option value="https://api.india.delta.exchange">India production</option><option value="https://cdn-ind.testnet.deltaex.org">India testnet</option></select></label></>}{error&&<p role="alert" className="negative">{error}</p>}<div><button type="button" onClick={onCancel}>Cancel</button><button className="account-primary" disabled={busy}>{busy?'Verifying...':'Verify and connect'}</button></div></form> }
